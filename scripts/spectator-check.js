// Headless end-to-end check for spectator mode.
// Verifies a 4th joiner watches without ever receiving hand data, and cannot act.
//
//   node scripts/spectator-check.js            (expects the server on :3000)
//   PORT=4000 node scripts/spectator-check.js
//
// Exits non-zero if any assertion fails.

const { io } = require('socket.io-client');

const URL = `http://localhost:${process.env.PORT || 3000}`;
const pid = (n) => `spec-test-${n}-${process.pid}`;

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failures++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A tiny client wrapper that remembers the latest 'state' it received.
function client(name) {
  const sock = io(URL, { forceNew: true, transports: ['websocket'] });
  const c = { sock, name, last: null, errors: [] };
  sock.on('state', (s) => (c.last = s));
  sock.on('errorMsg', (m) => c.errors.push(m));
  return c;
}
const connected = (c) => new Promise((res) => c.sock.on('connect', res));

(async () => {
  // Three seated players.
  const p0 = client('P0');
  const p1 = client('P1');
  const p2 = client('P2');
  const spec = client('Spec');
  await Promise.all([p0, p1, p2, spec].map(connected));

  // P0 creates; grab the room code.
  let code = null;
  p0.sock.on('joined', (d) => (code = d.code));
  p0.sock.emit('createRoom', { playerId: pid('p0'), name: 'Alice' });
  await wait(150);
  ok(!!code, `room created (code ${code})`);

  // P1, P2 join → game auto-starts.
  p1.sock.emit('joinRoom', { playerId: pid('p1'), name: 'Bob', code });
  p2.sock.emit('joinRoom', { playerId: pid('p2'), name: 'Cara', code });
  await wait(200);
  ok(p0.last && p0.last.game && p0.last.game.phase === 'bidding', 'game started (bidding)');
  ok(Array.isArray(p0.last.game.hand) && p0.last.game.hand.length === 17, 'player sees own 17-card hand');

  // The 4th joiner becomes a spectator.
  spec.sock.emit('joinRoom', { playerId: pid('spec'), name: 'Watcher', code });
  await wait(200);
  ok(spec.last && spec.last.you === null, 'spectator has no seat (you === null)');
  ok(spec.last && spec.last.game && spec.last.game.hand === undefined, 'spectator state carries NO hand field');
  ok(spec.last && Array.isArray(spec.last.game.counts), 'spectator sees card counts');
  ok(p0.last.room.spectators === 1, 'players see spectator count = 1');

  // Deep guard: nothing anywhere in the spectator payload should be a full hand
  // (three arrays of card objects). counts are numbers; cards on the table are ok.
  const json = JSON.stringify(spec.last.game);
  ok(!/"hand"/.test(json), 'no "hand" key anywhere in spectator payload');

  // Drive bidding to reach the playing phase (P0 bids 3 → landlord).
  const turn0 = p0.last.game.turn;
  const order = [p0, p1, p2];
  // Whoever is first to act just bids/passes until P0 can grab it; simplest: have
  // the current bidder pass unless it's P0, who bids 3.
  for (let i = 0; i < 3; i++) {
    const g = p0.last.game;
    if (g.phase !== 'bidding') break;
    const cur = order[g.turn];
    if (cur === p0) cur.sock.emit('bid', { value: 3 });
    else cur.sock.emit('bid', { value: 0 });
    await wait(120);
  }
  ok(p0.last.game.phase === 'playing', 'reached playing phase');
  ok(spec.last.game.phase === 'playing', 'spectator sees playing phase');
  ok(spec.last.game.hand === undefined, 'spectator STILL has no hand after landlord assigned');
  ok(Array.isArray(spec.last.game.bottom) && spec.last.game.bottom.length === 3, 'spectator sees revealed bottom cards');

  // Spectator must not be able to act.
  spec.errors.length = 0;
  spec.sock.emit('play', { cardIds: ['3S'] });
  spec.sock.emit('bid', { value: 1 });
  spec.sock.emit('pass');
  await wait(150);
  ok(spec.errors.length > 0, `spectator actions rejected (${spec.errors[0] || 'no error seen'})`);

  [p0, p1, p2, spec].forEach((c) => c.sock.close());
  console.log(failures === 0 ? '\nALL SPECTATOR CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
