# Color Clash

A private, phone-first multiplayer card game (UNO-style with custom house rules) built to run **100% on Cloudflare's free plan**. No accounts, no database setup, no credit card, and no custom domain required.

---

## Features
- **2 to 7 players** per room (humans, bots, or any mix).
- **Solo mode** against 1–6 Easy or Smart bots.
- **Private rooms** with hard-to-guess 6-character codes and a one-tap **Copy invite link** button.
- **Exact house rules:**
  - Opening card is always a number card (`0`–`9`).
  - **Draw stacks:** `+2` stacks only on `+2` (any color during a chain); `+4` stacks only on `+4`. They never mix.
  - **Penalty + bonus card:** Taking a stack draws the full accumulated penalty plus **1 extra bonus card**. If that bonus card is legal, you may play it (and *only* it) or keep it.
  - **Draw by choice:** You may draw 1 card on your turn even if you have a playable card, then play either the new card or an older legal card, or end your turn.
  - **Reverse & Skip with 2 active players:** Reverse flips direction and acts like Skip (you go again).
  - **Single loser:** Players who empty their hand finish in order (1st, 2nd, 3rd…) and watch; play continues until only one player remains with cards (the loser).
  - **UNO! & Catch!:** Call UNO just before (2 cards on your turn) or just after dropping to 1 card. Others can press Catch (+2 penalty) until the next player acts.
- **30-second turn timer**, **15-second disconnect bot takeover**, automatic seat restoration on refresh, room scoreboard, emoji reactions, and synthesized sound effects with a mute button.
- **Color-blind friendly:** Every card and status badge displays both a color name and a unique shape symbol (`●` Red, `★` Yellow, `◆` Green, `▲` Blue).
- **Server-authoritative:** Built on Cloudflare Workers + SQLite-backed Durable Objects + WebSocket Hibernation API + Alarms. Hands and draw-pile order are never sent to other browsers.

---

## Beginner Deployment Guide (Cloudflare Free Plan)

### 1. Create a free Cloudflare account
1. Go to https://dash.cloudflare.com/sign-up and create an account (no credit card is required for Workers free plan).
2. Confirm your email address.

### 2. Install Node.js
Download and install the **LTS** version of Node.js from https://nodejs.org (v20 or newer recommended).

### 3. Install project dependencies
Open a terminal inside this folder and run:

```bash
npm install
```

### 4. Log in to Cloudflare from the terminal
```bash
npx wrangler login
```
Your browser will open and ask you to authorize Wrangler. Click **Allow**.

### 5. Deploy the game
```bash
npm run deploy
```
This builds the React client into `dist/client` and deploys the Worker + Durable Object + static assets to Cloudflare.

### 6. Find your game link
At the end of `npm run deploy`, Wrangler prints a URL like:
```
https://color-clash.<your-subdomain>.workers.dev
```
Open that link on your phone or laptop! Share a room link created inside the game with friends.

### 7. Update the game later
After making any edits, simply run:
```bash
npm run deploy
```

### 8. Check your free-plan usage
1. Log in at https://dash.cloudflare.com.
2. Go to **Workers & Pages** → select **color-clash**.
3. Open **Metrics** to see requests, CPU time, and Durable Object usage.
   - Free plan includes: 100,000 requests/day, 13,000 GB-s/day Durable Object duration, 5M SQLite rows read/day, 100k rows written/day, 5 GB storage.

---

## Local Development & Testing

```bash
# Run unit tests + 2,000 bot-only game simulations
npm test

# Type-check client & server and build the frontend
npm run build

# Run locally with Wrangler (serves both API, Durable Objects & UI)
npm run dev:worker
```

---

## Project Structure

```
src/
├── shared/
│   ├── engine.ts         # Pure game-rules engine (no network code)
│   ├── bots.ts           # Easy & Smart bot AI
│   ├── protocol.ts       # WebSocket message & state view types
│   └── __tests__/        # Vitest unit tests & 2,000-game bot simulation
├── server/
│   ├── index.ts          # Worker entry point (REST API + WS upgrade + assets)
│   └── room.ts           # GameRoom Durable Object (SQLite, Hibernation, Alarms)
└── client/
    ├── App.tsx           # Routing, reconnect, and top-level state
    ├── api.ts            # REST & WebSocket hook with token persistence
    ├── audio.ts          # Web Audio API sound effects + mute toggle
    ├── index.css         # Theme tokens, card art, responsive phone-first layout
    └── components/       # Card, ColorPicker, HomeView, LobbyView, GameView, ResultsModal
```

---

## Assumptions
Where the spec left minor edge cases open, we chose the simplest sensible behavior:
1. **Two-player finish with a draw card:** When only 2 active players remain and one empties their hand on a `+2` or `+4`, only 1 player still holds cards, so the game ends immediately with that player as the loser (the card is still recorded on the discard pile). With 3+ active players, finishing on an action card applies its full effect to the next active player.
2. **Solo mode room creation:** Solo games create a real server room via the same Durable Object path and automatically seat the player + chosen bots, starting immediately upon WebSocket connect.
3. **Host permissions on rematch:** Only the host can trigger a rematch or change room settings. Late spectators automatically fill open seats (up to 7) on the next game.
4. **Duplicate usernames:** Duplicate names are matched case-insensitively and get a numeric suffix (`Alex`, `Alex 2`, `Alex 3`).
5. **Auto-end delay:** When a voluntary draw or `+4` penalty leaves no legal play, the server holds the turn for ~1.6 s via a Durable Object alarm so the player can see what they drew before the turn ends automatically.
6. **Wild color choice:** Clients normally send the chosen color in the same `play_card` message after picking from the modal. The engine also supports a two-step `awaitingColorChoice` state so timeout handling cleanly picks the color the player holds most.
7. **24-hour room cleanup:** Every player action updates `cleanupAt = now + 24h`; when that alarm fires without further activity, the room deletes all SQLite storage and closes any open sockets.
8. **3-player finish on Reverse:** When 3 active players remain and one empties their hand on a `Reverse`, direction flips and only 2 active players remain, so the Reverse acts like a `Skip` against the immediate next active player in the new direction.
9. **`+2` vs `+4` draw-stack penalties:** On `+2` (or a `+2` chain), the player draws the accumulated penalty cards and their **turn is skipped immediately**. On `+4` (or a `+4` chain), the player draws the accumulated penalty cards and **keeps their turn** — they may play any legal card in their hand or press `END TURN` (or auto-end if nothing is legal).
