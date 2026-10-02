# Notable Fishing Terrains

A cozy three.js sea-survival fishing game for Telegram Mini Apps, in the spirit of Raft ×
Stardew Valley. Start on a tiny concrete platform in the open sea, hook drifting debris,
fish, farm, and expand tile by tile into your own stacked sea town.

Coins come from one place only: selling what you catch and grow. Buildings and boats pay you
in materials, reach and preserved fish instead of coins per second, and the last rungs of every
gear ladder need **pearls** and **dragon scales**, which drop only off legendary catches and the
four dragons living far offshore.

- `client/`: the game (three.js + TypeScript + Vite), Phase 1 prototype, runs standalone
- `docs/ARCHITECTURE.md`: system design, data model, API, and the phase plan (backend is Phase 2)

## Run

```bash
cd client
npm install
npm run dev        # http://localhost:5173 (also on your LAN IP for phone testing)
npm run build      # static bundle in client/dist
```

## Deploy to DigitalOcean

This prototype is a static Vite site; it does not need an app server or environment variables.

1. Push this repository to GitHub, then in DigitalOcean choose **Create** > **Apps** and connect the repository and branch.
2. Configure the app component as a **Static Site** with these values:
   - Source directory: `client`
   - Build command: `npm run build`
   - Output directory: `dist`
3. Deploy. DigitalOcean will provide an HTTPS URL; add a custom domain in the app's **Settings** if desired.
4. For Telegram, set the Mini App URL in BotFather to the deployed HTTPS URL.

Every push to the selected branch will trigger a new build and deployment. Optional custom avatars belong in `client/public/models/`; they are copied into the published site automatically.

**Controls (Play mode):**
- Tap the deck to walk there (or use WASD/arrow keys).
- Tap drifting debris to hook it. Tap open water to fish.
- Tap a garden bed to plant, water, or harvest.
- When fishing, tap on the bite (Strike!), then hold to reel and let go when the fish surges.
- Tap a Tackle Shop to buy rods, reels, lures and hooks; a Smokehouse to cure your best fish.

**Controls (Build mode):** tap a "+" tile to add platform, tap a tile to build, and tap a
building to upgrade, recolor, or rotate it. The **wooden dock** works the same way: tap a brown
"+" on the water beside it to add a dock tile, then tap a dock tile to put a boathouse, market,
smokehouse or most other buildings on it (only the stilt house stays on the platform). Drag to
pan, and pinch or scroll to zoom.

**Progression at a glance:** 40 species in seven groups, each gated by depth, distance offshore,
reef cover, rod tier and lure tier — the Journal spells out what every undiscovered one needs.
Rods (8), reels (6), lures (8) and hooks (5) are stocked by the Tackle Shop, whose level decides
which tiers it carries. Dragons need a Dragon Shrine, a Lv 7–8 rod and lure, and deep water a
long way from the base.

## Test inside Telegram
1. Create a bot with @BotFather, then run `/newapp` (or set the menu button URL).
2. Serve the dev server over HTTPS, for example `cloudflared tunnel --url http://localhost:5173`
   or `ngrok http 5173`, and use that URL as the Mini App URL.
3. Inside Telegram the game expands to full height, disables swipe-to-close, uses haptics
   and the Back button, and saves to Telegram CloudStorage so progress follows the player
   across devices.

In dev builds, `window.game` exposes the running game for debugging.
