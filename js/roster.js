// Roster shape and checks shared by the team builder and the admin page.
// firestore.rules enforces the same things on the server.
export const SLOTS = [
  ['QB', 'QB'], ['RB1', 'RB'], ['RB2', 'RB'], ['WR1', 'WR'], ['WR2', 'WR'], ['WR3', 'WR'], ['TE', 'TE'], ['K', 'K'], ['DST', 'DST'],
];
export const POS = ['QB', 'RB', 'WR', 'TE', 'K', 'DST'];
export const POS_NAME = { QB: 'Quarterback', RB: 'Running back', WR: 'Wide receiver', TE: 'Tight end', K: 'Kicker', DST: 'Defense' };
export const slotPos = slot => SLOTS.find(s => s[0] === slot)[1];

export const cost = (picks, players) => SLOTS.reduce((t, [s]) => t + (players[picks[s]]?.c || 0), 0);
export const openSlots = picks => SLOTS.filter(([s]) => !picks[s]);

// Most you can spend on one slot and still fill every other empty slot at $1.
export function maxFor(slot, picks, players, cap) {
  const without = { ...picks, [slot]: null };
  return cap - cost(without, players) - (openSlots(without).length - 1);
}

export function problems(picks, players, cap) {
  const out = [];
  const empty = openSlots(picks);
  if (empty.length) out.push(`${empty.length} spot${empty.length > 1 ? 's' : ''} still open`);
  for (const [s, pos] of SLOTS) {
    if (!picks[s]) continue;
    const p = players[picks[s]];
    if (!p) out.push(`The ${s} pick is no longer on the player list`);
    else if (p.p !== pos) out.push(`${p.n} can't play ${pos}`);
  }
  const ids = SLOTS.map(([s]) => picks[s]).filter(Boolean);
  if (new Set(ids).size < ids.length) out.push('The same player is picked twice');
  const over = cost(picks, players) - cap;
  if (over > 0) out.push(`$${over} over the cap`);
  return out;
}
