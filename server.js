// Authoritative Dou Dizhu server: Express serves the client, Socket.IO carries
// real-time play. All rules live in ./game and run only here, so clients cannot cheat.

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { Game, GameError } = require('./game/game');
const { findHint } = require('./game/hint');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.send('ok'));

// ---- Rooms -------------------------------------------------------------
// rooms: code -> {
//   code, players: [{ playerId, name, socketId, connected, seat }], game: Game|null
// }
const rooms = new Map();

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no easily-confused chars
function makeCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function findRoomByPlayer(playerId) {
  for (const room of rooms.values()) {
    if (room.players.some((p) => p.playerId === playerId)) return room;
  }
  return null;
}

// Send each connected member their own personalized snapshot.
function pushState(room) {
  const roomView = {
    code: room.code,
    started: !!room.game,
    players: room.players.map((p) => ({ seat: p.seat, name: p.name, connected: p.connected })),
  };
  for (const p of room.players) {
    if (!p.connected || !p.socketId) continue;
    const sock = io.sockets.sockets.get(p.socketId);
    if (!sock) continue;
    sock.emit('state', {
      room: roomView,
      you: p.seat,
      game: room.game ? room.game.stateFor(p.seat) : null,
    });
  }
}

// Broadcast a short human-readable log line to a room (for the activity feed).
function log(room, message) {
  for (const p of room.players) {
    if (p.connected && p.socketId) io.sockets.sockets.get(p.socketId)?.emit('log', message);
  }
}

function startGameIfReady(room) {
  if (room.game) return;
  if (room.players.length === 3 && room.players.every((p) => p.connected)) {
    room.game = new Game(room.players.map((p) => ({ playerId: p.playerId, name: p.name })));
    log(room, 'All three players in — dealing cards. Bidding begins!');
    pushState(room);
  }
}

const seatNames = (room) => room.players.map((p) => p.name);

io.on('connection', (socket) => {
  // The client identifies itself with a persistent playerId from localStorage.
  let myPlayerId = null;
  let myRoomCode = null;

  const fail = (msg) => socket.emit('errorMsg', msg);

  // Attempt to resume an existing seat after a reload/reconnect.
  socket.on('resume', ({ playerId, code }) => {
    myPlayerId = playerId;
    const room = (code && rooms.get(code)) || findRoomByPlayer(playerId);
    if (!room) return socket.emit('noResume');
    const p = room.players.find((x) => x.playerId === playerId);
    if (!p) return socket.emit('noResume');
    p.connected = true;
    p.socketId = socket.id;
    myRoomCode = room.code;
    socket.join(room.code);
    log(room, `${p.name} reconnected.`);
    pushState(room);
  });

  socket.on('createRoom', ({ playerId, name }) => {
    myPlayerId = playerId;
    const existing = findRoomByPlayer(playerId);
    if (existing) return fail('You are already in a room. Reload to rejoin.');
    const cleanName = (name || 'Player').toString().slice(0, 16).trim() || 'Player';
    const code = makeCode();
    const room = { code, players: [], game: null };
    room.players.push({ playerId, name: cleanName, socketId: socket.id, connected: true, seat: 0 });
    rooms.set(code, room);
    myRoomCode = code;
    socket.join(code);
    socket.emit('joined', { code, seat: 0 });
    pushState(room);
  });

  socket.on('joinRoom', ({ playerId, name, code }) => {
    myPlayerId = playerId;
    code = (code || '').toString().toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) return fail('No room with that code.');

    // Reconnect path: this player already has a seat here.
    const mine = room.players.find((p) => p.playerId === playerId);
    if (mine) {
      mine.connected = true;
      mine.socketId = socket.id;
      myRoomCode = code;
      socket.join(code);
      socket.emit('joined', { code, seat: mine.seat });
      pushState(room);
      return;
    }

    if (room.players.length >= 3) return fail('That room is full.');
    if (room.game) return fail('That game has already started.');
    const cleanName = (name || 'Player').toString().slice(0, 16).trim() || 'Player';
    const seat = room.players.length;
    room.players.push({ playerId, name: cleanName, socketId: socket.id, connected: true, seat });
    myRoomCode = code;
    socket.join(code);
    socket.emit('joined', { code, seat });
    log(room, `${cleanName} joined the room.`);
    pushState(room);
    startGameIfReady(room);
  });

  // ---- In-game actions ----
  const withGame = (handler) => () => {
    const room = rooms.get(myRoomCode);
    if (!room || !room.game) return fail('No active game.');
    const me = room.players.find((p) => p.playerId === myPlayerId);
    if (!me) return fail('You are not seated in this game.');
    try {
      handler(room, me);
    } catch (e) {
      if (e instanceof GameError) return fail(e.message);
      throw e;
    }
  };

  socket.on('bid', ({ value }) => withGame((room, me) => {
    const r = room.game.bid(me.seat, Number(value));
    if (r.event === 'redeal') log(room, 'Everyone passed — redealing.');
    if (r.event === 'landlord') log(room, `${seatNames(room)[r.landlordSeat]} is the Landlord!`);
    pushState(room);
  })());

  socket.on('play', ({ cardIds }) => withGame((room, me) => {
    const r = room.game.play(me.seat, cardIds);
    if (r.event === 'win') {
      const who = r.winner === 'landlord' ? 'Landlord' : 'Peasants';
      log(room, `${who} win! 🎉`);
    } else {
      log(room, `${me.name} played ${r.cards.length} card(s).`);
    }
    pushState(room);
  })());

  socket.on('pass', () => withGame((room, me) => {
    room.game.pass(me.seat);
    log(room, `${me.name} passed.`);
    pushState(room);
  })());

  // Suggest a legal play for the requesting seat (sent only to that player).
  socket.on('hint', () => withGame((room, me) => {
    const g = room.game;
    if (g.phase !== 'playing' || g.turn !== me.seat) return;
    const leading = !g.lastPlay || g.lastPlay.seat === me.seat;
    const cards = findHint(g.hands[me.seat], leading ? null : g.lastPlay.combo);
    socket.emit('hint', { cardIds: cards ? cards.map((c) => c.id) : [] });
  })());

  socket.on('newGame', () => withGame((room) => {
    if (room.game.phase !== 'finished') return fail('Finish the current game first.');
    if (!room.players.every((p) => p.connected)) return fail('Waiting for all players to be connected.');
    room.game = new Game(room.players.map((p) => ({ playerId: p.playerId, name: p.name })));
    log(room, 'New game — dealing again.');
    pushState(room);
  })());

  socket.on('disconnect', () => {
    const room = rooms.get(myRoomCode);
    if (!room) return;
    const p = room.players.find((x) => x.playerId === myPlayerId);
    if (!p) return;
    p.connected = false;
    p.socketId = null;
    log(room, `${p.name} disconnected — waiting for them to return.`);

    // If the game never started, free the seat and drop empty rooms.
    if (!room.game) {
      room.players = room.players.filter((x) => x.playerId !== myPlayerId);
      room.players.forEach((x, i) => (x.seat = i));
    }
    if (room.players.length === 0 || room.players.every((x) => !x.connected)) {
      // Clean up fully-empty rooms after a grace period so reconnect still works.
      setTimeout(() => {
        const r = rooms.get(room.code);
        if (r && r.players.every((x) => !x.connected)) rooms.delete(room.code);
      }, 5 * 60 * 1000);
    }
    pushState(room);
  });
});

// Read the port from the environment (Render/Railway set this). Fall back to 3000 locally.
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Dou Dizhu server listening on http://localhost:${PORT}`);
});
