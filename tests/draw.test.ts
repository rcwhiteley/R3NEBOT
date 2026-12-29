import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawWinners } from '../src/draw.js';

const entrants = [
  { userId: 'p1', weight: 2 },
  { userId: 'p2', weight: 5 },
  { userId: 'p3', weight: 1 },
];

test('la ruleta usa intervalos de peso multiplicado por 10', () => {
  for (const [ticket, expected] of [
    [0, 'p1'], [19, 'p1'], [20, 'p2'], [69, 'p2'], [70, 'p3'], [79, 'p3'],
  ] as const) {
    const winner = drawWinners(entrants, 1, true, (total) => {
      assert.equal(total, 80);
      return ticket;
    });
    assert.equal(winner[0]?.userId, expected);
  }
});

test('retira a cada ganador y recalcula el total antes del siguiente', () => {
  const totals: number[] = [];
  const tickets = [20, 29];
  const winners = drawWinners(entrants, 2, true, (total) => {
    totals.push(total);
    return tickets.shift()!;
  });
  assert.deepEqual(totals, [80, 30]);
  assert.deepEqual(winners.map((winner) => winner.userId), ['p2', 'p3']);
  assert.deepEqual(entrants.map((entrant) => entrant.userId), ['p1', 'p2', 'p3']);
});

test('sin peso asigna diez números a cada participante', () => {
  const winner = drawWinners(entrants, 1, false, (total) => {
    assert.equal(total, 30);
    return 20;
  });
  assert.equal(winner[0]?.userId, 'p3');
});
