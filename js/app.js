import { firebaseConfig } from './config.js';
import { h, toast, when, busy } from './dom.js';
import { SLOTS, POS, POS_NAME, slotPos, cost, maxFor, problems, openSlots } from './roster.js';
import { loadScores, logo, ROUND } from './espn.js';
import { adminView } from './admin.js';

const q = new URLSearchParams(location.search);
if (q.get('invite')) {
  localStorage.setItem('pool-invite', q.get('invite'));
  q.delete('invite');
  history.replaceState(null, '', location.pathname + (q.size ? `?${q}` : '') + location.hash);
}
const localTest = location.hostname === 'localhost' && q.has('emu');
const demo = q.has('demo') || (!firebaseConfig && !localTest);

const main = document.getElementById('main'), top = document.getElementById('top'), practice = document.getElementById('practice');
let store, scores = null, scoreError = '', pollTimer = 0, loading = false;
const open = new Set();
const app = {
  get store() { return store; }, get s() { return store.state; }, get scores() { return scores; },
  locked: () => !!app.s.settings?.lockAt && store.now() >= app.s.settings.lockAt,
  host: () => app.s.settings?.host || 'the organizer', render, go: x => { location.hash = x; }, refreshScores,
};

const route = () => location.hash.replace(/^#\/?/, '').split('/');
const img = t => h('img', { src: logo(t), alt: '', loading: 'lazy', width: 28, height: 28 });

function header() {
  const { s } = app, r = route()[0], inside = s.member || s.admin;
  const link = (to, label, on) => h('a', { href: `#/${to}`, 'aria-current': on ? 'page' : null }, label);
  top.replaceChildren(h('div', { class: 'in' }, h('strong', {}, s.settings?.title || 'Playoff fantasy pool'),
    inside && h('nav', { 'aria-label': 'Main' }, link('teams', 'My teams', r === 'teams' || r === 'pick'), link('standings', 'Standings', r === 'standings'), link('rules', 'Rules', r === 'rules'), s.admin && link('admin', 'Admin', r === 'admin')),
    s.user && !store.demo && h('div', { class: 'who' }, h('button', { onclick: () => store.signOut() }, 'Sign out'))));
  practice.hidden = !store.demo;
  if (store.demo) practice.replaceChildren(h('div', { class: 'row' }, h('span', {}, "Practice mode: last year's playoffs, saved only on this device."),
    h('button', { 'aria-pressed': String(!app.locked()), onclick: () => store.setPhase(false) }, 'Before the deadline'),
    h('button', { 'aria-pressed': String(app.locked()), onclick: () => store.setPhase(true) }, 'After the games'),
    h('button', { onclick: () => { if (confirm('Clear your practice changes and start over?')) { localStorage.removeItem(draftKey('new')); store.reset(); } } }, 'Start over')));
}

// ---------- signed out / not invited ----------

function welcome() {
  const { s } = app;
  const signIn = busy(async () => {
    try { await store.signIn(); } catch (e) {
      if (/popup-closed|cancelled-popup/.test(e.code)) return false;
      if (/popup-blocked/.test(e.code)) throw new Error('your browser blocked the sign-in window. Allow pop-ups and try again.');
      throw e;
    }
  });
  if (!s.user) return h('section', { class: 'hero' }, h('h1', {}, 'Pick nine players. Ride them through the playoffs.'),
    h('p', {}, 'Build a roster under the salary cap before the first kickoff, then watch the standings move as the games are played.'),
    h('div', { class: 'row' }, h('button', { id: 'signin', onclick: signIn }, 'Sign in with Google'), h('span', { class: 'soft small' }, 'New here? Open the invite link you were sent first.')),
    /FBAN|FBAV|Instagram|Messenger/i.test(navigator.userAgent) && h('p', { class: 'small' }, "Google sign-in doesn't work inside this app. Open the link in Safari or Chrome."));
  const code = h('input', { id: 'code', 'aria-label': 'Invite code', autocomplete: 'off' });
  return h('section', { class: 'card stackv' }, h('h1', {}, 'You need an invite'), s.error && h('p', { class: 'bad' }, s.error),
    h('p', {}, `You're signed in as ${s.user.email}, but this account hasn't joined the pool. Open your invite link again, or paste it here.`),
    h('div', { class: 'copy' }, code, h('button', { class: 'main', onclick: () => {
      const v = code.value.trim(); if (!v) return;
      let c = v; try { c = new URL(v).searchParams.get('invite') || v; } catch { /* plain code */ }
      localStorage.setItem('pool-invite', c); location.reload();
    } }, 'Join')));
}

// ---------- my teams ----------

function teamsView() {
  const { s } = app, set = s.settings;
  if (!set || !Object.keys(s.players).length) return h('section', {}, h('h1', {}, 'Not open yet'), h('p', { class: 'gap' }, `${cap(app.host())} is still setting up this year's players and prices.`), s.admin && h('a', { class: 'btn main', href: '#/admin' }, 'Set up the pool'));
  const canPick = set.open && !app.locked();
  return h('section', {},
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'My teams'), h('p', { class: 'soft', style: 'margin:8px 0 0' },
      app.locked() ? 'Picks are locked. Follow your score in the standings.' : !set.open ? `Picks aren't open yet. ${cap(app.host())} will open them once the prices are final.` : `Picks lock ${when(set.lockAt)}. You can change your team until then.`)),
      canPick && h('a', { class: 'btn main', href: '#/pick' }, s.mine.length ? 'Add another team' : 'Build your team')),
    !s.mine.length && h('p', { class: 'note' }, canPick ? `You haven't submitted a team. You have $${set.cap} to spend on nine players.` : 'You have no team in this pool.'),
    h('div', { class: 'two' }, s.mine.map(e => {
      const wrong = problems(e.picks, s.players, set.cap);
      return h('article', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, e.name), h('span', { class: 'price push' }, `$${cost(e.picks, s.players)}`)),
        wrong.length > 0 && h('p', { class: 'bad' }, `Needs a change: ${wrong.join(', ')}.`),
        h('table', { style: 'margin:10px 0' }, h('tbody', {}, SLOTS.map(([k, p]) => h('tr', {}, h('td', { class: 'pos' }, p), h('td', {}, s.players[e.picks[k]]?.n || 'Removed player'), h('td', { class: 'price' }, `$${s.players[e.picks[k]]?.c ?? 0}`))))),
        set.fee > 0 && h('p', { class: `small ${e.paid ? 'good' : ''}` }, e.paid ? `You're in. $${set.fee} received.` : app.locked() ? `$${set.fee} not received yet. ${set.payNote || ''}` : `Team saved. Pay $${set.fee} any time before picks lock and ${app.host()} will mark you in. ${set.payNote || ''}`),
        canPick && h('div', { class: 'row' }, h('a', { class: 'btn', href: `#/pick/${e.id}` }, 'Change picks'),
          (!e.paid || s.admin) && h('button', { class: 'link danger', onclick: ev => { if (confirm(`Withdraw "${e.name}"?`)) busy(() => store.deleteEntry(e.id), 'Team withdrawn')(ev); } }, 'Withdraw')));
    })));
}
const cap = t => t[0].toUpperCase() + t.slice(1);

