// Card model and deck for Dou Dizhu (Fight the Landlord).
//
// A card is a plain object: { id, rank, label, suit }
//   id    - unique string across the 54-card deck, e.g. "3S", "10H", "AC", "x", "X"
//   rank  - numeric value used for ALL comparisons (see RANKS below)
//   label - human label of the rank: "3".."10","J","Q","K","A","2","jr","JR"
//   suit  - "S","H","C","D" for normal cards, "JOKER" for the two jokers

// Rank order low -> high: 3 4 5 6 7 8 9 10 J Q K A 2, small joker, big joker.
const RANKS = {
  '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
  'J': 11, 'Q': 12, 'K': 13, 'A': 14, '2': 15,
  'jr': 16, // small joker
  'JR': 17, // big joker
};

const SUITS = ['S', 'H', 'C', 'D'];
const SUIT_SYMBOL = { S: '♠', H: '♥', C: '♣', D: '♦' }; // ♠ ♥ ♣ ♦

const SMALL_JOKER = 16;
const BIG_JOKER = 17;

// Build a fresh, ordered 54-card deck.
function makeDeck() {
  const deck = [];
  for (const label of ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2']) {
    for (const suit of SUITS) {
      deck.push({ id: label + suit, rank: RANKS[label], label, suit });
    }
  }
  deck.push({ id: 'x', rank: SMALL_JOKER, label: 'jr', suit: 'JOKER' });
  deck.push({ id: 'X', rank: BIG_JOKER, label: 'JR', suit: 'JOKER' });
  return deck;
}

// Fisher-Yates shuffle (in place) using a supplied RNG (defaults to Math.random).
function shuffle(deck, rng = Math.random) {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

// Sort a hand high -> low so a player's cards display in a sensible order.
function sortHand(cards) {
  return [...cards].sort((a, b) => b.rank - a.rank || a.suit.localeCompare(b.suit));
}

module.exports = {
  RANKS, SUITS, SUIT_SYMBOL, SMALL_JOKER, BIG_JOKER,
  makeDeck, shuffle, sortHand,
};
