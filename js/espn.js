// Everything read from ESPN's free (unofficial) feeds.
import { scoreGame } from './scoring.js';
import { seasonPoints, defensePoints, chance, suggest } from './pricing.js';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
const get = async url => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`ESPN answered ${r.status}`);
  return r.json();
};
const dark = globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? '-dark' : '';
export const logo = abbr => `https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500${dark}/${String(abbr).toLowerCase()}.png&w=56&h=56`;
export const ROUND = { 1: 'Wild Card', 2: 'Divisional', 3: 'Conference', 4: 'Super Bowl' };

// ---------- schedule and scores ----------

async function schedule(season) {
  // The Super Bowl has been week 5 in some seasons and week 4 in others, so read them all.
  const weeks = await Promise.all([1, 2, 3, 4, 5].map(w => get(`${SITE}/scoreboard?seasontype=3&week=${w}&dates=${season}`).catch(e => (w < 4 ? Promise.reject(e) : { events: [] }))));
  const seen = new Set(), games = [];
  weeks.forEach((d, i) => (d.events || []).forEach(e => {
    if (seen.has(e.id) || (e.season?.year && e.season.year !== season)) return;
    const c = e.competitions[0], abbr = c.competitors.map(x => x.team?.abbreviation);
    if (abbr.some(a => ['AFC', 'NFC'].includes(a))) return; // Pro Bowl
    seen.add(e.id);
    games.push({
      id: e.id, date: e.date, round: Math.min(i + 1, 4), state: e.status.type.state, final: !!e.status.type.completed,
      detail: e.status.type.shortDetail, tbd: abbr.includes('TBD') || c.timeValid === false,
      teams: c.competitors.map(x => ({ abbr: x.team?.abbreviation || 'TBD', score: +x.score || 0, home: x.homeAway === 'home', winner: !!x.winner })),
    });
  }));
  return games.sort((a, b) => a.date.localeCompare(b.date));
}

export async function firstKickoff(season) {
  const g = (await schedule(season))[0];
  return g ? { date: new Date(g.date), tbd: g.tbd } : null;
}

const KEY = 'pool-game-v1-';
const cached = g => {
  try {
    const c = JSON.parse(localStorage.getItem(KEY + g.id));
    // Stat corrections land within a couple of days; after that a final score is settled.
    const settled = Date.now() - new Date(g.date) > 4 * 864e5;
    if (c?.data?.final && (settled ? c.at - new Date(g.date) > 3 * 864e5 : Date.now() - c.at < 20 * 6e4)) return c.data;
  } catch { /* unreadable cache: fetch again */ }
  return null;
};

const last = new Map(); // newest good copy of each game, so one failed request never drops points

export async function loadScores(season) {
  const games = await schedule(season);
  const players = {}, out = new Set(), flags = [], failed = [];
  await Promise.all(games.filter(g => g.state !== 'pre').map(async g => {
    let d = g.final ? cached(g) : null;
    if (!d) {
      try {
        d = scoreGame(await get(`${SITE}/summary?event=${g.id}`));
        last.set(g.id, d);
      } catch { d = last.get(g.id); }
      if (!d) { failed.push(g); return; }
      if (d.final && last.get(g.id) === d) try { localStorage.setItem(KEY + g.id, JSON.stringify({ at: Date.now(), data: d })); } catch { /* storage full */ }
    }
    d.flags.forEach(f => flags.push({ ...f, round: g.round, game: g.teams.map(t => t.abbr).join(' v ') }));
    for (const [id, p] of Object.entries(d.players)) {
      const q = players[id] ??= { pts: 0, games: [] };
      q.pts += p.pts;
      q.games.push({ round: g.round, pts: p.pts, lines: p.lines, live: g.state === 'in', opp: g.teams.find(t => t.abbr !== p.team)?.abbr });
    }
  }));
  for (const g of games) if (g.final) g.teams.forEach(t => { if (!t.winner) out.add(t.abbr); });
  Object.values(players).forEach(p => p.games.sort((a, b) => a.round - b.round));
  return { games, players, out, flags, failed, live: games.some(g => g.state === 'in'), at: Date.now() };
}

