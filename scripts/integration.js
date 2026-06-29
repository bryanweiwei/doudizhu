// End-to-end check over real WebSockets against a running server.
// Usage: start the server (npm start), then: node test/integration.js
// Simulates 3 players: create+join, auto-start, bid, then play to a win.
const { io } = require('socket.io-client');

const URL = process.env.URL || 'http://localhost:3000';
const ok = (m) => console.log('  ✔', m);
const die = (m) => { console.error('  ✖', m); process.exit(1); };

function mkClient(playerId) {
  const sock = io(URL, { forceNew: true });
  const c = { sock, playerId, state: null, seat: null };
  sock.on('state', (s) => { c.state = s; if (s.you != null) c.seat = s.you; });
  sock.on('errorMsg', (m) => console.log(`  [${playerId}] errorMsg: ${m}`));
  return c;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, tries = 60) {
  for (let i = 0; i < tries; i++) { if (fn()) return; await wait(50); }
  die('timeout waiting for: ' + label);
}

(async () => {
  const A = mkClient('itA'), B = mkClient('itB'), C = mkClient('itC');
  await until(() => A.sock.connected && B.sock.connected && C.sock.connected, 'all connected');

  let code = null;
  A.sock.on('joined', ({ code: c }) => (code = c));
  A.sock.emit('createRoom', { playerId: A.playerId, name: 'Alice' });
  await until(() => code, 'room created');
  ok('room created: ' + code);

  B.sock.emit('joinRoom', { playerId: B.playerId, name: 'Bob', code });
  C.sock.emit('joinRoom', { playerId: C.playerId, name: 'Cara', code });

  // Auto-start: a game should appear with 17/17/17 hands and bidding phase.
  await until(() => A.state && A.state.game && A.state.game.phase === 'bidding', 'bidding phase');
  const players = [A, B, C];
  const bySeat = {}; players.forEach((p) => (bySeat[p.seat] = p));
  if (A.state.game.counts.join(',') !== '17,17,17') die('bad deal: ' + A.state.game.counts);
  ok('dealt 17/17/17, bidding started');

  // Bidding: first bidder bids 3 to take the landlord immediately.
  const g0 = A.state.game;
  const firstSeat = g0.turn;
  bySeat[firstSeat].sock.emit('bid', { value: 3 });
  await until(() => A.state.game.phase === 'playing', 'playing phase');
  const landlord = A.state.game.landlordSeat;
  if (landlord !== firstSeat) die('landlord should be first bidder');
  if (A.state.game.counts[landlord] !== 20) die('landlord should hold 20 cards');
  ok(`landlord = seat ${landlord} with 20 cards, bottom revealed`);

  // Play to a win: landlord dumps lowest single each lead; opponents pass if able,
  // else play their lowest single. Mirrors the unit-test driver but over sockets.
  let guard = 0;
  while (A.state.game.phase === 'playing' && guard++ < 800) {
    const g = A.state.game;
    const seat = g.turn;
    const cl = bySeat[seat];
    const hand = cl.state.game.hand;
    const lead = !g.lastPlay || g.lastPlay.seat === seat;
    if (lead) {
      cl.sock.emit('play', { cardIds: [hand[hand.length - 1].id] });
    } else if (seat === landlord) {
      // try to beat with a higher single, else pass
      const lpRank = g.lastPlay.cards[0].rank;
      const beat = [...hand].reverse().find((c) => c.rank > lpRank);
      if (beat && g.lastPlay.cards.length === 1) cl.sock.emit('play', { cardIds: [beat.id] });
      else cl.sock.emit('pass');
    } else {
      cl.sock.emit('pass');
    }
    await until(() => A.state.game.turn !== seat || A.state.game.phase !== 'playing', 'turn advance', 80);
  }

  if (A.state.game.phase !== 'finished') die('game did not finish (guard hit)');
  ok(`game finished — ${A.state.game.winner} won`);

  // Reconnect check: B drops and resumes, should still see its hand/seat.
  const bSeat = B.seat;
  B.sock.disconnect();
  await wait(200);
  const B2 = mkClient('itB');
  await until(() => B2.sock.connected, 'B2 connected');
  B2.sock.emit('resume', { playerId: 'itB', code });
  await until(() => B2.state && B2.seat === bSeat, 'B resumed to same seat');
  ok('disconnect + reconnect kept the same seat');

  console.log('\nALL INTEGRATION CHECKS PASSED');
  [A, B, C, B2].forEach((c) => c.sock.disconnect());
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
