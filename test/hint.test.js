// Unit tests for the hint finder. Every hint must be a legal play that beats
// the target (verified through classify + beats), or null when none exists.
const { test } = require('node:test');
const assert = require('node:assert');
const { RANKS } = require('../game/cards');
const { classify, beats } = require('../game/combos');
const { findHint } = require('../game/hint');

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

// Assert: the hint is non-null, every card is in hand, and it legally beats `against`.
function assertLegalHint(hand, against) {
  const hint = findHint(hand, against);
  assert.ok(hint, 'expected a hint');
  const ids = new Set(hand.map((c) => c.id));
  for (const c of hint) assert.ok(ids.has(c.id), 'hint card not in hand');
  assert.ok(beats(classify(hint), against), 'hint does not beat target');
  return hint;
}

test('leading suggests the lowest single', () => {
  const hint = findHint(h('5', '9', 'K', '3'), null);
  assert.equal(hint.length, 1);
  assert.equal(hint[0].label, '3');
});

test('beats a single with the next-higher single', () => {
  assertLegalHint(h('4', '7', 'K'), classify(h('5')));
});

test('beats a pair', () => {
  const hint = assertLegalHint(h('8', '8', '9', '9'), classify(h('7', '7')));
  assert.equal(hint.length, 2);
});

test('beats a triple+single', () => {
  assertLegalHint(h('Q', 'Q', 'Q', '3', '4'), classify(h('9', '9', '9', '5')));
});

test('beats a straight of the same length', () => {
  const hint = assertLegalHint(h('5', '6', '7', '8', '9'), classify(h('4', '5', '6', '7', '8')));
  assert.equal(hint.length, 5);
});

test('falls back to a bomb when no same-type play exists', () => {
  // Only a bomb can beat a single A here.
  const hint = assertLegalHint(h('7', '7', '7', '7', '3'), classify(h('A')));
  assert.equal(hint.length, 4);
  assert.equal(classify(hint).type, 'bomb');
});

test('rocket beats a bomb', () => {
  const hint = assertLegalHint(h('jr', 'JR', '3', '4'), classify(h('K', 'K', 'K', 'K')));
  assert.equal(classify(hint).type, 'rocket');
});

test('returns null when nothing can beat the target', () => {
  // Low singles cannot beat a pair of 2s, and there is no bomb/rocket.
  assert.equal(findHint(h('3', '4', '5'), classify(h('2', '2'))), null);
});
