# Notable Fishing Terrains

A cozy three.js sea-survival fishing game for Telegram Mini Apps, in the spirit of Raft ×
Stardew Valley. Start on a tiny concrete platform in the open sea, hook drifting debris,
fish, farm, and expand tile by tile into your own stacked sea town.

- `client/`: the game (three.js + TypeScript + Vite), Phase 1 prototype, runs standalone
- `docs/ARCHITECTURE.md`: system design, data model, API, and the phase plan (backend is Phase 2)

## Run

```bash
cd client
npm install
npm run dev        # http://localhost:5173 (also on your LAN IP for phone testing)
npm run build      # static bundle in client/dist
```

**Controls (Play mode):**
- Tap the deck to walk there (or use WASD/arrow keys).
- Tap drifting debris to hook it. Tap open water to fish.
- Tap a garden bed to plant, water, or harvest.
- When fishing, tap on the bite (Strike!), then hold to reel and let go when the fish surges.

**Controls (Build mode):** tap a "+" tile to add platform, tap a tile to build, and tap a
building to upgrade, recolor, or rotate it. Drag to pan, and pinch or scroll to zoom.

## Test inside Telegram
1. Create a bot with @BotFather, then run `/newapp` (or set the menu button URL).
2. Serve the dev server over HTTPS, for example `cloudflared tunnel --url http://localhost:5173`
   or `ngrok http 5173`, and use that URL as the Mini App URL.
3. Inside Telegram the game expands to full height, disables swipe-to-close, uses haptics
   and the Back button, and saves to Telegram CloudStorage so progress follows the player
   across devices.

In dev builds, `window.game` exposes the running game for debugging.
