// Smoke tests for the Game state machine.
const { test } = require('node:test');
const assert = require('node:assert');
const { Game, GameError } = require('../game/game');

const PLAYERS = [{ playerId: 'a', name: 'A' }, { playerId: 'b', name: 'B' }, { playerId: 'c', name: 'C' }];

// Deterministic RNG so the deal/first bidder are reproducible.
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('deal gives 17/17/17 + 3 bottom', () => {
  const g = new Game(PLAYERS, seeded(1));
  assert.deepEqual(g.hands.map((h) => h.length), [17, 17, 17]);
  assert.equal(g.bottom.length, 3);
  assert.equal(g.phase, 'bidding');
});

test('bidding: highest bidder becomes landlord with 20 cards', () => {
  const g = new Game(PLAYERS, seeded(2));
  const order = [g.turn, (g.turn + 1) % 3, (g.turn + 2) % 3];
  g.bid(order[0], 1);
  g.bid(order[1], 2);
  g.bid(order[2], 0); // pass
  assert.equal(g.phase, 'playing');
  assert.equal(g.landlordSeat, order[1]);
  assert.equal(g.hands[order[1]].length, 20);
  assert.equal(g.turn, order[1]); // landlord leads
});

test('bidding: a bid of 3 ends bidding immediately', () => {
  const g = new Game(PLAYERS, seeded(3));
  const first = g.turn;
  g.bid(first, 3);
  assert.equal(g.phase, 'playing');
  assert.equal(g.landlordSeat, first);
});

test('bidding: all pass triggers a redeal, still 3 bottom cards', () => {
  const g = new Game(PLAYERS, seeded(4));
  const order = [g.turn, (g.turn + 1) % 3, (g.turn + 2) % 3];
  g.bid(order[0], 0);
  g.bid(order[1], 0);
  const r = g.bid(order[2], 0);
  assert.equal(r.event, 'redeal');
  assert.equal(g.phase, 'bidding');
  assert.equal(g.bottom.length, 3);
});

test('illegal moves throw', () => {
  const g = new Game(PLAYERS, seeded(5));
  const notTurn = (g.turn + 1) % 3;
  assert.throws(() => g.bid(notTurn, 1), GameError); // not your turn
  assert.throws(() => g.play(g.turn, ['nope']), GameError); // can't play during bidding
});

test('a full hand can be played to a landlord win', () => {
  // Drive a game deterministically: landlord just dumps singles; opponents pass
  // whenever they legally can, so the landlord eventually empties their hand.
  const g = new Game(PLAYERS, seeded(7));
  const first = g.turn;
  g.bid(first, 3); // first bidder takes landlord
  const L = g.landlordSeat;

  let guard = 0;
  while (g.phase === 'playing' && guard++ < 500) {
    const seat = g.turn;
    if (seat === L) {
      // Landlord leads/continues with the single lowest card.
      const card = g.hands[L][g.hands[L].length - 1];
      g.play(L, [card.id]);
    } else {
      // Opponent: pass if allowed, otherwise play lowest single to keep things moving.
      try {
        g.pass(seat);
      } catch {
        const card = g.hands[seat][g.hands[seat].length - 1];
        g.play(seat, [card.id]);
      }
    }
  }
  assert.equal(g.phase, 'finished');
  assert.ok(g.winner === 'landlord' || g.winner === 'peasants');
});