// ---------- team builder ----------

const draftKey = id => `pool-draft-${demo ? 'demo-' : ''}${id}`;
let draft = null;
function startDraft(id, forOther) {
  const key = forOther ? 'other' : id || 'new';
  if (draft?.key === key) return;
  const all = [...(app.s.entries || []), ...app.s.mine], e = id && all.find(x => x.id === id);
  let saved = null;
  if (!id) try { saved = JSON.parse(localStorage.getItem(draftKey(key))); } catch { /* none */ }
  draft = { key, id: e?.id, uid: e ? e.uid : forOther ? null : app.s.user.uid, owner: e?.owner ?? (forOther ? '' : app.s.user.name), paid: e?.paid || false, name: e?.name || saved?.name || '', picks: { ...(e?.picks || saved?.picks) }, slot: 'QB', find: '', team: '' };
  for (const [k] of SLOTS) if (!app.s.players[draft.picks[k]]) delete draft.picks[k];
  draft.slot = openSlots(draft.picks)[0]?.[0] || 'QB';
}
const keep = () => { if (!draft.id) localStorage.setItem(draftKey(draft.key), JSON.stringify({ name: draft.name, picks: draft.picks })); };

function field(spent, total) {
  const pct = Math.min(100, (spent / total) * 100);
  return h('div', { class: `field${spent > total ? ' over' : ''}`, role: 'img', 'aria-label': `$${spent} of $${total} spent` },
    h('div', { class: 'spent', style: `width:${pct}%` }), Array.from({ length: Math.ceil(total / 10) - 1 }, (_, i) => (i + 1) * 10).map(y => [h('i', { style: `left:${(y / total) * 100}%` }), h('span', { style: `left:${(y / total) * 100}%` }, y)]),
    h('div', { class: 'down', style: `left:${pct}%` }), h('b', {}, spent > total ? `$${spent - total} over` : `$${total - spent} left`));
}

