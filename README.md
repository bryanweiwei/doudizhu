# 斗地主 · Dou Dizhu (Fight the Landlord)

Online multiplayer Dou Dizhu for 3 players on different devices/networks.
Authoritative Node.js + Socket.IO server (all rules + state server-side, no client cheating),
plain HTML/CSS/JS client (no build step). Mobile-friendly.

**Play it live:** https://doudizhu-8s9a.onrender.com
(Render free tier — the first load after a period of inactivity can take ~30s to wake up.)

## Run locally

```bash
npm install      # install express + socket.io (once)
npm test         # run the card-combination + game unit tests
npm start        # start the server on http://localhost:3000
```

Open `http://localhost:3000` in three browser tabs/devices. One player creates a room
and shares the 4-letter code; the other two join. The game auto-starts at 3 players.

The server reads its port from the `PORT` environment variable (so it works on
Render/Railway). Locally it falls back to 3000.

## Project layout

- `server.js` — Express static hosting + Socket.IO rooms, reconnect handling.
- `game/cards.js` — 54-card deck, rank order, shuffle, sort.
- `game/combos.js` — combination detection (`classify`) and comparison (`beats`).
- `game/game.js` — per-room state machine: deal → bid → play → win.
- `test/*.test.js` — unit tests (run with `npm test`).
- `public/` — the browser client.

## Rules implemented

Single, pair, triple, triple+single, triple+pair, straight (5+), consecutive pairs,
airplane (consecutive triples, optional single/pair wings), four-with-two,
bomb (four of a kind), rocket (both jokers). Bombs beat non-bombs; rocket beats all.
Landlord vs. two peasants; first to empty their hand wins (peasants win together).

## Extras

- **Hint** — on your turn, the Hint button suggests a legal play (computed on the
  server with the same rules engine, so it's always valid). If you don't act within
  1 minute, a hint is suggested automatically. `game/hint.js`, tested in `test/hint.test.js`.
- **Sound effects** — synthesized with the Web Audio API (no audio files): card plays,
  a "your turn" chime, a heavier tone for bombs/rockets, and win/lose jingles. Toggle
  with the 🔊 button (preference saved in the browser).
- **Your-turn glow** — while it's your turn to act, your hand gets a pulsing gold
  border (matching the highlight opponents get). Respects `prefers-reduced-motion`.
- **Spectators** — anyone who joins a room that already has its 3 players watches
  instead of being turned away. Spectators see the table, whose turn it is, card
  counts and the landlord, but **never any player's hand** — the server sends them
  the hand-free public state (`publicState`) and rejects any action they attempt.
  Players see a "👁 N" watcher count. Verified by `scripts/spectator-check.js`.

## Dev helper

`node scripts/bots.js <ROOMCODE>` connects two bot players to a room so you can test
the full UI in a single browser tab (bots pass during bidding and play simply).
