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

// ---- DOM refs ----
const lobby = $('lobby'), game = $('game'), overlay = $('overlay');
const selected = new Set(); // selected card ids in my hand
let lastState = null;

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

  // ----- No game yet: lobby/waiting view -----
  if (!g) {
    $('phaseLabel').textContent = `Waiting for players (${room.players.length}/3)`;
    $('turnLabel').textContent = 'Share the room code so two friends can join.';
    $('lastPlay').innerHTML = '<span class="muted">Game starts when 3 players are in.</span>';
    renderOpponents(room, you, names, null);
    $('myHand').innerHTML = '';
    $('myName').textContent = (names[you] && names[you].name) || 'You';
    $('bidControls').classList.add('hidden');
    $('playControls').classList.add('hidden');
    $('myLandlord').classList.add('hidden');
    $('bottomCards').innerHTML = '';
    overlay.classList.add('hidden');
    return;
  }

  // ----- Active game -----
  const phaseText = { bidding: 'Bidding', playing: 'Playing', finished: 'Game over' }[g.phase];
  $('phaseLabel').textContent = phaseText;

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

let toastTimer = null;
function toast(msg) {
  $('turnLabel').textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { if (lastState) render(lastState); }, 1800);
}