function pickView(id, forOther) {
  const { s } = app, set = s.settings;
  if (!set || !Object.keys(s.players).length) return teamsView();
  if (!s.admin && (!set.open || app.locked())) return h('section', {}, h('h1', {}, 'Picks are closed'), h('p', { class: 'gap' }, h('a', { href: '#/teams' }, 'Back to my teams')));
  if (id && ![...(s.entries || []), ...s.mine].some(e => e.id === id)) return h('p', { class: 'wait' }, "That team isn't here any more.");
  startDraft(id, forOther);
  const box = h('section', {});
  const names = [...new Set(Object.values(s.players).map(p => p.t))].sort();
  const asAdmin = forOther || (draft.id && draft.uid !== s.user.uid);

  const paint = () => {
    const spent = cost(draft.picks, s.players), wrong = problems(draft.picks, s.players, set.cap);
    bar.replaceChildren(field(spent, set.cap));
    slots.replaceChildren(...SLOTS.map(([k, p]) => {
      const pl = s.players[draft.picks[k]];
      return h('div', { class: 'slot', 'data-on': String(draft.slot === k) },
        h('button', { style: pl ? null : 'grid-column:1/-1', 'aria-label': pl ? `Change ${POS_NAME[p]}, ${pl.n}` : `Pick a ${POS_NAME[p]}`, onclick: () => { draft.slot = k; draft.find = ''; find.value = ''; paint(); if (innerWidth <= 760) tabs.scrollIntoView({ block: 'start' }); } },
          h('span', { class: 'pos' }, p), pl ? [img(pl.t), h('span', { class: 'who' }, pl.n, h('small', {}, pl.t)), h('span', { class: 'price' }, `$${pl.c}`)] : h('span', { class: 'soft' }, `Pick a ${POS_NAME[p].toLowerCase()}`)),
        pl && h('button', { class: 'x', 'aria-label': `Remove ${pl.n}`, onclick: () => { delete draft.picks[k]; draft.slot = k; keep(); paint(); } }, 'Remove'));
    }));
    tabs.replaceChildren(...POS.map(p => h('button', { 'aria-pressed': String(slotPos(draft.slot) === p), onclick: () => { const of = SLOTS.filter(x => x[1] === p); draft.slot = (of.find(x => !draft.picks[x[0]]) || of[0])[0]; paint(); } }, p)));
    const pos = slotPos(draft.slot), max = maxFor(draft.slot, draft.picks, s.players, set.cap), taken = new Set(Object.values(draft.picks));
    const text = draft.find.trim().toLowerCase();
    const rows = Object.entries(s.players).filter(([, p]) => p.p === pos && (!draft.team || p.t === draft.team) && (!text || p.n.toLowerCase().includes(text)))
      .sort(([, a], [, b]) => b.c - a.c || b.s - a.s || a.n.localeCompare(b.n));
    list.replaceChildren(...rows.map(([pid, p]) => {
      const on = taken.has(pid), much = p.c > max;
      return h('li', {}, h('button', { disabled: on || much, onclick: () => {
        const was = draft.slot; draft.picks[was] = pid; keep();
        const next = SLOTS.find(([k, q2]) => q2 === pos && !draft.picks[k]) || openSlots(draft.picks)[0];
        if (next) draft.slot = next[0];
        draft.find = ''; find.value = ''; paint();
      } }, h('span', { class: 'price' }, `$${p.c}`), img(p.t), h('span', { class: 'nm' }, p.n, h('small', {}, p.t, on ? ', on your team' : much ? `, over your $${Math.max(max, 0)} limit for this spot` : p.s ? `, ${p.s} season pts` : ''))));
    }), ...(rows.length ? [] : [h('li', { class: 'wait' }, 'No player matches. Clear the search or team filter.')]));
    status.textContent = wrong.length ? `${wrong.join('. ')}.` : `Ready to submit at $${spent}.`;
    submit.disabled = wrong.length > 0;
  };

  const bar = h('div', { class: 'sticky' }), slots = h('div', { class: 'slots' }), tabs = h('div', { class: 'tabs', role: 'group', 'aria-label': 'Position', style: 'scroll-margin-top:96px' }), list = h('ul', { class: 'list' });
  const find = h('input', { id: 'find', type: 'search', placeholder: 'Search players', 'aria-label': 'Search players', value: draft.find, oninput: e => { draft.find = e.target.value; paint(); } });
  const team = h('select', { id: 'team', 'aria-label': 'NFL team', onchange: e => { draft.team = e.target.value; paint(); } }, h('option', { value: '' }, 'All teams'), names.map(t => h('option', { value: t, selected: t === draft.team }, t)));
  const name = h('input', { id: 'teamname', maxlength: 40, value: draft.name, autocomplete: 'off', oninput: e => { draft.name = e.target.value; keep(); } });
  const owner = h('input', { id: 'owner', maxlength: 60, value: draft.owner, autocomplete: 'off', oninput: e => { draft.owner = e.target.value; } });
  const status = h('p', { class: 'small', role: 'status' });
  const submit = h('button', { class: 'main', id: 'submit', onclick: busy(async () => {
    if (!draft.name.trim()) { name.focus(); throw new Error('give your team a name first.'); }
    if (!draft.owner.trim()) { owner.focus(); throw new Error('add whose team this is.'); }
    await store.saveEntry({ id: draft.id, uid: draft.uid, owner: draft.owner.trim().slice(0, 60), name: draft.name.trim(), paid: draft.paid, picks: Object.fromEntries(SLOTS.map(([k]) => [k, draft.picks[k]])) });
    localStorage.removeItem(draftKey(draft.key)); draft = null;
    app.go(asAdmin ? '/admin/entries' : '/teams');
  }, 'Team saved') }, draft.id ? 'Save changes' : 'Submit team');
  box.append(h('h1', {}, draft.id ? 'Change picks' : asAdmin ? 'Add a team for someone' : 'Build your team'), bar,
    h('div', { class: 'build' }, h('div', { class: 'stackv' }, slots, h('label', { class: 'f' }, 'Team name', name), asAdmin && h('label', { class: 'f' }, 'Whose team is it?', owner), h('div', {}, status, submit)),
      h('div', {}, tabs, h('div', { class: 'filters' }, find, team), list)));
  paint();
  return box;
}

