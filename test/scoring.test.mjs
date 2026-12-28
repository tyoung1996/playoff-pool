// Run with: node --test
// Covers rules that did not come up in the 2025-26 playoff games used to check the scoring.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreGame } from '../js/scoring.js';
import { problems, maxFor } from '../js/roster.js';

const stat = (name, labels, ...ath) => ({ name, labels, athletes: ath.map(([id, n, ...stats]) => ({ athlete: { id, displayName: n }, stats: stats.map(String) })) });
const game = ({ state = 'post', score = [20, 0], home = [], away = [], scoring = [], plays = [] } = {}) => ({
  header: { id: '1', competitions: [{ status: { type: { state, completed: state === 'post' } }, competitors: [
    { homeAway: 'home', score: String(score[0]), team: { id: '1', abbreviation: 'HOM' } }, { homeAway: 'away', score: String(score[1]), team: { id: '2', abbreviation: 'AWY' } }] }] },
  boxscore: { players: [{ team: { id: '1', abbreviation: 'HOM' }, statistics: home }, { team: { id: '2', abbreviation: 'AWY' }, statistics: away }], teams: [] },
  scoringPlays: scoring.map(([id, kind, text, team]) => ({ id, type: { text: kind }, text, team: { id: team } })),
  drives: { previous: [{ plays: plays.map(([id, text, team, scoringPlay]) => ({ id, text, scoringPlay, start: { team: { id: team } }, type: { text: '' } })) }] },
});
const RUSH = ['CAR', 'YDS', 'AVG', 'TD', 'LONG'], REC = ['REC', 'YDS', 'AVG', 'TD', 'LONG', 'TGTS'], KICK = ['FG', 'PCT', 'LONG', 'XP', 'PTS'];
const pts = (g, id) => g.players[id]?.pts || 0;

test('rushing and receiving yards round down separately, and losses cost nothing', () => {
  const g = scoreGame(game({ score: [20, 3], home: [stat('rushing', RUSH, ['a', 'A', 9, 59, 0, 0, 0], ['b', 'B', 1, -12, 0, 0, 0]), stat('receiving', REC, ['a', 'A', 2, 9, 0, 0, 0, 2])] }));
  assert.equal(pts(g, 'a'), 5 + 2);
  assert.equal(pts(g, 'b'), 0);
});
test('shutout counts only once the game is over', () => {
  assert.equal(pts(scoreGame(game({ state: 'in' })), 'DST-HOM'), 0);
  assert.equal(pts(scoreGame(game()), 'DST-HOM'), 10);
});
test('safety', () => {
  assert.equal(pts(scoreGame(game({ score: [2, 3], scoring: [['1', 'Safety', 'QB sacked in end zone for a Safety', '1']] })), 'DST-HOM'), 2);
});
test('two-point run counts, failed try does not', () => {
  const run = r => scoreGame(game({ score: [8, 3], home: [stat('rushing', RUSH, ['a', 'Al Runner', 1, 1, 1, 1, 1])], scoring: [['1', 'Rushing Touchdown', `Al Runner 1 Yd Rush (${r})`, '1']] }));
  assert.equal(pts(run('Al Runner Run for Two-Point Conversion'), 'a'), 8);
  assert.equal(pts(run('Two-Point Run Conversion Failed'), 'a'), 6);
});
test('blocked kicks go to the other team, including extra points', () => {
  const g = scoreGame(game({ score: [6, 3], scoring: [['1', 'Rushing Touchdown', 'A 1 Yd Rush (PAT Blocked)', '1']], plays: [['1', 'A for 1 yard, TOUCHDOWN. Extra point is BLOCKED (X).', '1', true], ['2', 'K punt is BLOCKED by Y.', '1'], ['3', 'K punt is BLOCKED by Y. PENALTY, No Play.', '1']] }));
  assert.equal(pts(g, 'DST-AWY'), 2);
});
test('kick return touchdown goes to the defense', () => {
  assert.equal(pts(scoreGame(game({ score: [7, 3], scoring: [['1', 'Punt Return Touchdown', 'Z 80 Yd Punt Return (K Kick)', '1']] })), 'DST-HOM'), 6);
});
test('fakes and own-fumble scores are flagged for a person to decide', () => {
  const g = scoreGame(game({ score: [14, 3], scoring: [['1', 'Rushing Touchdown', 'H 4 Yd Rush (K Kick)', '1'], ['2', 'Fumble Recovery (Own)', 'T 2 Yd Fumble Recovery (K Kick)', '1']], plays: [['1', '(Field Goal formation) H up the middle for 4 yards, TOUCHDOWN.', '1', true], ['2', 'QB FUMBLES, recovered by T, TOUCHDOWN.', '1', true]] }));
  assert.equal(g.flags.length, 2);
  assert.equal(pts(g, 'DST-HOM'), 0);
});
test('a long field goal with no matching play is flagged', () => {
  const g = scoreGame(game({ score: [6, 3], home: [stat('kicking', KICK, ['k', 'K', '2/2', 100, 55, '0/0', 6])], scoring: [['1', 'Field Goal Good', 'K 40 Yd Field Goal', '1']] }));
  assert.equal(pts(g, 'k'), 6);
  assert.equal(g.flags.length, 1);
});
test('budget leaves $1 for each open spot', () => {
  const players = { q: { n: 'Q', p: 'QB', c: 11 } };
  assert.equal(maxFor('RB1', { QB: 'q' }, players, 50), 50 - 11 - 7);
  assert.deepEqual(problems({ QB: 'q' }, players, 50), ['8 spots still open']);
});
