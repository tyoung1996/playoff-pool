// Suggests salaries: rank players by season points and their team's Super Bowl odds,
// then hand out last year's price ladder in that order. The organizer has the final say.

export const LADDER = {
  QB: [11, 11, 10, 10, 9, 9, 9, 8, 8, 7, 7, 6, 6, 5],
  RB: [10, 10, 9, 9, 9, 9, 8, 8, 8, 8, 8, 7, 7, 7, 6, 6, 6, 6, 5, 5, 4, 4, 4, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2],
  WR: [11, 11, 10, 10, 9, 9, 9, 8, 8, 8, 8, 8, 7, 7, 7, 7, 7, 7, 7, 6, 6, 6, 6, 6, 6, 5, 5, 4, 4, 4, 4, 3, 3, 3, 2, 2, 2, 2, 2],
  TE: [9, 9, 8, 8, 8, 7, 7, 6, 6, 5, 5, 4, 4, 3, 3, 2, 2],
  K: [4, 4, 4, 3, 3, 3, 3, 2, 2, 2, 2, 1, 1, 1],
  DST: [4, 4, 3, 3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1],
};

// How hard Super Bowl odds pull on price. Chosen by fitting last year's sheet.
export const ODDS_WEIGHT = 0.1;

const n = v => parseFloat(String(v ?? 0).replace(/,/g, '')) || 0;

// One row of ESPN season stats -> pool points for the season (fractions are fine for ranking).
export function seasonPoints(cats) {
  const g = (c, k) => n(cats[c]?.[k]);
  return g('passing', 'passingYards') / 20 + 6 * g('passing', 'passingTouchdowns')
    + g('rushing', 'rushingYards') / 10 + 6 * g('rushing', 'rushingTouchdowns')
    + g('receiving', 'receivingYards') / 10 + 6 * g('receiving', 'receivingTouchdowns') + g('receiving', 'receptions')
    + g('kicking', 'extraPointsMade') + 3 * g('kicking', 'fieldGoalsMade') + 2 * g('kicking', 'fieldGoalsMade50');
}

export const defensePoints = cats =>
  2 * n(cats.defensive?.sacks) + 2 * n(cats.defensiveinterceptions?.interceptions)
  + 2 * n(cats.general?.fumblesRecovered) + 6 * n(cats.defensiveinterceptions?.interceptionTouchdowns);

export const chance = american => { const a = n(american); return !a ? 0.005 : a > 0 ? 100 / (a + 100) : -a / (-a + 100); };

// players: [{id, pos, team, pts, games}]  odds: {teamAbbr: 0..1}  ->  {id: price}
export function suggest(players, odds, weight = ODDS_WEIGHT) {
  const out = {};
  for (const pos of Object.keys(LADDER)) {
    let list = players.filter(p => p.pos === pos).map(p => {
      // Blend totals with per-game so a star who missed time is not priced like a backup.
      const perGame = p.games >= 4 ? (p.pts / p.games) * 17 : p.pts;
      return { ...p, value: ((p.pts + perGame) / 2) * Math.max(odds[p.team] ?? 0.005, 0.005) ** weight };
    }).sort((a, b) => b.value - a.value);
    if (pos === 'QB' || pos === 'K') { // only each team's starter is worth real money
      const got = new Set();
      list = list.filter(p => { if (got.has(p.team)) { out[p.id] = 1; return false; } got.add(p.team); return true; });
    }
    list.forEach((p, i) => { out[p.id] = p.value > 0 ? LADDER[pos][i] ?? 1 : 1; });
  }
  return out;
}