// ---------- standings ----------

async function refreshScores() {
  clearTimeout(pollTimer);
  if (loading || !app.s.settings?.season || !app.locked() || (document.hidden && scores)) return;
  loading = true;
  try { scores = await loadScores(app.s.settings.season); scoreError = ''; } catch (e) { console.warn(e); scoreError = "ESPN isn't answering right now. Scores will catch up when it does."; }
  loading = false;
  pollTimer = setTimeout(refreshScores, scores?.live ? 30e3 : 5 * 6e4);
  if (['standings', 'admin'].includes(route()[0])) update();
}

export function tally(entries, players, scores, adjustments) {
  const adj = {};
  adjustments.forEach(a => { (adj[a.id] ??= []).push(a); });
  const rows = entries.map(e => {
    const roster = SLOTS.map(([k, pos]) => {
      const id = e.picks[k], p = players[id], sc = scores?.players[id], extra = adj[id] || [];
      return { pos, id, p, games: sc?.games || [], extra, pts: (sc?.pts || 0) + extra.reduce((t, a) => t + a.pts, 0), gone: !!p && !!scores?.out.has(p.t) };
    });
    return { e, roster, total: roster.reduce((t, r) => t + r.pts, 0), left: roster.filter(r => r.p && !r.gone).length };
  }).sort((a, b) => b.total - a.total || a.e.name.localeCompare(b.e.name));
  rows.forEach((r, i) => { r.rank = i && rows[i - 1].total === r.total ? rows[i - 1].rank : i + 1; });
  return rows;
}

