// Practice mode: last year's sheet and results, saved only in this browser.
import { SLOTS, POS, cost } from './roster.js';
const KEY = 'pool-demo-v1';

// Sample teams are drawn at random from the sheet, always the same way, always under the cap.
function samples(players) {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const by = Object.fromEntries(POS.map(p => [p, Object.keys(players).filter(id => players[id].p === p && players[id].s > 0)]));
  return Array.from({ length: 8 }, (_, i) => {
    let picks;
    do {
      picks = {};
      for (const [s, p] of SLOTS) do picks[s] = by[p][Math.floor(rnd() * by[p].length)]; while (Object.entries(picks).some(([k, v]) => k !== s && v === picks[s]));
    } while (cost(picks, players) > 50 || cost(picks, players) < 45);
    return { id: `sample${i + 1}`, uid: i ? `sample${i + 1}` : 'me', owner: i ? `Sample player ${i + 1}` : 'You', name: i ? `Sample team ${i + 1}` : 'My practice team', picks, paid: i % 3 !== 0 };
  });
}

export async function createStore(changed) {
  let db;
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch { /* start fresh */ }
  const save = () => { localStorage.setItem(KEY, JSON.stringify(db)); sync(); changed(); };
  async function fresh() {
    const list = await (await fetch(new URL('../data/demo-players.json', import.meta.url))).json();
    db = {
      settings: { title: 'Playoff Fantasy Football', season: 2025, cap: 50, fee: 20, payNote: 'Pay the organizer when you submit your team.', open: true, lockAt: Date.now() - 864e5, teams: [...new Set(Object.values(list).map(p => p.t))] },
      players: list, adjustments: [], entries: samples(list), invite: 'practice', admins: ['you@example.com'],
    };
  }
  if (!db) { await fresh(); localStorage.setItem(KEY, JSON.stringify(db)); }
  const s = { ready: true, user: { uid: 'me', name: 'You', email: 'you@example.com' }, admin: true, member: true, members: [], error: '' };
  const sync = () => Object.assign(s, { settings: db.settings, players: db.players, adjustments: db.adjustments, entries: db.entries, mine: db.entries.filter(e => e.uid === 'me'), invite: db.invite, admins: db.admins });
  sync();
  queueMicrotask(changed);
  const act = f => async (...a) => { const r = f(...a); save(); return r; };
  return {
    state: s, demo: true, now: () => Date.now(),
    signIn: async () => {}, signOut: async () => {},
    setPhase: act(locked => { db.settings.lockAt = Date.now() + (locked ? -864e5 : 3 * 864e5); db.settings.open = true; }),
    reset: async () => { await fresh(); save(); },
    saveEntry: act(e => { const id = e.id || `t${Date.now()}`; const row = { ...e, id }; const i = db.entries.findIndex(x => x.id === id); if (i < 0) db.entries.push(row); else db.entries[i] = row; return id; }),
    deleteEntry: act(id => { db.entries = db.entries.filter(e => e.id !== id); }),
    setPaid: act((id, paid) => { db.entries.find(e => e.id === id).paid = paid; }),
    saveSettings: act(p => { Object.assign(db.settings, p); }),
    savePlayers: act(list => { db.players = list; }),
    saveAdjustments: act(list => { db.adjustments = list; }),
    setInvite: act(code => { db.invite = code; }),
    addAdmin: act(e => { db.admins = [...new Set([...db.admins, e.trim().toLowerCase()])]; }),
    removeAdmin: act(e => { db.admins = db.admins.filter(x => x !== e); }),
    removeMember: async () => {},
  };
}
