# Notable Fishing Terrains

A cozy three.js sea-survival fishing game for Telegram Mini Apps, in the spirit of Raft ×
Stardew Valley. Start on a tiny concrete platform in the open sea, hook drifting debris,
fish, farm, and expand tile by tile into your own stacked sea town.

Coins come from one place only: selling what you catch and grow. Buildings and boats pay you
in materials, reach and preserved fish instead of coins per second, and the last rungs of every
gear ladder need **pearls** and **dragon scales**, which drop only off legendary catches and the
four dragons living far offshore.

- `client/`: the game (three.js + TypeScript + Vite), Phase 1 prototype, runs standalone
- `server/`: the optional **GRAM shop** backend (Node, `@tamamo/sdk`, Postgres): hats and items sold with Tamamo Payments, in GRAM or (cheaper) $TONFISH
- `docs/ARCHITECTURE.md`: system design, data model, API, and the phase plan (backend is Phase 2)
- `docs/GRAM_SHOP.md`: how the GRAM shop works, written as a reference for adding Tamamo Payments to any web game
- `docs/BADGES.md`: the Tamamogram badge for each catchable species, and how to switch them on

## Learn Tamamo Payments from a real game

This repository is open source so game developers can see a complete, working
[Tamamo Payments](https://tamamogram.com/docs/payments) integration in a game that is live with real players.
It shows how to:

- sell items for GRAM from the player's own TON wallet, confirmed by a signed webhook (`server/`)
- deliver each purchase once and record it in Postgres
- restore purchases from Tamamogram with a wallet proof, and treat NFTs from the game's collection as owned items
- take payments in the game's own token and pay out daily rewards from a pool

Start with [`docs/GRAM_SHOP.md`](docs/GRAM_SHOP.md), which is written as a guide for adding Tamamo
Payments to any web game, then [`server/README.md`](server/README.md) for setup in test mode.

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

The GRAM shop is off in this setup: it needs the small `server/` component on the same app (see
[GRAM shop](#gram-shop-web-version) below). Every push to the selected branch will trigger a new build and deployment. Optional custom avatars belong in `client/public/models/`; they are copied into the published site automatically.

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

**Controls (Sail mode):** build a Boathouse and your own ship appears moored beside it — tap it to
upgrade and dress it up, or tap **Sail** to head out. Ships grow through five hulls (6.5 m Sloop →
Fishing Cutter → Schooner → Expedition Trawler → 15 m Leviathan Galleon), take engine, sonar and
cargo-hold upgrades, and can be customised with hull paint, trim, sail designs, flags and
figureheads — the best of which are only unlocked by catching ocean legends and dragons. Tap the
water to steer there (it sails around islands on its own) or hold WASD; tap the deck to walk around
the ship. **Drop anchor** and tap the water to walk to the rail and cast. Run up on an island's beach
and **Go ashore** to walk it and pick up whatever sparkles: driftwood, rope and wreckage go straight
into your stores, while shells, sea glass, coral, amber, buried treasure and golden idols wait in your
Bag to be sold. Far out, ocean legends surface as sightings (marked on screen and on the minimap) —
fish close to one for a real shot at it. **Autopilot home** always brings you back to the boathouse,
and the home marker and minimap point the way if you get lost.

**Progression at a glance:** 40 species in seven groups, each gated by depth, distance offshore,
reef cover, rod tier and lure tier — the Journal spells out what every undiscovered one needs.
Rods (8), reels (6), lures (8) and hooks (5) are stocked by the Tackle Shop, whose level decides
which tiers it carries. Dragons need a Dragon Shrine, a Lv 7–8 rod and lure, and deep water a
long way from the base. Eight **ocean legends** (Sunfire Koi, Siren Ray, Ghost Marlin, Narwhal,
White Whale, Kraken, Island Turtle and the World Serpent) live only out on the open ocean, each
further from home than the last.

## GRAM shop

The web version sells hats and the **Tidecaller Rod** finish (looks only) for **GRAM** (TON's coin) or $TONFISH
through [Tamamo Payments](https://tamamogram.com/docs/payments). The **Starter Kit** (50 $TONFISH, one per player) and
supply packs of materials and seeds are bought with $TONFISH players earn or add from their wallet. Nothing sold changes fishing odds; coins, pearls and
dragon scales are never for sale.

The player pays from their own TON wallet; Tamamo verifies the transfer on chain and tells the
`server/` with a signed webhook; the game then delivers what the server lists, once per payment.
Purchases are recorded in Postgres (`DATABASE_URL`), against the player's Telegram account when they
buy inside the Mini App. The shop is built in only when `VITE_GRAM_SHOP_API` is set
(`client/.env.example`). Inside Telegram it is off unless you set `VITE_GRAM_SHOP_IN_TELEGRAM=true`
and, on the server, `TELEGRAM_PURCHASES=true` with `TELEGRAM_BOT_TOKEN`; Telegram's terms ask for
Stars for digital goods in Mini Apps, so that is a deliberate choice (see `docs/GRAM_SHOP.md`).

```bash
# terminal 1: the shop server, with a local Postgres
cd server && docker compose up -d && cp .env.example .env   # then set DATABASE_URL and the TAMAMO_ keys in .env
npm install && npm run setup-products && npm run dev

# terminal 2: the game
cd client && cp .env.example .env.local && npm run dev     # Shop → GRAM
```

Setup, test-mode purchases and deployment: [`server/README.md`](server/README.md). How it is built and
how to reuse it in another game: [`docs/GRAM_SHOP.md`](docs/GRAM_SHOP.md).

## Test inside Telegram
1. Create a bot with @BotFather, then run `/newapp` (or set the menu button URL).
2. Serve the dev server over HTTPS, for example `cloudflared tunnel --url http://localhost:5173`
   or `ngrok http 5173`, and use that URL as the Mini App URL.
3. Inside Telegram the game expands to full height, disables swipe-to-close, uses haptics
   and the Back button, and saves to Telegram CloudStorage so progress follows the player
   across devices.

In dev builds, `window.game` exposes the running game for debugging.

## License

The source code is [MIT licensed](LICENSE): copy it into your own game, paid or free. The game's
name, art, models and videos are not: see [`ASSETS_LICENSE.md`](ASSETS_LICENSE.md). To report a
security problem, see [`SECURITY.md`](SECURITY.md).
