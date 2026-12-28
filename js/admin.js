// The organizer's page: setup, prices, teams, score corrections and people.
import { h, toast, when, busy } from './dom.js';
import { POS, cost, problems } from './roster.js';
import { standings, loadPlayers, firstKickoff, logo, ROUND } from './espn.js';

const TABS = [['setup', 'Setup'], ['prices', 'Players and prices'], ['entries', 'Teams in'], ['scores', 'Score corrections'], ['people', 'People']];
const now = new Date();
const thisSeason = now.getMonth() < 7 ? now.getFullYear() - 1 : now.getFullYear();

let form = null, teams = null, chosen = null, teamsFor = null, edits = {}, pos = 'QB', find = '', step = '';
const field = (label, input, hint) => h('label', { class: 'f' }, label, input, hint && h('small', {}, hint));
const localInput = ms => { if (!ms) return ''; const d = new Date(ms); return new Date(ms - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
const inviteUrl = code => `${location.origin}${location.pathname}?invite=${code}`;

export function adminView(app, tab) {
  const body = { setup, prices, entries, scores, people }[tab] || setup;
  return h('section', { class: 'stackv' }, h('h1', {}, 'Admin'),
    h('nav', { class: 'tabs', 'aria-label': 'Admin' }, TABS.map(([k, l]) => h('button', { 'aria-pressed': String(k === tab), onclick: () => app.go(`/admin/${k}`) }, l))),
    h('div', {}, body(app)));
}

// ---------- setup ----------

function setup(app) {
  const { s, store } = app, set = s.settings || {};
  const key = JSON.stringify([set.title, set.host, set.season, set.cap, set.fee, set.payNote, set.lockAt]);
  if (form?.key !== key) form = { key, title: set.title || 'Playoff Fantasy Football', host: set.host || '', season: set.season || thisSeason, cap: set.cap || 50, fee: set.fee ?? 20, payNote: set.payNote || '', lock: localInput(set.lockAt) };
  const f = form;
  const inp = (k, props = {}) => h('input', { id: `set-${k}`, value: f[k], oninput: e => { f[k] = e.target.value; }, ...props });
  const season = set.season || +f.season;

  const save = busy(async () => {
    const lockAt = f.lock ? new Date(f.lock).getTime() : null, capN = +f.cap, y = +f.season, fee = +f.fee;
    if (!Number.isInteger(capN) || capN < 9) throw new Error('the salary cap must be a whole number of at least 9.');
    if (!Number.isInteger(y) || y < 2002 || y > 2100) throw new Error('enter the year the season started, like 2026.');
    if (!(fee >= 0)) throw new Error('the donation must be 0 or more.');
    if (app.locked() && lockAt > store.now() && !confirm("Picks have already locked. Moving the deadline later hides everyone's teams again and lets people change them. Continue?")) return false;
    await store.saveSettings({ title: f.title.trim() || 'Playoff Fantasy Football', host: f.host.trim(), season: y, cap: capN, fee, payNote: f.payNote.trim(), lockAt, open: !!set.open });
  }, 'Pool details saved');

  if (teamsFor !== season) { teams = null; chosen = null; teamsFor = season; }
  if (!chosen && set.teams?.length) chosen = new Set(set.teams);
  const readTeams = async () => {
    teams = await standings(season);
    if (!chosen) chosen = new Set(teams.filter(t => t.seed <= 7).map(t => t.abbr));
    app.render(true);
  };
  if (!teams) readTeams().catch(() => { toast("Couldn't read the standings from ESPN. Reload to try again."); });

  const have = Object.keys(s.players).length;
  const build = busy(async () => {
    if (chosen.size !== 14 && !confirm(`${chosen.size} teams are selected. The playoffs have 14. Load players anyway?`)) return false;
    let keepPrices = true;
    if (have) keepPrices = !confirm('Replace your current prices with fresh suggestions?\n\nOK replaces every price. Cancel keeps your prices and only adds new players.');
    const note = document.getElementById('step');
    const got = await loadPlayers(season, [...chosen], t => { if (note) note.textContent = `${t}…`; });
    const list = got.players;
    if (keepPrices) {
      for (const id in list) if (s.players[id]) list[id].c = s.players[id].c;
      // Someone cut after being picked stays listed so that team isn't broken.
      const picked = new Set((s.entries || []).flatMap(e => Object.values(e.picks)));
      for (const id of picked) if (!list[id] && s.players[id] && chosen.has(s.players[id].t)) list[id] = s.players[id];
    }
    await store.savePlayers(list);
    await store.saveSettings({ teams: [...chosen], season, open: !!set.open, cap: set.cap || +f.cap });
    edits = {};
    toast(`${Object.keys(list).length} players loaded${got.noOdds ? ', without Super Bowl odds (ESPN had none)' : ''}`);
    app.go('/admin/prices');
  });

  const ready = [[!!set.lockAt, 'Set and save the deadline'], [have > 0, 'Load the players'], [!!s.invite, 'Create the invite link']];
  const missing = ready.filter(r => !r[0]).map(r => r[1]);
  const link = s.invite ? inviteUrl(s.invite) : '';
  return h('div', { class: 'steps' },
    h('section', {}, h('h2', {}, 'Pool details'),
      h('div', { class: 'two' }, field('Pool name', inp('title', { maxlength: 60 })), field('Your first name', inp('host', { maxlength: 30 }), 'Shown to players as the person to ask.'), field('Season', inp('season', { inputmode: 'numeric' }), 'The year the season started.'), field('Salary cap ($)', inp('cap', { inputmode: 'numeric' })), field('Donation per team ($)', inp('fee', { inputmode: 'numeric' })), field('How to pay', inp('payNote', { maxlength: 140 }), 'For example: cash or Venmo me before the first game.')),
      h('div', { class: 'row', style: 'align-items:end' }, field('Picks lock (your local time)', inp('lock', { type: 'datetime-local' })), h('button', { onclick: busy(async () => {
        const k = await firstKickoff(+f.season);
        if (!k) throw new Error("ESPN hasn't posted the playoff schedule yet.");
        if (k.tbd) throw new Error("ESPN doesn't have a first kickoff time yet. It appears once the matchups are set.");
        f.lock = localInput(k.date.getTime()); app.render(true); toast('Filled in. Save to keep it.');
      }) }, 'Use first kickoff')),
      h('div', {}, h('button', { class: 'main', onclick: save }, 'Save details'))),
    h('section', {}, h('h2', {}, 'Playoff teams'),
      h('p', { class: 'soft' }, "Filled in from ESPN's current top seven in each conference. Tap to correct any before you load players."),
      teams ? ['AFC', 'NFC'].map(c => h('div', { class: 'chips' }, teams.filter(t => t.conf === c).map(t => h('button', { 'aria-pressed': String(chosen.has(t.abbr)), title: t.clinched ? `${t.name}, clinched` : t.name, onclick: () => { chosen.has(t.abbr) ? chosen.delete(t.abbr) : chosen.add(t.abbr); app.render(true); } }, h('img', { src: logo(t.abbr), alt: '' }), t.abbr)))) : h('p', { class: 'soft' }, 'Reading standings…'),
      h('div', { class: 'row' }, h('button', { class: 'main', disabled: !teams, onclick: build }, have ? 'Reload players' : 'Load players and suggest prices'), h('span', { class: 'soft', id: 'step', role: 'status' }, chosen ? `${chosen.size} teams selected${have ? `, ${have} players loaded` : ''}` : ''))),
    h('section', {}, h('h2', {}, 'Invite link'),
      h('p', { class: 'soft' }, 'Send this one link to everyone. They sign in with Google, build a team and pay you any time before picks lock. A new link stops the old one from working; people who already joined stay in.'),
      link && h('div', { class: 'copy' }, h('input', { id: 'invite', readonly: true, value: link, 'aria-label': 'Invite link', onfocus: e => e.target.select() }), h('button', { onclick: async () => { try { await navigator.clipboard.writeText(link); toast('Invite link copied'); } catch { document.getElementById('invite').select(); toast('Press copy on your keyboard'); } } }, 'Copy')),
      h('div', {}, h('button', { class: link ? '' : 'main', onclick: busy(async () => { if (link && !confirm('Make a new link? The old one stops working.')) return false; await store.setInvite(newCode()); }, 'Invite link ready') }, link ? 'Make a new link' : 'Create invite link'))),
    h('section', {}, h('h2', {}, 'Open picks'),
      h('p', { class: 'soft' }, set.open ? (app.locked() ? 'The deadline has passed, so teams are locked.' : `People can submit teams until ${when(set.lockAt)}.`) : missing.length ? `Before you open: ${missing.join(', ').toLowerCase()}.` : 'Everything is set. Check the prices, then open picks.'),
      h('div', {}, set.open ? h('button', { onclick: busy(() => store.saveSettings({ open: false }), 'Picks closed') }, 'Close picks') : h('button', { class: 'main', disabled: missing.length > 0, onclick: busy(() => store.saveSettings({ open: true }), 'Picks are open') }, 'Open picks'))));
}

// ---------- prices ----------

function prices(app) {
  const { s, store } = app;
  if (!Object.keys(s.players).length) return h('p', { class: 'note' }, 'No players yet. ', h('a', { href: '#/admin/setup' }, 'Choose the playoff teams and load them.'));
  const box = h('div', { class: 'stackv' }), body = h('tbody'), saveBar = h('div', { class: 'sticky row' }), tabs = h('div', { class: 'tabs' });
  const bar = () => {
    const n = Object.keys(edits).length;
    saveBar.replaceChildren(h('button', { class: 'main', disabled: !n, onclick: busy(async () => {
      const list = structuredClone(s.players);
      for (const [id, c] of Object.entries(edits)) { if (!Number.isInteger(c) || c < 1 || c > 99) throw new Error(`${list[id]?.n} needs a whole-dollar price of at least $1.`); if (list[id]) list[id].c = c; }
      const hurt = (s.entries || []).filter(e => cost(e.picks, list) > s.settings.cap && cost(e.picks, s.players) <= s.settings.cap);
      if (hurt.length && !confirm(`These prices put ${hurt.length} submitted team${hurt.length > 1 ? 's' : ''} over the cap: ${hurt.map(e => e.name).join(', ')}. Save anyway?`)) return false;
      await store.savePlayers(list); edits = {}; app.render(true);
    }, 'Prices saved') }, n ? `Save ${n} price${n > 1 ? 's' : ''}` : 'No changes to save'), n < 1 ? '' : h('button', { class: 'link', onclick: () => { edits = {}; paint(); } }, 'Undo changes'));
  };
  const paint = () => {
    tabs.replaceChildren(...POS.map(p => h('button', { 'aria-pressed': String(p === pos), onclick: () => { pos = p; paint(); } }, p)));
    const t = find.trim().toLowerCase();
    const rows = Object.entries(s.players).filter(([, p]) => (t ? p.n.toLowerCase().includes(t) || p.t.toLowerCase() === t : p.p === pos)).sort(([, a], [, b]) => b.c - a.c || b.s - a.s);
    body.replaceChildren(...rows.map(([id, p]) => h('tr', {}, h('td', {}, h('input', { type: 'number', min: 1, max: 99, step: 1, inputmode: 'numeric', value: edits[id] ?? p.c, 'aria-label': `Price for ${p.n}`, oninput: e => { const v = +e.target.value; if (v === p.c) delete edits[id]; else edits[id] = v; bar(); } })), h('td', {}, p.n), h('td', {}, t ? `${p.p}, ${p.t}` : p.t), h('td', { class: 'num' }, p.s || ''))));
    bar();
  };
  box.append(h('p', { class: 'soft', style: 'max-width:68ch;margin:0' }, "Suggestions follow season points and Super Bowl odds, using last year's price ladder. Injuries aren't considered, so check anyone who is out. Players left at $1 are your write-ins."),
    h('div', { class: 'filters', style: 'grid-template-columns:1fr' }, h('input', { type: 'search', id: 'pfind', placeholder: 'Search a player, or a team like BUF', 'aria-label': 'Search players', value: find, oninput: e => { find = e.target.value; paint(); } })),
    tabs, saveBar, h('div', {}, h('table', {}, h('thead', {}, h('tr', {}, ['Price', 'Player', 'Team', 'Season pts'].map(x => h('th', {}, x)))), body)));
  paint();
  return box;
}

// ---------- teams in ----------

function entries(app) {
  const { s, store } = app, set = s.settings || {}, all = [...(s.entries || [])].sort((a, b) => a.paid - b.paid || a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name));
  const paid = all.filter(e => e.paid).length;
  return h('div', { class: 'stackv' },
    h('div', { class: 'row' }, h('p', { style: 'margin:0' }, h('b', {}, `${all.length} team${all.length === 1 ? '' : 's'}`), set.fee > 0 && `: ${paid} in, ${all.length - paid} still to pay. $${paid * set.fee} of $${all.length * set.fee} received.`), h('a', { class: 'btn push', href: '#/pick/for' }, 'Add a team for someone')),
    !all.length ? h('p', { class: 'note' }, 'No teams yet. They appear here as people submit.') :
      h('table', { class: 'stack' }, h('thead', {}, h('tr', {}, ['Team', 'Spent', 'Paid', ''].map(x => h('th', {}, x)))), h('tbody', {}, all.map(e => {
        const wrong = problems(e.picks, s.players, set.cap);
        return h('tr', {}, h('td', {}, h('b', {}, e.name), h('div', { class: 'soft small' }, e.owner), wrong.length > 0 && h('div', { class: 'bad small' }, `${wrong.join(', ')}`)),
          h('td', { class: 'price' }, `$${cost(e.picks, s.players)}`),
          h('td', {}, h('label', { class: 'c' }, h('input', { type: 'checkbox', checked: e.paid, 'aria-label': `${e.name} paid`, onchange: busy(() => store.setPaid(e.id, !e.paid)) }), e.paid ? "Paid, they're in" : 'Mark as paid')),
          h('td', {}, h('a', { class: 'btn', href: `#/pick/${e.id}` }, 'Edit'), h('button', { class: 'link danger', onclick: ev => { if (confirm(`Delete "${e.name}" by ${e.owner}? This can't be undone.`)) busy(() => store.deleteEntry(e.id), 'Team deleted')(ev); } }, 'Delete')));
      }))));
}

// ---------- score corrections ----------

const fix = { id: '', pts: '', note: '' };
function scores(app) {
  const { s, store } = app, sc = app.scores;
  if (!sc && app.locked()) app.refreshScores();
  const label = ([, p]) => `${p.n} (${p.p}, ${p.t})`;
  const all = Object.entries(s.players).sort(([, a], [, b]) => a.n.localeCompare(b.n));
  const flags = sc?.flags || [];
  return h('div', { class: 'stackv' },
    h('p', { class: 'soft', style: 'max-width:68ch;margin:0' }, 'Scores come from ESPN by themselves. Use this if a number is wrong or a play needs moving: it adds or subtracts points for that player on every team that has him.'),
    flags.length > 0 && h('div', { class: 'note' }, h('h3', {}, 'Plays to check'), flags.map(f => h('p', { style: 'margin-top:8px' }, h('b', {}, `${ROUND[f.round]}, ${f.game}: ${f.why}.`), f.text ? ` ${f.text}` : ''))),
    app.locked() && sc && !flags.length && h('p', { class: 'note' }, 'No plays need your attention.'),
    h('div', { class: 'card stackv' }, h('h2', {}, 'Add a correction'), h('div', { class: 'two' },
      field('Player or defense', h('input', { id: 'fix-p', list: 'fix-list', value: fix.id, autocomplete: 'off', oninput: e => { fix.id = e.target.value; } })),
      field('Points to add or subtract', h('input', { id: 'fix-n', value: fix.pts, placeholder: 'For example 6 or -6', oninput: e => { fix.pts = e.target.value; } })),
      field('Reason', h('input', { id: 'fix-t', value: fix.note, maxlength: 100, oninput: e => { fix.note = e.target.value; } }), 'Everyone can see this.')),
      h('datalist', { id: 'fix-list' }, all.map(x => h('option', { value: label(x) }))),
      h('div', {}, h('button', { class: 'main', onclick: busy(async () => {
        const hit = all.find(x => label(x) === fix.id), pts = Number(String(fix.pts).replace('−', '-'));
        if (!hit) throw new Error('choose a player from the list.');
        if (!pts || !Number.isInteger(pts)) throw new Error('enter whole points, like 6 or -6.');
        await store.saveAdjustments([...s.adjustments, { id: hit[0], pts, note: fix.note.trim() }]);
        Object.assign(fix, { id: '', pts: '', note: '' }); app.render(true);
      }, 'Correction added') }, 'Add correction'))),
    s.adjustments.length > 0 && h('table', {}, h('tbody', {}, s.adjustments.map((a, i) => h('tr', {}, h('td', { class: 'price' }, `${a.pts > 0 ? '+' : ''}${a.pts}`), h('td', {}, s.players[a.id]?.n || a.id, h('div', { class: 'soft small' }, a.note)), h('td', {}, h('button', { class: 'link danger', onclick: busy(() => store.saveAdjustments(s.adjustments.filter((_, j) => j !== i)), 'Correction removed') }, 'Remove')))))));
}

// ---------- people ----------

function people(app) {
  const { s, store } = app;
  const mail = h('input', { id: 'admin-mail', type: 'email', 'aria-label': 'Google email', placeholder: 'name@gmail.com', autocomplete: 'off' });
  return h('div', { class: 'steps' },
    h('section', {}, h('h2', {}, 'Admins'), h('p', { class: 'soft' }, 'Admins can change everything here and see all picks early.'),
      h('table', {}, h('tbody', {}, s.admins.map(e => h('tr', {}, h('td', { style: 'overflow-wrap:anywhere' }, e), h('td', {}, e === s.user.email.toLowerCase() ? h('span', { class: 'soft' }, 'You') : h('button', { class: 'link danger', onclick: ev => { if (confirm(`Remove ${e} as an admin?`)) busy(() => store.removeAdmin(e), 'Admin removed')(ev); } }, 'Remove')))))),
      h('div', { class: 'copy' }, mail, h('button', { onclick: busy(async () => { if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(mail.value.trim())) throw new Error('enter the email they use with Google.'); await store.addAdmin(mail.value); mail.value = ''; }, 'Admin added') }, 'Add admin'))),
    h('section', {}, h('h2', {}, `Joined (${s.members.length})`),
      s.members.length ? h('table', {}, h('tbody', {}, s.members.map(m => h('tr', {}, h('td', {}, m.name, h('div', { class: 'soft small', style: 'overflow-wrap:anywhere' }, m.email)), h('td', {}, h('button', { class: 'link danger', onclick: ev => { if (confirm(`Remove ${m.name}? Their teams stay until you delete them. Make a new invite link too, or they can rejoin.`)) busy(() => store.removeMember(m.id), 'Removed')(ev); } }, 'Remove')))))) : h('p', { class: 'soft' }, 'Nobody has joined yet. Send the invite link from Setup.')));
}