function standingsView() {
  const { s } = app, set = s.settings;
  if (!set) return teamsView();
  if (!app.locked()) return h('section', {}, h('h1', {}, 'Standings'), h('p', { class: 'note gap' }, set.lockAt ? `Everyone's teams stay hidden until picks lock ${when(set.lockAt)}. Standings start then.` : 'Standings start once picks lock.'));
  if (!scores && !scoreError) { refreshScores(); return h('p', { class: 'wait' }, 'Adding up the scores…'); }
  if (!s.entries) return h('p', { class: 'wait' }, 'Loading the teams…');
  const rows = tally(s.entries, s.players, scores, s.adjustments);
  const over = scores?.games.some(g => g.round === 4 && g.final);
  return h('section', {},
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, over ? 'Final standings' : 'Standings'), h('p', { class: 'soft small', style: 'margin:8px 0 0' }, scores ? `Updated ${new Date(scores.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${scores.live ? '. Refreshes every 30 seconds.' : ''}` : '')), h('button', { onclick: busy(refreshScores) }, 'Refresh')),
    scoreError && h('p', { class: 'note bad' }, scoreError),
    scores?.failed.length > 0 && h('p', { class: 'note bad' }, `Missing right now: ${scores.failed.map(g => g.teams.map(t => t.abbr).join(' v ')).join(', ')}. Totals will rise when ESPN sends those games.`),
    scores && h('div', { class: 'games', tabindex: 0, 'aria-label': 'Playoff games' }, [...scores.games].sort((a, b) => (b.state === 'in') - (a.state === 'in') || (scores.games.some(g => g.state === 'pre') ? 0 : b.date.localeCompare(a.date))).map(g => h('div', { class: `game${g.state === 'in' ? ' live' : ''}` },
      g.teams.map(t => h('div', { class: g.final && !t.winner ? 'lost' : '' }, h('span', {}, t.abbr), h('span', { class: 'num' }, g.state === 'pre' ? '' : t.score))),
      h('small', {}, g.state === 'pre' ? (g.tbd ? ROUND[g.round] : new Date(g.date).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })) : g.final ? `${ROUND[g.round]}` : g.detail)))),
    !rows.length && h('p', { class: 'note' }, 'No teams were submitted.'),
    h('ol', { class: 'board' }, rows.map(r => {
      const on = open.has(r.e.id);
      return h('li', {}, h('button', { class: r.e.uid === s.user.uid ? 'me' : '', 'aria-expanded': String(on), onclick: () => { on ? open.delete(r.e.id) : open.add(r.e.id); update(); } },
        h('span', { class: 'rank num' }, r.rank), h('span', {}, r.e.name, h('small', {}, r.e.owner, h('span', { class: 'onlyphone' }, over ? '' : `, ${r.left} still playing`))), h('span', { class: 'left' }, over ? '' : `${r.left} of 9 still playing`), h('span', { class: 'tot num' }, r.total)),
        on && h('div', { class: 'roster' }, r.roster.map(x => h('div', { class: x.gone ? 'gone' : '' }, h('span', { class: 'pos' }, x.pos), x.p ? img(x.p.t) : h('span'),
          h('span', { class: 'nm' }, h('b', {}, x.p?.n || 'Removed player'), h('span', { class: 'soft small' }, x.gone ? ` ${x.p.t}, out` : ` ${x.p?.t || ''}`),
            x.games.map(g => h('div', { class: `small ${g.live ? '' : 'soft'}` }, `${ROUND[g.round]} v ${g.opp}: ${g.lines.map(([l, n]) => `${l} (${n})`).join(', ')}`)),
            x.extra.map(a => h('div', { class: 'small' }, `Correction: ${a.note || 'no note'} (${a.pts > 0 ? '+' : ''}${a.pts})`))),
          h('span', { class: 'price' }, x.pts)))));
    })));
}

