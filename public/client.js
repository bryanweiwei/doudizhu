// Dou Dizhu client. The server is authoritative — this file only renders the
// state snapshots it receives and sends the player's intended actions.

// ---- Persistent identity (survives reloads, enables reconnect) ----
function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'p-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}
let playerId = localStorage.getItem('ddz_playerId');
if (!playerId) { playerId = uuid(); localStorage.setItem('ddz_playerId', playerId); }
let roomCode = localStorage.getItem('ddz_room') || null;

const socket = io();
const $ = (id) => document.getElementById(id);

// ---- Sound effects (synthesized — no audio files needed) ----
// Browsers block audio until a user gesture, so the context is created lazily
// and resumed on the first click anywhere.
const sfx = (() => {
  let ctx = null;
  let muted = localStorage.getItem('ddz_muted') === '1';
  const ensure = () => {
    if (!ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) ctx = new AC(); }
    if (ctx && ctx.state === 'suspended') ctx.resume();
    return ctx;
  };
  // Play a short tone. freq in Hz, dur in seconds, type waveform.
  const tone = (freq, dur, type = 'sine', gain = 0.18, delay = 0) => {
    const c = ensure();
    if (!c || muted) return;
    const t0 = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type; osc.frequency.value = freq;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(c.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  };
  return {
    unlock: () => ensure(),
    isMuted: () => muted,
    toggle: () => { muted = !muted; localStorage.setItem('ddz_muted', muted ? '1' : '0'); return muted; },
    play: () => { tone(420, 0.08, 'triangle'); tone(620, 0.09, 'triangle', 0.14, 0.05); }, // card thwack
    pass: () => tone(300, 0.12, 'sine', 0.12),
    turn: () => { tone(660, 0.12, 'sine'); tone(880, 0.14, 'sine', 0.16, 0.1); },           // your-turn chime
    bomb: () => { tone(140, 0.3, 'sawtooth', 0.25); tone(90, 0.4, 'sawtooth', 0.2, 0.05); }, // bomb/rocket
    win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, 'triangle', 0.2, i * 0.12)),
    lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.28, 'sine', 0.18, i * 0.14)),
  };
})();
window.addEventListener('pointerdown', () => sfx.unlock(), { once: false });

// ---- DOM refs ----
const lobby = $('lobby'), game = $('game'), overlay = $('overlay');
const selected = new Set(); // selected card ids in my hand
let lastState = null;

// Transition tracking for sounds + the auto-hint timer.
let prevPlayKey = null;       // identifies the current play on the table
let prevMyTurnPlaying = false;
let prevPhase = null;
let autoHintTimer = null;
const AUTO_HINT_MS = 60 * 1000; // suggest a play after 1 minute of inactivity

