// Authoritative game state machine for ONE match of Dou Dizhu among 3 seats.
// The server owns one Game per room and calls these methods; every method
// validates the move and either mutates state or throws an Error explaining why.
//
// Seats are 0, 1, 2. Turn order is seat -> (seat+1)%3 (the "counterclockwise"
// direction is purely cosmetic on the client).

const { makeDeck, shuffle, sortHand } = require('./cards');
const { classify, beats } = require('./combos');

class GameError extends Error {}

class Game {
  // players: array of exactly 3 { playerId, name } in seat order.
  constructor(players, rng = Math.random) {
    if (!players || players.length !== 3) throw new GameError('Need exactly 3 players');
    this.players = players.map((p, seat) => ({ ...p, seat }));
    this.rng = rng;
    this.deal();
  }

  // ---- Setup ----
  deal() {
    const deck = shuffle(makeDeck(), this.rng);
    this.hands = [[], [], []];
    for (let i = 0; i < 51; i++) this.hands[i % 3].push(deck[i]);
    this.bottom = deck.slice(51); // 3 face-down landlord cards
    this.hands = this.hands.map(sortHand);

    this.phase = 'bidding';
    this.landlordSeat = null;
    this.lastPlay = null;       // { seat, combo, cards }
    this.passCount = 0;
    this.winner = null;         // 'landlord' | 'peasants'
    this.winners = [];          // seats that won

    // Bidding bookkeeping
    this.bids = [null, null, null];
    this.highestBid = 0;
    this.highestBidder = null;
    this.bidsActed = 0;
    this.firstBidder = Math.floor(this.rng() * 3);
    this.turn = this.firstBidder; // whose action it is (bid or play)
  }

  // ---- Bidding ----
  // value: 0 = pass, or 1/2/3 to claim the landlord at that stake.
  bid(seat, value) {
    if (this.phase !== 'bidding') throw new GameError('Not in bidding phase');
    if (seat !== this.turn) throw new GameError('Not your turn to bid');
    if (![0, 1, 2, 3].includes(value)) throw new GameError('Bid must be 0 (pass) or 1-3');
    if (value !== 0 && value <= this.highestBid) {
      throw new GameError(`Bid must be higher than ${this.highestBid}`);
    }

    this.bids[seat] = value;
    this.bidsActed++;
    if (value > this.highestBid) {
      this.highestBid = value;
      this.highestBidder = seat;
    }

    // End bidding: someone maxed at 3, or everyone has had one turn.
    if (value === 3 || this.bidsActed === 3) return this._resolveBidding();

    this.turn = (this.turn + 1) % 3;
    return { event: 'bid', phase: this.phase };
  }

  _resolveBidding() {
    if (this.highestBidder === null) {
      // Nobody bid — redeal and bid again.
      this.deal();
      return { event: 'redeal', phase: 'bidding' };
    }
    this.landlordSeat = this.highestBidder;
    this.hands[this.landlordSeat] = sortHand([...this.hands[this.landlordSeat], ...this.bottom]);
    this.phase = 'playing';
    this.turn = this.landlordSeat; // landlord leads the first trick
    this.lastPlay = null;
    this.passCount = 0;
    return { event: 'landlord', phase: 'playing', landlordSeat: this.landlordSeat };
  }

  // ---- Playing ----
  // cardIds: array of card ids (strings) from the player's own hand.
  play(seat, cardIds) {
    if (this.phase !== 'playing') throw new GameError('Not in playing phase');
    if (seat !== this.turn) throw new GameError('Not your turn');
    if (!Array.isArray(cardIds) || cardIds.length === 0) throw new GameError('Select at least one card');

    const hand = this.hands[seat];
    const byId = new Map(hand.map((c) => [c.id, c]));
    const seen = new Set();
    const cards = [];
    for (const id of cardIds) {
      if (!byId.has(id)) throw new GameError('You do not hold one of those cards');
      if (seen.has(id)) throw new GameError('Duplicate card in selection');
      seen.add(id);
      cards.push(byId.get(id));
    }

    const combo = classify(cards);
    if (!combo) throw new GameError('That is not a legal combination');

    // Must beat the current play unless this player is leading a fresh trick.
    const mustBeat = this.lastPlay && this.lastPlay.seat !== seat;
    if (mustBeat && !beats(combo, this.lastPlay.combo)) {
      throw new GameError('That does not beat the last play');
    }

    // Apply: remove cards from hand, record the play.
    this.hands[seat] = hand.filter((c) => !seen.has(c.id));
    this.lastPlay = { seat, combo, cards };
    this.passCount = 0;

    if (this.hands[seat].length === 0) return this._finish(seat);

    this.turn = (this.turn + 1) % 3;
    return { event: 'play', phase: this.phase, seat, cards, combo };
  }

  pass(seat) {
    if (this.phase !== 'playing') throw new GameError('Not in playing phase');
    if (seat !== this.turn) throw new GameError('Not your turn');
    if (!this.lastPlay || this.lastPlay.seat === seat) {
      throw new GameError('You must play — you cannot pass when leading');
    }

    this.passCount++;
    if (this.passCount >= 2) {
      // Both opponents passed: the last player wins the trick and leads anew.
      this.turn = this.lastPlay.seat;
      this.lastPlay = null;
      this.passCount = 0;
    } else {
      this.turn = (this.turn + 1) % 3;
    }
    return { event: 'pass', phase: this.phase, seat };
  }

  _finish(winnerSeat) {
    this.phase = 'finished';
    if (winnerSeat === this.landlordSeat) {
      this.winner = 'landlord';
      this.winners = [this.landlordSeat];
    } else {
      this.winner = 'peasants';
      this.winners = [0, 1, 2].filter((s) => s !== this.landlordSeat);
    }
    return { event: 'win', phase: 'finished', winner: this.winner, winners: this.winners };
  }

  // ---- Views ----
  // Public state visible to everyone (no hidden hands).
  publicState() {
    return {
      phase: this.phase,
      turn: this.turn,
      landlordSeat: this.landlordSeat,
      firstBidder: this.firstBidder,
      highestBid: this.highestBid,
      bids: this.bids,
      counts: this.hands.map((h) => h.length),
      lastPlay: this.lastPlay
        ? { seat: this.lastPlay.seat, cards: this.lastPlay.cards, type: this.lastPlay.combo.type }
        : null,
      bottom: this.phase === 'bidding' ? null : this.bottom, // revealed once landlord is set
      winner: this.winner,
      winners: this.winners,
      players: this.players.map((p) => ({ seat: p.seat, name: p.name })),
    };
  }

  // Per-seat view = public state + that seat's own hand.
  stateFor(seat) {
    return { ...this.publicState(), you: seat, hand: this.hands[seat] };
  }
}

module.exports = { Game, GameError };
