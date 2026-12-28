// Turns one ESPN game summary into pool points. Pure functions: no network, no page.
// Rules come from the 2025-26 pick sheet. Yardage is whole points only (59 rushing yards = 5).

export const norm = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z]/g, '');

const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const per = (yards, size) => Math.max(0, Math.floor(yards / size));

export function scoreGame(sum) {
  const comp = sum.header.competitions[0];
  const type = comp.status?.type || {};
  const teams = {};
  for (const c of comp.competitors) {
    teams[c.team.id] = { id: c.team.id, abbr: c.team.abbreviation, score: num(c.score), home: c.homeAway === 'home', winner: !!c.winner };
  }
  const ids = Object.keys(teams);
  const other = id => ids.find(x => x !== String(id));
  const players = {}, flags = [];
  const get = (id, name, team) => (players[id] ??= { id, name, team, pts: 0, lines: [] });
  const add = (p, label, pts) => { if (pts) { p.pts += pts; p.lines.push([label, pts]); } };
  const byName = (name, teamId) => {
    const n = norm(name), t = teams[teamId]?.abbr;
    return Object.values(players).find(p => p.team === t && norm(p.name) === n);
  };
  const started = type.state === 'in' || type.state === 'post';
  const kickers = [], intsThrown = {}, sacksTaken = {}, fumblesLost = {};

  for (const t of sum.boxscore?.players || []) {
    const abbr = t.team.abbreviation, tid = t.team.id;
    for (const s of t.statistics || []) {
      for (const a of s.athletes || []) {
        if (!a.stats?.length) continue;
        const v = Object.fromEntries(s.labels.map((l, i) => [l, a.stats[i]]));
        const p = get(a.athlete.id, a.athlete.displayName, abbr);
        if (s.name === 'passing') {
          add(p, `${v.YDS} pass yds`, per(num(v.YDS), 20));
          add(p, `${v.TD} pass TD`, 6 * num(v.TD));
          intsThrown[tid] = (intsThrown[tid] || 0) + num(v.INT);
          sacksTaken[tid] = (sacksTaken[tid] || 0) + num(v.SACKS);
        } else if (s.name === 'rushing') {
          add(p, `${v.YDS} rush yds`, per(num(v.YDS), 10));
          add(p, `${v.TD} rush TD`, 6 * num(v.TD));
        } else if (s.name === 'receiving') {
          add(p, `${v.REC} rec`, num(v.REC));
          add(p, `${v.YDS} rec yds`, per(num(v.YDS), 10));
          add(p, `${v.TD} rec TD`, 6 * num(v.TD));
        } else if (s.name === 'fumbles') {
          fumblesLost[tid] = (fumblesLost[tid] || 0) + num(v.LOST);
        } else if (s.name === 'kicking') {
          add(p, `${num(v.XP)} XP`, num(v.XP));
          kickers.push({ p, tid, made: num(v.FG), long: num(v.LONG), seen: 0 });
        }
      }
    }
  }

  const dst = {};
  for (const id of ids) {
    const t = teams[id], o = other(id);
    const d = dst[id] = get(`DST-${t.abbr}`, `${t.abbr} Defense`, t.abbr);
    const sacks = sacksTaken[o] || 0, ints = intsThrown[o] || 0;
    // The team total also counts muffs and strips not tied to a listed player.
    const box = sum.boxscore?.teams?.find(x => x.team.id === o)?.statistics?.find(x => x.name === 'fumblesLost');
    const fum = box ? num(box.displayValue) : (fumblesLost[o] || 0);
    add(d, `${sacks} sack${sacks === 1 ? '' : 's'}`, 2 * sacks);
    add(d, `${ints} INT`, 2 * ints);
    add(d, `${fum} fumble rec`, 2 * fum);
    if (type.completed && teams[o].score === 0) add(d, 'Shutout', 10);
  }

  // Which team had the ball on each play: tells a defensive score from an own-fumble recovery.
  const offense = {}, plays = [];
  const seen = new Set();
  for (const dr of [...(sum.drives?.previous || []), ...(sum.drives?.current ? [sum.drives.current] : [])]) {
    for (const pl of dr.plays || []) {
      if (seen.has(pl.id)) continue;
      seen.add(pl.id);
      offense[pl.id] = pl.start?.team?.id || dr.team?.id;
      plays.push(pl);
    }
  }

  for (const sp of sum.scoringPlays || []) {
    const kind = sp.type?.text || '', text = sp.text || '', tid = sp.team?.id;
    if (!teams[tid]) continue;
    const fg = text.match(/^(.+?) (\d+) Yd Field Goal/i);
    if (fg && /field goal/i.test(kind) && !/return|block|miss/i.test(kind)) {
      const k = kickers.find(x => x.tid === tid && norm(x.p.name) === norm(fg[1]));
      if (k) { const y = +fg[2]; k.seen++; add(k.p, `${y} yd FG`, y >= 50 ? 5 : 3); }
      continue;
    }
    if (/safety/i.test(kind)) { add(dst[tid], 'Safety', 2); continue; }
    // Tries. A good two-pointer names the players; a failed one says "Failed".
    const two = text.match(/\(([^()]*?)for Two-Point Conversion\)/i);
    if (two && !/fail/i.test(two[1])) {
      const pass = two[1].match(/^(.+?) Pass to (.+?)\s*$/i), run = two[1].match(/^(.+?) Run\s*$/i);
      const names = pass ? [pass[1], pass[2]] : run ? [run[1]] : [];
      const hit = names.map(n => byName(n, tid));
      hit.forEach(p => p && add(p, '2-pt conversion', 2));
      if (!names.length || hit.some(p => !p)) flags.push({ why: 'Two-point conversion: could not match every player', text });
    }
    if (/passing touchdown|rushing touchdown/i.test(kind)) {
      const full = plays.find(x => x.id === sp.id)?.text || text;
      if (/\bfake\b|\((field goal|punt|kick) formation\)/i.test(full)) {
        flags.push({ why: 'Touchdown on a fake: move the points from the player to the defense', text: full });
      }
      continue;
    }
    if (/touchdown|return|fumble|interception|block/i.test(kind) || /Yd .*(Return|Recovery)/i.test(text)) {
      const special = /kickoff|punt|block|field goal|interception/i.test(kind + ' ' + text);
      if (!special && offense[sp.id] === tid) {
        flags.push({ why: 'Offense scored on its own fumble: no points given automatically', text });
      } else add(dst[tid], /kickoff|punt|block/i.test(kind + ' ' + text) ? 'Return TD' : 'Defensive TD', 6);
    }
  }

  for (const pl of plays) {
    const text = pl.text || '';
    if (!/\bis blocked\b/i.test(text) || /no play/i.test(text)) continue;
    const xp = /extra point is blocked/i.test(text);
    // On a touchdown play the kick belongs to whoever just scored, not whoever had the ball.
    const kicking = xp && pl.scoringPlay ? (sum.scoringPlays || []).find(s => s.id === pl.id)?.team?.id || offense[pl.id] : offense[pl.id];
    if (teams[kicking]) add(dst[other(kicking)], 'Blocked kick', 1);
  }

  for (const k of kickers) {
    if (k.made > k.seen) {
      add(k.p, `${k.made - k.seen} FG`, 3 * (k.made - k.seen));
      if (k.long >= 50) flags.push({ why: `${k.p.name}: a field goal distance is missing. If it was 50+, add 2`, text: '' });
    }
  }

  return {
    id: String(sum.header.id), state: type.state || 'pre', final: !!type.completed, detail: type.shortDetail || '',
    started, teams: Object.values(teams), players: Object.fromEntries(Object.entries(players).filter(([, p]) => p.pts || p.lines.length)
      .map(([k, p]) => [k, { pts: p.pts, lines: p.lines, name: p.name, team: p.team }])), flags,
  };
}