// ---------- rules ----------

function rulesView() {
  const set = app.s.settings || {};
  const t = (title, rows) => h('div', { class: 'card' }, h('h2', {}, title), h('table', { style: 'margin-top:10px' }, h('tbody', {}, rows.map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', { class: 'price', style: 'text-align:right' }, b))))));
  return h('section', { class: 'stackv' }, h('h1', {}, 'Rules'),
    h('p', { style: 'max-width:68ch' }, `Pick one quarterback, two running backs, three wide receivers, one tight end, one kicker and one team defense for $${set.cap || 50} or less. Their points add up through the Super Bowl. There are no changes after the deadline${set.lockAt ? `, ${when(set.lockAt)}` : ''}.`),
    h('div', { class: 'two' },
      t('Players', [['Touchdown pass, run or catch', 6], ['Every 20 passing yards', 1], ['Every 10 rushing yards', 1], ['Every 10 receiving yards', 1], ['Reception', 1], ['Two-point conversion', 2]]),
      t('Kicker', [['Field goal', 3], ['Field goal, 50 yards or more', 5], ['Extra point', 1]]),
      t('Defense and special teams', [['Touchdown', 6], ['Shutout', 10], ['Sack', 2], ['Interception', 2], ['Fumble recovery', 2], ['Safety', 2], ['Blocked kick', 1]])),
    h('div', { class: 'note' }, h('p', {}, 'Rushing and receiving yards are counted separately, in whole points: 59 rushing yards is 5 points, and 9 more receiving yards add nothing.'), h('p', {}, 'Kick return touchdowns and touchdowns on fakes go to the team defense, not the player.'), h('p', {}, 'Any player without a set price costs $1.'),
      set.fee > 0 && h('p', {}, `The donation is $${set.fee} per team. Submit now and pay any time before picks lock. ${set.payNote || ''}`)));
}

// ---------- shell ----------

let waiting = false;
function update() { // don't rebuild a form while someone is typing in it
  const a = document.activeElement;
  if (main.contains(a) && /INPUT|SELECT/.test(a.tagName)) { waiting = true; header(); return; }
  render(true);
}
main.addEventListener('focusout', () => setTimeout(() => { if (waiting) { waiting = false; update(); } }, 250));

function render(same) {
  const { s } = app;
  header();
  let [page, id, arg] = route();
  if (!s.ready) return;
  let view;
  if (!s.user || (!s.member && !s.admin)) view = welcome();
  else {
    if (!page) { page = app.locked() ? 'standings' : 'teams'; history.replaceState(null, '', `#/${page}`); header(); }
    if (page !== 'pick') draft = null;
    const waitingForData = !s.settings && !s.admin && page !== 'teams';
    view = waitingForData ? teamsView() : page === 'pick' ? pickView(id === 'for' ? null : id, id === 'for' && s.admin) : page === 'standings' ? standingsView() : page === 'rules' ? rulesView() : page === 'admin' && s.admin ? adminView(app, id || 'setup', arg) : teamsView();
  }
  const y = scrollY;
  main.replaceChildren(view);
  if (same === true) scrollTo(0, y);
}
window.addEventListener('hashchange', () => { render(); scrollTo(0, 0); main.focus({ preventScroll: true }); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && store && scores) refreshScores(); });

try {
  const { createStore } = demo ? await import('./store-demo.js') : await import('./store-firebase.js');
  let wasLocked = null, season = null;
  store = await createStore(() => {
    if (!store) return;
    const l = app.locked(), y = app.s.settings?.season;
    if (l && (wasLocked === false || (season && season !== y))) { scores = null; refreshScores(); }
    wasLocked = l; season = y; update();
  });
  if (localTest) window.testSignIn = store.testSignIn;
  render();
  setInterval(() => { if (wasLocked === false && app.locked()) { wasLocked = true; refreshScores(); update(); } }, 5000);
} catch (e) {
  console.error(e);
  main.replaceChildren(h('p', { class: 'wait' }, "The pool didn't load. Check your connection and reload the page."));
}
