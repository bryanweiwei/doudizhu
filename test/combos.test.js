// Unit tests for the combination engine. Run with: npm test
const { test } = require('node:test');
const assert = require('node:assert');
const { RANKS } = require('../game/cards');
const { classify, beats, TYPES } = require('../game/combos');

// Build a hand from rank labels, e.g. h('3','3','4'). Suits are assigned just to
// keep card ids distinct; only rank matters for combo logic. Jokers: 'jr','JR'.
function h(...labels) {
  const suits = ['S', 'H', 'C', 'D'];
  const used = {};
  return labels.map((label) => {
    const rank = RANKS[label];
    const n = (used[label] = (used[label] || 0) + 1);
    const suit = label === 'jr' || label === 'JR' ? 'JOKER' : suits[(n - 1) % 4];
    return { id: label + suit + n, rank, label, suit };
  });
}

const type = (...labels) => {
  const c = classify(h(...labels));
  return c && c.type;
};

test('singles, pairs, triples', () => {
  assert.equal(type('5'), TYPES.SINGLE);
  assert.equal(type('K', 'K'), TYPES.PAIR);
  assert.equal(type('7', '7', '7'), TYPES.TRIPLE);
  assert.equal(type('5', '6'), null);        // two different ranks is nothing
  assert.equal(type('7', '7', '8'), null);   // not a real pair/triple
});

test('triple with attachments', () => {
  assert.equal(type('9', '9', '9', '4'), TYPES.TRIPLE_SINGLE);
  assert.equal(type('9', '9', '9', '4', '4'), TYPES.TRIPLE_PAIR);
  assert.equal(type('9', '9', '9', '4', '5'), null); // 三带二 must be a real pair
});

test('rocket and bombs', () => {
  assert.equal(type('jr', 'JR'), TYPES.ROCKET);
  assert.equal(type('6', '6', '6', '6'), TYPES.BOMB);
  assert.equal(type('jr'), TYPES.SINGLE); // a lone joker is just a single
  assert.equal(type('JR'), TYPES.SINGLE);
});

test('straights', () => {
  assert.equal(type('3', '4', '5', '6', '7'), TYPES.STRAIGHT);
  assert.equal(type('10', 'J', 'Q', 'K', 'A'), TYPES.STRAIGHT);
  assert.equal(type('3', '4', '5', '6'), null);            // too short (<5)
  assert.equal(type('J', 'Q', 'K', 'A', '2'), null);       // 2 cannot be in a straight
  assert.equal(type('3', '4', '5', '6', '8'), null);       // not consecutive
  assert.equal(type('A', '2', '3', '4', '5'), null);       // no wrap-around
});

test('consecutive pairs (连对)', () => {
  assert.equal(type('3', '3', '4', '4', '5', '5'), TYPES.STRAIGHT_PAIR);
  assert.equal(type('3', '3', '4', '4'), null);            // need 3+ pairs
  assert.equal(type('A', 'A', '2', '2', '3', '3'), null);  // 2 not allowed
});

test('airplanes', () => {
  assert.equal(type('3', '3', '3', '4', '4', '4'), TYPES.AIRPLANE);
  assert.equal(type('3', '3', '3', '4', '4', '4', '5', '6'), TYPES.AIRPLANE_SINGLE);
  assert.equal(type('3', '3', '3', '4', '4', '4', '5', '5', '6', '6'), TYPES.AIRPLANE_PAIR);
  assert.equal(type('3', '3', '3', '5', '5', '5'), null);  // triples not consecutive
});

test('four with two', () => {
  assert.equal(type('8', '8', '8', '8', '3', '5'), TYPES.FOUR_TWO_SINGLE);
  assert.equal(type('8', '8', '8', '8', '3', '3', '5', '5'), TYPES.FOUR_TWO_PAIR);
});

test('beats: same type higher value', () => {
  const lo = classify(h('5'));
  const hi = classify(h('9'));
  assert.equal(beats(hi, lo), true);
  assert.equal(beats(lo, hi), false);
  assert.equal(beats(lo, lo), false); // equal does not beat
});

test('beats: different type cannot beat (non-bomb)', () => {
  const single = classify(h('A'));
  const pair = classify(h('3', '3'));
  assert.equal(beats(single, pair), false);
  assert.equal(beats(pair, single), false);
});

test('beats: straights must match length', () => {
  const five = classify(h('3', '4', '5', '6', '7'));
  const six = classify(h('3', '4', '5', '6', '7', '8'));
  assert.equal(beats(six, five), false); // different length, even though "bigger"
});

test('beats: bombs and rocket hierarchy', () => {
  const single = classify(h('2'));
  const bombLo = classify(h('5', '5', '5', '5'));
  const bombHi = classify(h('9', '9', '9', '9'));
  const rocket = classify(h('jr', 'JR'));
  assert.equal(beats(bombLo, single), true);   // bomb beats normal play
  assert.equal(beats(bombHi, bombLo), true);    // higher bomb beats lower bomb
  assert.equal(beats(bombLo, bombHi), false);
  assert.equal(beats(rocket, bombHi), true);    // rocket beats any bomb
  assert.equal(beats(single, bombLo), false);   // normal play cannot beat a bomb
  assert.equal(beats(rocket, single), true);    // rocket beats everything
});

test('beats: four-with-two is NOT a bomb', () => {
  const fourTwo = classify(h('8', '8', '8', '8', '3', '5'));
  const single = classify(h('A'));
  assert.equal(fourTwo.type, TYPES.FOUR_TWO_SINGLE);
  assert.equal(beats(fourTwo, single), false); // cannot beat a single; only a real bomb can
});

test('leading: any valid play beats null', () => {
  assert.equal(beats(classify(h('3')), null), true);
});