// ---------- players and suggested prices (the admin page only) ----------

export async function standings(season) {
  const d = await get(`https://site.api.espn.com/apis/v2/sports/football/nfl/standings?season=${season}&seasontype=2`);
  return d.children.flatMap(c => c.standings.entries.map(e => ({
    id: e.team.id, abbr: e.team.abbreviation, name: e.team.name || e.team.shortDisplayName || e.team.displayName, conf: c.abbreviation,
    seed: +(e.stats.find(s => s.name === 'playoffSeed')?.value ?? 99),
    clinched: /^[xyz*]$/.test(e.stats.find(s => s.name === 'clincher')?.displayValue || ''),
  }))).sort((a, b) => a.conf.localeCompare(b.conf) || a.seed - b.seed);
}

async function seasonStats(season, step) {
  const url = p => `https://site.web.api.espn.com/apis/common/v3/sports/football/nfl/statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=false&limit=1000&season=${season}&seasontype=2&page=${p}`;
  const first = await get(url(1));
  const rest = await Promise.all(Array.from({ length: (first.pagination?.pages || 1) - 1 }, (_, i) => get(url(i + 2))));
  step('Reading season stats');
  const byId = {}, dst = {};
  for (const page of [first, ...rest]) {
    const names = Object.fromEntries(page.categories.map(c => [c.name, c.names]));
    for (const a of page.athletes) {
      const c = Object.fromEntries(a.categories.map(x => [x.name, Object.fromEntries((names[x.name] || []).map((k, i) => [k, x.totals[i]]))]));
      byId[a.athlete.id] = { pts: seasonPoints(c), games: +c.general?.gamesPlayed || 0 };
      const t = a.athlete.teamShortName;
      dst[t] = (dst[t] || 0) + defensePoints(c);
    }
  }
  return { byId, dst };
}

async function odds(season, all) {
  try {
    const d = await get(`https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons/${season}/futures?limit=100`);
    const f = d.items.find(x => /super bowl winner/i.test(x.name));
    const abbr = Object.fromEntries(all.map(t => [t.id, t.abbr]));
    return Object.fromEntries(f.futures[0].books.map(b => [abbr[b.team.$ref.match(/teams\/(\d+)/)[1]], chance(b.value)]));
  } catch { return null; }
}

// Returns {players: {id: {n, p, t, c, s}}, noOdds}. c = suggested price, s = season points.
export async function loadPlayers(season, abbrs, step = () => {}) {
  step('Reading standings');
  const all = await standings(season);
  const teams = all.filter(t => abbrs.includes(t.abbr));
  step('Reading rosters');
  const [rosters, stats, chances] = await Promise.all([
    Promise.all(teams.map(t => get(`${SITE}/teams/${t.id}/roster`))), seasonStats(season, step), odds(season, all),
  ]);
  const players = {}, rows = [];
  rosters.forEach((r, i) => {
    const t = teams[i];
    for (const group of r.athletes || []) for (const a of group.items || []) {
      const pos = { PK: 'K', FB: 'RB' }[a.position?.abbreviation] || a.position?.abbreviation;
      if (!['QB', 'RB', 'WR', 'TE', 'K'].includes(pos)) continue;
      const s = stats.byId[a.id] || { pts: 0, games: 0 };
      players[a.id] = { n: a.displayName, p: pos, t: t.abbr, c: 1, s: Math.round(s.pts) };
      rows.push({ id: a.id, pos, team: t.abbr, ...s });
    }
    const pts = stats.dst[t.abbr] || 0;
    players[`DST-${t.abbr}`] = { n: t.name, p: 'DST', t: t.abbr, c: 1, s: Math.round(pts) };
    rows.push({ id: `DST-${t.abbr}`, pos: 'DST', team: t.abbr, pts, games: 17 });
  });
  const price = suggest(rows, chances || {});
  for (const id in players) players[id].c = price[id] ?? 1;
  return { players, noOdds: !chances };
}
