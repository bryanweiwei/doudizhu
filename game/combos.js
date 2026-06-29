// Combination detection and comparison for Dou Dizhu.
//
// classify(cards) -> a combo descriptor { type, value, length } or null if the
// set of cards is not a legal play. All comparisons use card.rank (see cards.js).
//
//   type    - one of the COMBO type strings below
//   value   - the rank used to compare two plays of the same type (e.g. the
//             triple's rank for a triple+single, the top rank for a straight)
//   length  - total number of cards; plays of the same type must match length
//             before value is compared (so a 6-card straight can't beat a 5-card one)
//
// beats(play, prev) -> true if `play` legally beats `prev` (both are descriptors).

const { SMALL_JOKER, BIG_JOKER } = require('./cards');

const TYPES = {
  SINGLE: 'single',
  PAIR: 'pair',
  TRIPLE: 'triple',
  TRIPLE_SINGLE: 'triple_single', // 三带一
  TRIPLE_PAIR: 'triple_pair',     // 三带二
  STRAIGHT: 'straight',           // 顺子 (5+ singles)
  STRAIGHT_PAIR: 'straight_pair', // 连对 (3+ consecutive pairs)
  AIRPLANE: 'airplane',           // 飞机 — pure consecutive triples
  AIRPLANE_SINGLE: 'airplane_single', // 飞机带单翼
  AIRPLANE_PAIR: 'airplane_pair',     // 飞机带双翼
  FOUR_TWO_SINGLE: 'four_two_single', // 四带二 (two singles)
  FOUR_TWO_PAIR: 'four_two_pair',     // 四带两对
  BOMB: 'bomb',                   // 炸弹
  ROCKET: 'rocket',               // 王炸 (both jokers)
};

// Build rank -> count map, plus helpers.
function countRanks(cards) {
  const counts = new Map();
  for (const c of cards) counts.set(c.rank, (counts.get(c.rank) || 0) + 1);
  return counts;
}

// Are these distinct ranks consecutive and all within 3..A (no 2s, no jokers)?
// `sorted` is an ascending array of distinct ranks.
function isConsecutiveRun(sorted) {
  if (sorted.length === 0) return false;
  if (sorted[sorted.length - 1] >= SMALL_JOKER) return false; // jokers
  if (sorted[sorted.length - 1] > 14) return false;           // 2 (rank 15) not allowed
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] !== sorted[i - 1] + 1) return false;
  }
  return true;
}

