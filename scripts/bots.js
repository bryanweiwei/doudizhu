// Dev helper: connect N bot players to an existing room so you can test the real
// UI in a single browser tab. Bots PASS during bidding (so the human takes the
// landlord) and, during play, pass when allowed or play their lowest single.
// Usage: node scripts/bots.js <ROOMCODE> [name1] [name2]
const { io } = require('socket.io-client');
const URL = process.env.URL || 'http://localhost:3000';
const code = (process.argv[2] || '').toUpperCase();
const names = process.argv.slice(3);
if (!code) { console.error('Usage: node scripts/bots.js <ROOMCODE> [name1] [name2]'); process.exit(1); }
const botNames = names.length ? names : ['Bot-Bob', 'Bot-Cara'];

botNames.forEach((name, i) => {
  const playerId = `bot-${code}-${i}-${process.pid}`;
  const sock = io(URL, { forceNew: true });
  let seat = null;
  sock.on('connect', () => sock.emit('joinRoom', { playerId, name, code }));
  sock.on('errorMsg', (m) => console.log(`[${name}] ${m}`));
  sock.on('state', ({ you, game: g }) => {
    if (you != null) seat = you;
    if (!g || g.turn !== seat) return;
    if (g.phase === 'bidding') {
      sock.emit('bid', { value: 0 }); // always pass; let the human bid
    } else if (g.phase === 'playing') {
      const lead = !g.lastPlay || g.lastPlay.seat === seat;
      setTimeout(() => {
        const hand = g.hand;
        if (lead) {
          sock.emit('play', { cardIds: [hand[hand.length - 1].id] });
        } else {
          // try a higher single, else pass
          const lp = g.lastPlay;
          const beat = lp.cards.length === 1
            ? [...hand].reverse().find((c) => c.rank > lp.cards[0].rank) : null;
          if (beat) sock.emit('play', { cardIds: [beat.id] });
          else sock.emit('pass');
        }
      }, 400); // small delay so moves are visible in the UI
    }
  });
  console.log(`[${name}] joining ${code} as ${playerId}`);
});
