// Hint finder: given a hand and the play that must be beaten (or null when
// leading), return a small legal play (array of card objects) to suggest, or
// null when there is no legal play (the player should pass).
//
// It is not "optimal" strategy — it just finds the lowest legal play so the
// suggestion spends weak cards first. Every candidate is validated through the
// real rules engine (classify + beats), so a hint can never be an illegal move.

const { classify, beats } = require('./combos');
const { SMALL_JOKER, BIG_JOKER } = require('./cards');

function findHint(hand, against) {
  const sorted = [...hand].sort((a, b) => a.rank - b.rank);
  const byRank = new Map();
  for (const c of sorted) {
    if (!byRank.has(c.rank)) byRank.set(c.rank, []);
    byRank.get(c.rank).push(c);
  }
  const ranksAsc = [...byRank.keys()].sort((a, b) => a - b);
  const countOf = (r) => (byRank.get(r) ? byRank.get(r).length : 0);
  const take = (r, n) => byRank.get(r).slice(0, n);
  const ok = (cards) => {
    if (!cards) return null;
    const c = classify(cards);
    return c && beats(c, against) ? cards : null;
  };

  // Leading a fresh trick: suggest the single lowest card.
  if (!against) return [sorted[0]];

  const t = against.type;
  const V = against.value;

  if (t === 'single') {
    for (const c of sorted) if (c.rank > V) return [c];
  } else if (t === 'pair') {
    for (const r of ranksAsc) if (r > V && countOf(r) >= 2) return take(r, 2);
  } else if (t === 'triple') {
    for (const r of ranksAsc) if (r > V && countOf(r) >= 3) return take(r, 3);
  } else if (t === 'triple_single') {
    for (const r of ranksAsc) if (r > V && countOf(r) >= 3) {
      const extra = sorted.find((c) => c.rank !== r);
      const res = extra && ok([...take(r, 3), extra]);
      if (res) return res;
    }
  } else if (t === 'triple_pair') {
    for (const r of ranksAsc) if (r > V && countOf(r) >= 3) {
      const pr = ranksAsc.find((rr) => rr !== r && countOf(rr) >= 2);
      const res = pr != null && ok([...take(r, 3), ...take(pr, 2)]);
      if (res) return res;
    }
  } else if (t === 'straight') {
    const L = against.length;
    for (let top = V + 1; top <= 14; top++) {
      const lo = top - L + 1;
      if (lo < 3) continue;
      const cards = [];
      let good = true;
      for (let r = lo; r <= top; r++) { if (countOf(r) < 1) { good = false; break; } cards.push(byRank.get(r)[0]); }
      if (good && ok(cards)) return cards;
    }
  } else if (t === 'straight_pair') {
    const k = against.length / 2;
    for (let top = V + 1; top <= 14; top++) {
      const lo = top - k + 1;
      if (lo < 3) continue;
      const cards = [];
      let good = true;
      for (let r = lo; r <= top; r++) { if (countOf(r) < 2) { good = false; break; } cards.push(...take(r, 2)); }
      if (good && ok(cards)) return cards;
    }
  } else if (t === 'airplane' || t === 'airplane_single' || t === 'airplane_pair') {
    const k = t === 'airplane' ? against.length / 3 : t === 'airplane_single' ? against.length / 4 : against.length / 5;
    for (let top = V + 1; top <= 14; top++) {
      const lo = top - k + 1;
      if (lo < 3) continue;
      const spine = [];
      const spineRanks = [];
      let good = true;
      for (let r = lo; r <= top; r++) { if (countOf(r) < 3) { good = false; break; } spine.push(...take(r, 3)); spineRanks.push(r); }
      if (!good) continue;
      if (t === 'airplane') { if (ok(spine)) return spine; continue; }
      if (t === 'airplane_single') {
        const wings = [];
        for (const c of sorted) { if (spineRanks.includes(c.rank)) continue; if (wings.length < k) wings.push(c); }
        const res = wings.length === k && ok([...spine, ...wings]);
        if (res) return res;
      } else {
        const wings = [];
        for (const r of ranksAsc) {
          if (spineRanks.includes(r)) continue;
          if (countOf(r) >= 2 && wings.length / 2 < k) wings.push(...take(r, 2));
        }
        const res = wings.length === 2 * k && ok([...spine, ...wings]);
        if (res) return res;
      }
    }
  } else if (t === 'four_two_single' || t === 'four_two_pair') {
    for (const r of ranksAsc) if (r > V && countOf(r) === 4) {
      const four = take(r, 4);
      if (t === 'four_two_single') {
        const extras = [];
        for (const rr of ranksAsc) { if (rr === r) continue; extras.push(byRank.get(rr)[0]); if (extras.length === 2) break; }
        const res = extras.length === 2 && ok([...four, ...extras]);
        if (res) return res;
      } else {
        const prs = [];
        for (const rr of ranksAsc) { if (rr === r) continue; if (countOf(rr) >= 2 && prs.length / 2 < 2) prs.push(...take(rr, 2)); }
        const res = prs.length === 4 && ok([...four, ...prs]);
        if (res) return res;
      }
    }
  }

  // Fallbacks that beat (almost) anything: bombs ascending, then the rocket.
  for (const r of ranksAsc) if (countOf(r) === 4) { const res = ok(take(r, 4)); if (res) return res; }
  if (countOf(SMALL_JOKER) >= 1 && countOf(BIG_JOKER) >= 1) {
    const res = ok([byRank.get(SMALL_JOKER)[0], byRank.get(BIG_JOKER)[0]]);
    if (res) return res;
  }
  return null; // nothing legal — the player must pass
}

module.exports = { findHint };