function classify(cards) {
  const n = cards.length;
  if (n === 0) return null;
  const counts = countRanks(cards);
  const ranks = [...counts.keys()].sort((a, b) => a - b);

  // Group ranks by how many times they appear.
  const byCount = { 1: [], 2: [], 3: [], 4: [] };
  for (const [rank, c] of counts) {
    if (byCount[c]) byCount[c].push(rank);
    else return null; // count > 4 impossible with a single deck
  }
  for (const k of [1, 2, 3, 4]) byCount[k].sort((a, b) => a - b);

  // ---- Rocket: both jokers ----
  if (n === 2 && counts.has(SMALL_JOKER) && counts.has(BIG_JOKER)) {
    return { type: TYPES.ROCKET, value: BIG_JOKER, length: 2 };
  }

  // ---- Bomb: four of a kind ----
  if (n === 4 && byCount[4].length === 1) {
    return { type: TYPES.BOMB, value: byCount[4][0], length: 4 };
  }

  // ---- Singletons / pairs / triples ----
  if (n === 1) return { type: TYPES.SINGLE, value: ranks[0], length: 1 };
  if (n === 2 && byCount[2].length === 1) return { type: TYPES.PAIR, value: ranks[0], length: 2 };
  if (n === 3 && byCount[3].length === 1) return { type: TYPES.TRIPLE, value: ranks[0], length: 3 };

  // ---- Triple + single / triple + pair ----
  if (n === 4 && byCount[3].length === 1 && byCount[1].length === 1) {
    return { type: TYPES.TRIPLE_SINGLE, value: byCount[3][0], length: 4 };
  }
  if (n === 5 && byCount[3].length === 1 && byCount[2].length === 1) {
    return { type: TYPES.TRIPLE_PAIR, value: byCount[3][0], length: 5 };
  }

  // ---- Straight: 5+ distinct consecutive singles ----
  if (n >= 5 && byCount[1].length === n && isConsecutiveRun(ranks)) {
    return { type: TYPES.STRAIGHT, value: ranks[ranks.length - 1], length: n };
  }

  // ---- Straight pairs (连对): 3+ consecutive pairs ----
  if (n >= 6 && n % 2 === 0 && byCount[2].length === n / 2 && isConsecutiveRun(byCount[2])) {
    return { type: TYPES.STRAIGHT_PAIR, value: byCount[2][byCount[2].length - 1], length: n };
  }

  // ---- Airplane family: 2+ consecutive triples, optionally with attachments ----
  const triples = byCount[3];
  const quads = byCount[4];
  // The "core" triples for an airplane can include ranks that appear 4 times only
  // if we treat one of them as a triple — but standard play uses pure triples for the
  // spine, so we require the spine ranks to each appear exactly 3 times.
  if (triples.length >= 2 && isConsecutiveRun(triples)) {
    const k = triples.length;
    const spine = k * 3;
    const extra = n - spine;
    const top = triples[triples.length - 1];

    if (extra === 0) {
      return { type: TYPES.AIRPLANE, value: top, length: n };
    }
    // With single wings: exactly k extra cards, each used as a single. The extra
    // cards must NOT overlap the spine ranks (they're separate attachments) and
    // must not themselves be a quad sitting on a spine rank.
    if (extra === k && quads.length === 0) {
      // remaining cards = everything not in the spine triples
      const attachRanks = [];
      for (const [rank, c] of counts) {
        if (triples.includes(rank)) continue;
        for (let i = 0; i < c; i++) attachRanks.push(rank);
      }
      if (attachRanks.length === k) {
        return { type: TYPES.AIRPLANE_SINGLE, value: top, length: n };
      }
    }
    // With pair wings: k extra pairs (2k cards), each a distinct rank pair.
    if (extra === 2 * k) {
      const pairWings = byCount[2].filter((r) => !triples.includes(r));
      if (pairWings.length === k && byCount[1].length === 0 && byCount[4].length === 0) {
        return { type: TYPES.AIRPLANE_PAIR, value: top, length: n };
      }
    }
  }

  // ---- Four with two (四带二) — NOT a bomb ----
  if (n === 6 && byCount[4].length === 1 && byCount[2].length === 0 && byCount[3].length === 0) {
    // four + two singles
    return { type: TYPES.FOUR_TWO_SINGLE, value: byCount[4][0], length: 6 };
  }
  if (n === 8 && byCount[4].length === 1 && byCount[2].length === 2) {
    // four + two pairs
    return { type: TYPES.FOUR_TWO_PAIR, value: byCount[4][0], length: 8 };
  }

  return null;
}

const BOMB_TYPES = new Set([TYPES.BOMB, TYPES.ROCKET]);

// Does `play` legally beat `prev`? Both are descriptors from classify().
function beats(play, prev) {
  if (!play) return false;
  if (!prev) return true; // leading a new trick: any legal play is fine

  if (play.type === TYPES.ROCKET) return true; // rocket beats everything
  if (prev.type === TYPES.ROCKET) return false;

  if (play.type === TYPES.BOMB) {
    if (prev.type === TYPES.BOMB) return play.value > prev.value;
    return true; // bomb beats any non-bomb, non-rocket
  }
  if (prev.type === TYPES.BOMB) return false; // only a bigger bomb/rocket beats a bomb

  // Both are normal plays: must match type and length, then compare value.
  if (play.type !== prev.type) return false;
  if (play.length !== prev.length) return false;
  return play.value > prev.value;
}

// Convenience: is this set of cards a legal play at all?
function isValidCombo(cards) {
  return classify(cards) !== null;
}

module.exports = { TYPES, classify, beats, isValidCombo, isConsecutiveRun, BOMB_TYPES };