// ============ Lobby actions ============
$('createBtn').onclick = () => {
  const name = $('nameInput').value;
  socket.emit('createRoom', { playerId, name });
};
$('joinBtn').onclick = () => {
  const name = $('nameInput').value;
  const code = $('codeInput').value.toUpperCase().trim();
  if (code.length !== 4) return showLobbyError('Enter a 4-letter room code.');
  socket.emit('joinRoom', { playerId, name, code });
};
$('codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('joinBtn').click(); });

function showLobbyError(msg) { $('lobbyError').textContent = msg; }

// ============ Socket lifecycle ============
socket.on('connect', () => {
  if (roomCode) socket.emit('resume', { playerId, code: roomCode });
});
socket.on('joined', ({ code }) => {
  roomCode = code;
  localStorage.setItem('ddz_room', code);
});
socket.on('noResume', () => {
  // Stored room is gone — clear it and show the lobby.
  localStorage.removeItem('ddz_room');
  roomCode = null;
  showScreen('lobby');
});
socket.on('errorMsg', (msg) => {
  if (!lobby.classList.contains('hidden')) showLobbyError(msg);
  else toast(msg);
});
socket.on('log', (msg) => addLog(msg));
socket.on('state', (state) => { lastState = state; render(state); });

// ============ In-game actions ============
$('playBtn').onclick = () => {
  if (selected.size === 0) return toast('Select some cards first.');
  socket.emit('play', { cardIds: [...selected] });
};
$('passBtn').onclick = () => socket.emit('pass');
$('hintBtn').onclick = () => socket.emit('hint');
$('muteBtn').onclick = () => { const m = sfx.toggle(); $('muteBtn').textContent = m ? '🔇' : '🔊'; };

// Server replies with a suggested legal play (only to me). Select those cards.
socket.on('hint', ({ cardIds }) => {
  if (!cardIds || cardIds.length === 0) { toast('No play beats that — you can pass.'); return; }
  selected.clear();
  cardIds.forEach((id) => selected.add(id));
  if (lastState) render(lastState);
});
$('bidControls').querySelectorAll('button').forEach((b) => {
  b.onclick = () => socket.emit('bid', { value: Number(b.dataset.bid) });
});
$('newGameBtn').onclick = () => { socket.emit('newGame'); overlay.classList.add('hidden'); };
$('copyBtn').onclick = () => {
  navigator.clipboard?.writeText(roomCode || '').then(() => toast('Room code copied!'));
};

// ============ Rendering ============
const SUIT = { S: '♠', H: '♥', C: '♣', D: '♦' };

function cardEl(card, { small = false, selectable = false } = {}) {
  const el = document.createElement('div');
  el.className = 'card' + (small ? ' small' : '');
  const isJoker = card.suit === 'JOKER';
  if (isJoker) {
    el.classList.add('joker');
    if (card.label === 'JR') el.classList.add('red'); // big joker red, small joker black
    el.innerHTML = `<span class="rank">JOKER</span><span class="suit">${card.label === 'JR' ? '★' : '☆'}</span>`;
  } else {
    if (card.suit === 'H' || card.suit === 'D') el.classList.add('red');
    el.innerHTML = `<span class="rank">${card.label}</span><span class="suit">${SUIT[card.suit]}</span>`;
  }
  if (selectable) {
    if (selected.has(card.id)) el.classList.add('selected');
    el.onclick = () => {
      if (selected.has(card.id)) selected.delete(card.id); else selected.add(card.id);
      el.classList.toggle('selected');
    };
  }
  return el;
}

function showScreen(name) {
  lobby.classList.toggle('hidden', name !== 'lobby');
  game.classList.toggle('hidden', name !== 'game');
}

function render(state) {
  const { room, you, game: g } = state;
  showScreen('game');
  $('roomCode').textContent = room.code;

  const names = {};
  room.players.forEach((p) => (names[p.seat] = p));

  // ----- Spectator view (no seat): watch only, all hands hidden -----
  if (you == null) return renderSpectator(room, g, names);

  // ----- No game yet: lobby/waiting view -----
  if (!g) {
    $('phaseLabel').textContent = withWatchers(`Waiting for players (${room.players.length}/3)`, room);
    $('turnLabel').textContent = 'Share the room code so two friends can join.';
    $('lastPlay').innerHTML = '<span class="muted">Game starts when 3 players are in.</span>';
    renderOpponents(room, you, names, null);
    $('myHand').classList.remove('myturn');
    $('myHand').innerHTML = '';
    $('myName').textContent = (names[you] && names[you].name) || 'You';
    $('bidControls').classList.add('hidden');
    $('playControls').classList.add('hidden');
    $('myLandlord').classList.add('hidden');
    $('bottomCards').innerHTML = '';
    overlay.classList.add('hidden');
    clearTimeout(autoHintTimer);
    prevMyTurnPlaying = false; prevPhase = null; prevPlayKey = null;
    return;
  }

  // ----- Active game -----
  const phaseText = { bidding: 'Bidding', playing: 'Playing', finished: 'Game over' }[g.phase];
  $('phaseLabel').textContent = withWatchers(phaseText, room);

  renderOpponents(room, you, names, g);

  // My hand
  $('myName').textContent = (names[you] && names[you].name) || 'You';
  $('myLandlord').classList.toggle('hidden', g.landlordSeat !== you);
  // Drop selections for cards I no longer hold.
  const handIds = new Set(g.hand.map((c) => c.id));
  for (const id of [...selected]) if (!handIds.has(id)) selected.delete(id);
  const handDiv = $('myHand');
  handDiv.innerHTML = '';
  g.hand.forEach((c) => handDiv.appendChild(cardEl(c, { selectable: g.phase === 'playing' && g.turn === you })));

  // Bottom (landlord) cards, revealed after bidding
  const bottomDiv = $('bottomCards');
  bottomDiv.innerHTML = '';
  if (g.bottom) g.bottom.forEach((c) => bottomDiv.appendChild(cardEl(c, { small: true })));

  // Last play on the table
  const lp = $('lastPlay');
  lp.innerHTML = '';
  if (g.lastPlay && g.lastPlay.cards) {
    g.lastPlay.cards.forEach((c) => lp.appendChild(cardEl(c)));
  } else {
    lp.innerHTML = g.phase === 'playing'
      ? '<span class="muted">New trick — lead any combination.</span>'
      : '<span class="muted">Bidding…</span>';
  }

  // Turn label + controls
  const myTurn = g.turn === you;
  // Pulse my hand while it's my turn to act (bidding or playing, not finished).
  $('myHand').classList.toggle('myturn', myTurn && g.phase !== 'finished');
  const turnName = names[g.turn] ? names[g.turn].name : '';
  if (g.phase === 'bidding') {
    $('turnLabel').textContent = myTurn ? 'Your turn to bid' : `Waiting for ${turnName} to bid…`;
    setBidControls(myTurn, g.highestBid);
    $('playControls').classList.add('hidden');
  } else if (g.phase === 'playing') {
    $('turnLabel').textContent = myTurn ? 'Your turn' : `${turnName}'s turn`;
    setPlayControls(myTurn, g, you);
    $('bidControls').classList.add('hidden');
  } else {
    $('turnLabel').textContent = '';
    $('bidControls').classList.add('hidden');
    $('playControls').classList.add('hidden');
  }

  // Win overlay
  if (g.phase === 'finished') {
    const iWon = g.winners.includes(you);
    $('overlayTitle').textContent = iWon ? 'You win! 🎉' : 'You lose';
    const side = g.winner === 'landlord' ? 'Landlord' : 'Peasants';
    $('overlaySub').textContent = `${side} won this round.`;
    overlay.classList.remove('hidden');
  } else {
    overlay.classList.add('hidden');
  }

  handleTransitions(g, you);
}

// Fire sounds on meaningful changes and (re)arm the auto-hint timer.
function handleTransitions(g, you) {
  // A play landed on the table?
  const lp = g.lastPlay;
  const playKey = lp ? `${lp.seat}:${lp.cards.length}:${lp.cards[0].id}` : null;
  if (playKey && playKey !== prevPlayKey) {
    (lp.type === 'bomb' || lp.type === 'rocket') ? sfx.bomb() : sfx.play();
  }
  prevPlayKey = playKey;

  // Did it just become my turn to play?
  const myTurnPlaying = g.phase === 'playing' && g.turn === you;
  if (myTurnPlaying && !prevMyTurnPlaying) sfx.turn();

  // (Re)arm the 1-minute auto-hint only on entering my turn, so re-renders of
  // the same turn don't keep resetting it.
  if (myTurnPlaying && !prevMyTurnPlaying) {
    clearTimeout(autoHintTimer);
    autoHintTimer = setTimeout(() => socket.emit('hint'), AUTO_HINT_MS);
  } else if (!myTurnPlaying) {
    clearTimeout(autoHintTimer);
  }
  prevMyTurnPlaying = myTurnPlaying;

  // Win / lose jingle.
  if (g.phase === 'finished' && prevPhase !== 'finished') {
    g.winners.includes(you) ? sfx.win() : sfx.lose();
  }
  prevPhase = g.phase;
}

// Append a "👁 N watching" suffix when the room has spectators.
function withWatchers(text, room) {
  const n = room.spectators || 0;
  return n > 0 ? `${text} · 👁 ${n}` : text;
}

// Spectator view: the shared table plus all three seats as card-backs. No hands,
// no controls — watchers only see what everyone can see.
function renderSpectator(room, g, names) {
  const phaseText = g
    ? { bidding: 'Bidding', playing: 'Playing', finished: 'Game over' }[g.phase]
    : `Waiting for players (${room.players.length}/3)`;
  $('phaseLabel').textContent = '👁 ' + phaseText;

  renderSpectatorSeats(names, g);

  // Bottom (landlord) cards, revealed after bidding.
  const bottomDiv = $('bottomCards');
  bottomDiv.innerHTML = '';
  if (g && g.bottom) g.bottom.forEach((c) => bottomDiv.appendChild(cardEl(c, { small: true })));

  // Last play on the table.
  const lp = $('lastPlay');
  lp.innerHTML = '';
  if (g && g.lastPlay && g.lastPlay.cards) {
    g.lastPlay.cards.forEach((c) => lp.appendChild(cardEl(c)));
  } else {
    lp.innerHTML = `<span class="muted">${g && g.phase === 'playing' ? 'New trick.' : 'Waiting…'}</span>`;
  }

  // Whose turn (no "your turn" — a spectator has no seat).
  const turnName = g && names[g.turn] ? names[g.turn].name : '';
  $('turnLabel').textContent = !g ? 'Share the room code so the players can join.'
    : g.phase === 'bidding' ? `${turnName} is bidding…`
    : g.phase === 'playing' ? `${turnName}'s turn`
    : '';

  // My area → a spectating note, no hand, no controls.
  $('myName').textContent = '👁 Spectating';
  $('myLandlord').classList.add('hidden');
  const hand = $('myHand');
  hand.classList.remove('myturn');
  hand.innerHTML = '<span class="muted spectateNote">You’re watching — players’ hands are hidden.</span>';
  $('bidControls').classList.add('hidden');
  $('playControls').classList.add('hidden');

  // Result overlay (read-only — spectators cannot start a new game).
  if (g && g.phase === 'finished') {
    const side = g.winner === 'landlord' ? 'Landlord' : 'Peasants';
    $('overlayTitle').textContent = `${side} win`;
    $('overlaySub').textContent = 'Waiting for the players to start a new game…';
    $('newGameBtn').classList.add('hidden');
    overlay.classList.remove('hidden');
  } else {
    $('newGameBtn').classList.remove('hidden');
    overlay.classList.add('hidden');
  }

  // Spectators get no sounds or auto-hint; keep the timers/trackers idle.
  clearTimeout(autoHintTimer);
  prevMyTurnPlaying = false;
  prevPlayKey = g && g.lastPlay ? `${g.lastPlay.seat}:${g.lastPlay.cards.length}:${g.lastPlay.cards[0].id}` : null;
  prevPhase = g ? g.phase : null;
}

// Rebuild the opponents row with all three seats (used only for spectators).
function renderSpectatorSeats(names, g) {
  const row = document.querySelector('.opponents');
  row.innerHTML = '';
  for (let seat = 0; seat < 3; seat++) {
    const p = names[seat];
    const box = document.createElement('div');
    box.className = 'opp';
    if (p && !p.connected) box.classList.add('disconnected');
    if (g && g.turn === seat && g.phase !== 'finished') box.classList.add('active');

    const nameEl = document.createElement('div');
    nameEl.className = 'oppName';
    nameEl.textContent = p ? p.name : 'Empty seat';
    box.appendChild(nameEl);

    if (g && g.landlordSeat === seat) {
      const badge = document.createElement('div');
      badge.className = 'badge';
      badge.textContent = '👑 Landlord';
      box.appendChild(badge);
    }

    const cb = document.createElement('div');
    cb.className = 'cardback';
    cb.textContent = `${g ? g.counts[seat] : 0} cards`;
    box.appendChild(cb);

    row.appendChild(box);
  }
}

function renderOpponents(room, you, names, g) {
  // right = next to act after me, left = the other
  const right = (you + 1) % 3, left = (you + 2) % 3;
  fillOpp($('oppRight'), right, names, g);
  fillOpp($('oppLeft'), left, names, g);
}

function fillOpp(box, seat, names, g) {
  const p = names[seat];
  box.querySelector('.oppName').textContent = p ? p.name : 'Empty seat';
  box.classList.toggle('disconnected', p ? !p.connected : true);
  const isLandlord = g && g.landlordSeat === seat;
  box.querySelector('.landlordBadge').classList.toggle('hidden', !isLandlord);
  box.classList.toggle('active', !!g && g.turn === seat && g.phase !== 'finished');
  box.querySelector('.count').textContent = g ? g.counts[seat] : 0;
}

function setBidControls(enabled, highestBid) {
  const ctrl = $('bidControls');
  ctrl.classList.toggle('hidden', !enabled);
  ctrl.querySelectorAll('button').forEach((b) => {
    const v = Number(b.dataset.bid);
    b.disabled = !enabled || (v !== 0 && v <= highestBid); // can't bid at/below current high
  });
}

function setPlayControls(enabled, g, you) {
  const ctrl = $('playControls');
  ctrl.classList.toggle('hidden', !enabled);
  // Can't pass when leading a fresh trick (no last play, or I made it).
  const leading = !g.lastPlay || g.lastPlay.seat === you;
  $('passBtn').disabled = !enabled || leading;
  $('playBtn').disabled = !enabled;
}

// ============ Small UI helpers ============
function addLog(msg) {
  const li = document.createElement('li');
  li.textContent = msg;
  const list = $('logList');
  list.appendChild(li);
  while (list.children.length > 30) list.removeChild(list.firstChild);
  list.scrollTop = list.scrollHeight;
}

$('muteBtn').textContent = sfx.isMuted() ? '🔇' : '🔊'; // reflect saved preference

let toastTimer = null;
function toast(msg) {
  $('turnLabel').textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { if (lastState) render(lastState); }, 1800);
}
