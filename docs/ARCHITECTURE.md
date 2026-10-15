# Notable Fishing Terrains: Architecture & Phase Plan

A cozy survival-crafting fishing game for Telegram, in the spirit of **Raft × Stardew
Valley**. You start on one small concrete platform with a stilt house in the open sea. You
hook drifting debris for wood, scrap and rope, fish, and grow vegetables on garden beds
watered by rain collectors. Over time you expand tile by tile into a vertical sea town like
the three.js pier reference: stacked concrete buildings, lanterns, radio masts and boats.

## 1. Guiding decisions

| Decision | Choice | Why |
|---|---|---|
| Renderer | three.js + TypeScript + Vite | Runs in the Telegram WebView. Small bundle (~176 KB gzip today). No engine runtime to download. |
| Art (Phase 1) | Procedural geometry with vertex colors and custom shaders | Nothing to download and quick to iterate on. Buildings and boats are code, so upgrades and palettes are free. |
| Art (Phase 3+) | Hand-made glTF (Draco/Meshopt + KTX2) swapped in behind the same generators | This is the only way to reach the hand-authored look of the reference game (see §9). |
| Base size | **Tile grid, 2.4 m tiles, capped at 11 × 11** (start 3 × 3). 18 structure types (1×1 and 2×2), up to 8 levels, 6 palettes, 4 rotations, max 6 boats, plus a wooden dock of up to 61 tiles that holds buildings too | Stays readable on a phone, and every base's layout ends up different. The grid is also a compact format for sharing and cosmetics. |
| Backend | Spring Boot 3 (Java 21) + PostgreSQL 16 | Matches your stack. Java 21 is already installed. |
| Authority | Server-authoritative economy from Phase 2 | Required before any store or leaderboard exists. |
| Economy | **Coins come mostly from selling what you catch and grow, plus a small passive trickle** (Stilt House rent, Smokehouse trade; also earned at half rate offline). Boats produce materials only, never coins, and only sail while the game is open. Pearls and dragon scales drop only off rare catches | Idle coin taps make every price irrelevant within a day. Tying income to fishing keeps the loop the player enjoys at the centre, and gating the top of each ladder behind drop-only currencies means no amount of grinding shortcuts it. |

## 2. Phase 1: what exists now (`client/`)

```
client/src
├── core/        Game (composition root, tap routing, frame loop), CameraRig (diorama ~32°/46.5°), Input
├── world/       Terrain (open-sea seabed + reef shallows → mesh, depth texture, queries)
│                Water (depth-tinted translucent shader: caustics, foam, glitter), Kit, Effects
├── city/        Base (platform tiles on pillars, railings, stairs + the extendable wooden dock,
│                pillar foam, structures on the grid, build ghosts, pathfinding),
│                buildings.ts (generators), Debris (drifting flotsam), Boats (+Birds),
│                boatModels.ts, props.ts
├── player/      Player (walkable character, woven-hat texture, walk cycle, rod)
├── fishing/     Fishing (cast/bite/fight + debris hauling), FishSchool (instanced),
│                Serpent (sea dragons: a dynamic tube body that follows its head, maned head,
│                whiskers; ambient visits + the hooked-dragon fight)
├── world/       (sea) islandField (seeded islands + heights), Islands (meshes, beach finds),
│                flora (palms, broadleaf trees, ferns, stones), Voyage (your ship: steering,
│                avoidance, autopilot, mooring), SeaLife (legend sightings)
│                city/shipModels.ts builds the ship; data/ships.ts holds hulls, modules, styles
├── state/       Store (all game commands), SaveService (localStorage + Telegram CloudStorage, queued writes, HUD Save button)
├── data/        content.ts (species, structures, crops, debris, gear ladders, costs),
│                grid.ts (tile grid rules, tile + dock costs), dragons.ts (dragon designs,
│                shared by the 3D serpent and the journal art)
├── ui/          Hud (resources, sheets: shop/tackle/bag/journal/build/structure/seeds/
│                smelter/smokehouse/dock), fishArt (a hand-built SVG illustration per species),
│                styles, icons
├── shop/        GramShop: the GRAM shop client (web only, lazy-loads @tamamo/sdk + TON Connect);
│                data/gram.ts says what each item gives, Store.deliverGram applies it once per payment
└── telegram.ts  SDK wrapper: expand, disableVerticalSwipes, haptics, BackButton, CloudStorage
```

`server/` (optional) is the GRAM shop backend: it creates Tamamo payments for a player, verifies
Tamamo's signed webhooks and lists what each player has paid for. See `docs/GRAM_SHOP.md`.

**Core loops**

1. **Gather (Raft):** planks, driftwood, palm fronds, barrels and crates drift past on
   the current. Tap one and the character walks to the nearest platform edge, casts, and
   hauls it in for wood, fiber or scrap. Crates sometimes contain rope and seeds. Debris
   Nets collect automatically.
2. **Craft (tiers):**
   - Tier 1, **Workbench**: fiber becomes rope. Unlocks the Craft menu and the first rungs
     of the rod and hook ladders, plus the Market, Bait Shop and Tackle Shop.
   - Tier 2, **Smelter**: 2 scrap + 1 wood (fuel) becomes 1 metal, 15 s down to 5 s by
     level 4. Queue up to 10 (+5 per level), and it keeps working offline. Metal unlocks
     the Sprinkler, Boathouse, Smokehouse, Radio Tower, Aquarium and most of the gear.
   - Tier 3, **Tackle Shop**: the gear store. Its level decides which tier it stocks
     (Lv *n* sells up to tier *n* + 2), so reaching the Dragonbone Rod means a maxed shop.
   - **Sprinkler**: auto-waters planted beds within 1–3 tiles from the rain tank, offline too.
3. **Expand:** in Build mode, tap a "+" ghost tile to pour a new concrete platform (the
   n-th tile costs about 25·(n+1)^1.5 coins, so a big base stays a long-term goal). Tap a
   free tile to place structures (1×1: garden bed, rain collector, net, lantern, workbench,
   smelter, sprinkler; 2×2: house, flower garden, market, bait shop, tackle shop, boathouse,
   smokehouse, radio tower, aquarium, coral nursery, dragon shrine). The **Coral Nursery** grows a reef under the base: within `NURSERY_RANGE` of home, rare, epic and legendary fish are likelier (both visible shadows and unseen bites), and every species' offshore gate shrinks a few metres per level, so offshore fish come close enough to reach from the deck (`nurseryRare` / `nurseryReach` in `content.ts`, both capped). Structures can be upgraded (most to
   Lv 5–8), recolored, rotated, and removed. The **wooden dock** is a second tile grid at
   water level built the same way: tap a brown "+" beside it to add a dock tile, tap a dock
   tile to build on it (everything but the stilt house fits) — see loop 6.
4. **Farm (Stardew):** plant seeds in a bed. Crops only grow while the soil is wet, and
   one watering lasts about a third of the grow time, so each crop needs about three
   waterings. Water comes from rain collectors. There are 7 crops (radish, 2 min, up to
   sea melon, 90 min). Growth continues offline, and a Flower Garden raises what they sell for.
5. **Fish:** tap open water to cast from the nearest edge. Wait for the bite, strike,
   then hold to reel and let go when the fish surges. Sell fish and crops from the Bag —
   **this is the only source of coins in the game** (fish and crops pay 2× and 2.5× their old base
   prices through `FISH_REWARD` / `CROP_REWARD` in `content.ts`). 40 species across seven groups, each
   gated by water depth, distance offshore, reef cover, rod tier and lure tier, so the
   journal doubles as a progress ladder. The five legendaries drop **pearls**; the four
   **dragons** need a Dragon Shrine, a Lv 7–8 rod and lure, and deep offshore water, and
   drop pearls and **dragon scales**. Nothing but a rare catch or a sunken chest produces
   either, so the top of every gear ladder is behind fishing rather than behind time.
6. **Reach:** the wooden dock grows a tile at a time (up to 61, each dearer than the last
   and cheaper than concrete). It hangs off a staircase that leaves one platform tile and
   lands on the first dock tile, which is the only way up or down, so no building may
   wall that route off. A bigger dock walks you out over deeper water without a longer rod,
   adds fishing spots along every open edge, and its bait tables and crane add luck and
   boat haul. Boathouses, markets, smokehouses and the rest can stand on it.
7. **Work while away:** boats run salvage trips that land **materials** (wood, fiber, scrap,
   rope, metal — never coins), the smokehouse cures batches of your best fish into smoked
   fish worth roughly 1.6–2.2× as much, smelters run, and crops grow. All of it continues
   at 50% offline for up to 8 hours.

8. **Sail (the open ocean):** a Boathouse brings your own **ship** (`data/ships.ts`,
   `city/shipModels.ts`), moored alongside the base and separate from the salvage fleet. It has five
   hulls (gated by total boathouse levels), engine/sonar/hold modules (each capped by the hull tier:
   speed, map range and legend frequency, cooler slots) and cosmetic slots — paint, trim, painted
   canvas sails, flags, figureheads — some bought, some unlocked by catches (`unlock` species ids).
   The model returns a deck layout (hull outline, obstacles, wheel, rail spots); the player is
   parented to the ship while aboard and walks its deck in ship-local space with a grid BFS around
   cabins and masts (`Game.deckPath`). `world/Voyage.ts` sails it: tap to set a course, WASD to steer,
   drop anchor to fish (you walk to the nearest rail on that side), beach it to go ashore. The boat feels ahead for shallow water and steers
   around islands, reefs and the base; **autopilot** uses the same planner to bring you home, and
   docking puts you back on the base beside the boathouse. Islands (`world/islandField.ts`) are
   seeded per save (`sea.seed`), one chance per 220 m grid cell out to the 950 m storm wall, 16–48 m
   in radius (bigger further out), with bays and headlands (four coastline harmonics) and several
   hills each — rolling on palm isles, 10–20 m crags on rock isles, dunes on wrecks, a flat temple
   mound on ruins. Their height function feeds `Terrain.groundHeight`, the water shader (lagoon
   colour and surf from the same coastline formula) and gameplay alike. Autopilot and tapped courses
   plan a waypoint round any island (or the base) across the line (`Voyage.waypoint`), with short
   feelers for the shallows and a brief reverse if the hull gets wedged. `world/Islands.ts` builds island meshes near the
   camera and drops them again, and scatters **finds** on the beaches (`FINDS` in `content.ts`):
   materials land at once, treasures wait in the Bag and sell like fish — coins still only come
   from selling. Palms and broadleaf trees can be **chopped** for wood (palms also give fiber, `TREE_LOOT`): tap one
   ashore and the character walks up and swings an axe a few times, the tree topples and leaves a stump.
   Felled trees are saved per island (`sea.chopped`) and grow back after `TREE_REGROW_MS`. Emptied spots refill after `FIND_RESPAWN_MS`. Eight **ocean legends** (`sea: true`
   species, kind `myth`) only bite at sea; `world/SeaLife.ts` surfaces them as sightings (whale
   spouts, kraken arms, the island turtle, the World Serpent as a full serpent) and fishing within
   24 m of one multiplies its odds. A minimap, a home marker and per-sighting markers keep you
   oriented. Being at sea is never saved: a reload starts you on the base.

**Movement:** tap the deck to walk there (BFS pathfinding on the tile grid) or use
WASD/arrow keys. Tapping a structure walks you next to it and uses it: plant, water,
harvest, or open its sheet.

**The design choice Phase 2 depends on:** every state change goes through a named command
on `Store` (`addTile`, `place`, `upgrade`, `plant`, `water`, `harvest`, `addLoot`, `sellAll`, …).
Phase 2 swaps those bodies for API calls.

## 3. Target system (Phase 2+)

```
 Telegram client (Mini App WebView)
   three.js client ──HTTPS/JSON──▶  Spring Boot API  ──▶ PostgreSQL
        │  initData (signed by Telegram)      │  (Flyway migrations)
        │                                     ├──▶ Redis (optional: rate limits, leaderboards)
 Telegram Bot ◀──webhook── Telegram ──────────┘   Bot API: payments (Stars), deep links, notifications
```

Suggested server modules (`server/`, Gradle):

- `auth`: validates `initData` and issues a short-lived JWT
- `player`: profile, wallet, gear
- `fishing`: cast sessions and catch resolution
- `base`: tiles, structures, crops, boats, snapshot export
- `economy`: prices and costs, loaded from the same content table the client uses
- `social` (Phase 4), `store` (Phase 5), `bot` (webhook handler)

### 3.1 Auth
1. The client sends `Telegram.WebApp.initData` to `POST /api/auth/telegram`.
2. The server recomputes the HMAC-SHA256 (`secret = HMAC("WebAppData", botToken)`),
   checks `auth_date` freshness (< 24 h), and upserts the player by `user.id`.
3. It returns a JWT (≈1 h) and the client sends `Authorization: Bearer …` from then on.
   The bot token never leaves the server.

### 3.2 Server-authoritative economy
- The client sends **intents**. The server validates cost, level caps, and slots, then
  returns the new state. The client's `Store` becomes an optimistic cache.
- **Passive income** is computed server-side from `last_collected_at`. It is never sent by
  the client.
- **Fishing anti-cheat:**
  - `POST /cast` returns `{castId, seed, earliestStrikeAt}`.
  - The server rolls species and size from the seed plus the player's luck. The client
    shows the fight.
  - `POST /cast/{id}/land` is accepted only if elapsed time ≥ the minimum fight time for
    that fish, and only once.
  - Rate limit: about 1 cast every 3 s per player.

  This keeps the client fun and makes botting unprofitable.
- Content tables (`content.ts`) get a version number. The server exposes
  `GET /api/content` so the client can read prices from it, keeping balance changes
  server-side.

### 3.3 Data model (PostgreSQL)

```sql
create table player (
  id            bigint primary key,          -- Telegram user id
  username      text, first_name text, language text,
  coins         bigint not null default 25,
  lifetime_coins bigint not null default 0,
  rod_level     smallint not null default 1,
  lure_level    smallint not null default 1,   -- 'bait' in the client save, kept for compatibility
  reel_level    smallint not null default 1,
  hook_level    smallint not null default 1,
  smoked_value  bigint not null default 0,     -- cured fish waiting to be sold
  last_collected_at timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  version       int not null default 0         -- optimistic locking
);
create table tile (                          -- owned platform tiles
  player_id bigint references player(id) on delete cascade,
  i smallint not null check (i between -5 and 5), j smallint not null check (j between -5 and 5),
  primary key (player_id, i, j)
);
create table dock_tile (                     -- wooden dock tiles; the first is the landing under the stairs
  player_id bigint references player(id) on delete cascade,
  i smallint not null check (i between -14 and 14), j smallint not null check (j between -14 and 14),
  primary key (player_id, i, j)
);
-- player also carries stair_i / stair_j: the platform tile the stairs leave from (they run south)
create table structure (
  id uuid primary key, player_id bigint references player(id) on delete cascade,
  type text not null,                          -- house|bed|collector|net|lantern|market|bait|smoke|boathouse|lighthouse|garden
  i smallint not null, j smallint not null,    -- anchor tile (footprint comes from type)
  level smallint not null, rotation smallint not null default 0, palette smallint not null default 0,
  crop text, crop_growth real, crop_wet_until timestamptz,   -- garden beds
  smelt_queued smallint, smelt_started_at timestamptz,       -- smelters
  cure_count smallint, cure_value numeric(12,1), cure_started_at timestamptz,  -- smokehouses
  cosmetic text
);
create table inventory (player_id bigint references player(id) on delete cascade,
  item text not null, qty int not null, primary key (player_id, item));
  -- wood, fiber, scrap, rope, metal, pearl, scale, water, seed:*, crop:*
  -- pearl is drop-only: the server must never grant it outside catch resolution; scale also from a
  -- confirmed GRAM-shop payment (one per payment id), never from anything else
create table boat (                          -- boats land materials, never coins
  id uuid primary key, player_id bigint references player(id) on delete cascade,
  level smallint not null, palette smallint not null, cosmetic text, slot smallint not null,
  trip_started_at timestamptz not null default now()
);
create table cooler_item (
  id bigserial primary key, player_id bigint references player(id) on delete cascade,
  species text not null, size_cm smallint not null, value numeric(10,1) not null,
  caught_at timestamptz not null default now()
);
create table journal (
  player_id bigint references player(id) on delete cascade, species text,
  caught int not null, best_cm smallint not null, primary key (player_id, species)
);
create table cast_session (
  id uuid primary key, player_id bigint not null, seed bigint not null,
  species text, size_cm smallint, created_at timestamptz not null, resolved_at timestamptz
);
-- Phase 4/5
create table city_snapshot (player_id bigint primary key, json jsonb not null, updated_at timestamptz);
create table purchase (id uuid primary key, player_id bigint, sku text, stars int,
  telegram_charge_id text unique, created_at timestamptz);
create table owned_cosmetic (player_id bigint, sku text, primary key (player_id, sku));
```

### 3.4 API sketch

| Method | Path | Notes |
|---|---|---|
| POST | `/api/auth/telegram` | initData to JWT |
| GET | `/api/state` | full player state; server applies idle income first |
| GET | `/api/content` | species, costs, and buildings (versioned) |
| POST | `/api/cast` · `/api/cast/{id}/land` · `/api/cast/{id}/abort` | fishing |
| POST | `/api/cooler/sell` | sell all |
| POST | `/api/gear/{rod\|reel\|lure\|hook}` | buys the next tier; the server re-checks the Tackle Shop level that stocks it |
| POST | `/api/dock-tiles` `{i,j}` · DELETE `/api/dock-tiles/{i},{j}` | grow / shrink the wooden dock |
| POST | `/api/structures/{id}/cure` | load the smokehouse from the cooler |
| POST | `/api/tiles` `{i,j}` · DELETE `/api/tiles/{i},{j}` | territory |
| POST | `/api/structures` `{type,i,j}` · `/{id}/upgrade` · `/paint` · `/rotate` · DELETE | building |
| POST | `/api/structures/{id}/plant` `{crop}` · `/water` · `/harvest` | farming |
| POST | `/api/debris/{id}/collect` | debris ids and seeds come from a server-issued schedule (anti-farm) |
| POST | `/api/boats` · `/api/boats/{id}/upgrade` · `/paint` | fleet |
| GET | `/api/cities/{playerId}` | Phase 4: public read-only snapshot |
| POST | `/api/store/invoice` `{sku}` | Phase 5: creates a Stars invoice link |
| POST | `/bot/webhook` | Telegram updates (pre_checkout, successful_payment) |

## 4. The base format (built for sharing)

A base is a small, versioned JSON document:

```json
{ "v": 2, "tiles": ["-1,-1", "0,-1", "…"], "dock": ["1,4", "1,5", "…"], "stair": [1, 1],
  "structs": [{ "type": "house", "i": -1, "j": -1, "level": 6, "rot": 0, "pal": 2 }, { "type": "bed", "i": 2, "j": 0, "crop": "tomato" }],
  "boats": [{ "level": 7, "pal": 1 }], "cosmetics": [] }
```

A maxed base is only a few KB. It can be rendered by anyone, since the generators are deterministic
and seeded by plot id. That makes the following cheap:
- visiting a friend's sea base (read-only),
- `t.me/<bot>/app?startapp=city_<id>` deep links,
- share images (render off-screen, then `shareToStory`),
- cosmetic SKUs (a building skin is just another generator variant or glTF).

## 5. Phases

| Phase | Scope | Exit criteria |
|---|---|---|
| **1. Playable prototype** ✅ (this repo) | Sea platform base, tile expansion and a buildable wooden dock, debris hooking and nets, farming (7 crops), fishing (40 species incl. legendaries and dragons), 18 structure types, four gear ladders bought at a Tackle Shop, walkable character, material-gathering boats, offline production, local and CloudStorage saves, Telegram integration | Fun for 20 min on a phone at 60 fps |
| **2. Backend** | Spring Boot and Postgres, initData auth, server-authoritative commands, cast sessions, Flyway, Docker Compose, deployment (for example Fly.io, Railway, or a VPS behind Caddy for HTTPS), bot plus menu button | Two devices share a save and cheating attempts are rejected |
| **3. Art & feel** | glTF asset pipeline, final character model (see §9), audio (waves, reel, splashes, music), day/night cycle and weather, more species and zones, boat trips or events, tutorial polish, quality tiers | Matches the reference mood and holds 60 fps on mid-range Android |
| **4. Social** | Visit bases, likes, weekly biggest-fish leaderboards, share cards, referral rewards | A shared link opens the friend's base |
| **5. Store** | Telegram Stars for cosmetics only (building skins, boat liveries, hats, decorations), no pay-to-win. **Started:** a GRAM shop via Tamamo Payments (`server/`, `docs/GRAM_SHOP.md`), purchases in Postgres keyed by Telegram account; inside the Mini App only behind two flags | Purchases verified by the webhook, idempotent grants |

## 6. Performance budget (Telegram WebView)
- Draw calls under 80, triangles under 300k, textures under 32 MB. Every building and
  boat is 1–2 merged meshes; fish use one instanced mesh.
- Pixel ratio is capped at 2. Shadow map is 1024 on phones and 2048 on desktop.
- Phase 3: add a low/high quality toggle (shadows off, lower DPR) and detect slow GPUs
  from the first-second frame time.

## 7. Art pipeline (what to download for reference-level quality)
The reference game is hand-modeled and hand-painted. Code can get the mood (water,
foam, caustics, palette) but not that finish. To close the gap:
1. **Blender 4.x** (free). Model to a 1 m = 1 unit scale, +Z forward, and export
   **glTF 2.0** with Draco or Meshopt compression and KTX2 textures (`gltf-transform`).
2. **Starter packs (CC0):** Quaternius and Kenney (nature, boats, buildings), and Poly
   Haven (a sky HDRI for reflections). Commissioned art is best for the character and
   signature buildings.
3. **Audio:** freesound.org (CC0) plus one looping music track.
4. Assets load through a `ModelLibrary` that falls back to the procedural generator, so
   art can land one building at a time.

## 8. Next gameplay candidates (Raft/Stardew depth)
- Day/night and weather: rain fills collectors, storms bring more debris, lanterns glow at night.
  Storms are also a natural fit for making dragon visits rarer and bigger.
- Hunger and cooking (optional survival mode). Recipes from fish plus crops sell for more.
- Multi-floor structures that players can walk inside or on top of (rooftop gardens).
- Visiting boats: a trader boat with daily seed and cosmetic stock.
- Sending a boat to a *named* fishing ground the player picks, trading trip length for
  a different material mix.

### 8a. Dragons and journal art
**Sea dragons (`fishing/Serpent.ts`)** are one dynamic tube (88 rings × 12 sides, positions and normals
rewritten every frame). The head steers with a weave on top of an orbit aim; every ring behind
keeps a fixed distance from the ring ahead, so the body traces the head's path like a real snake. A
travelling hump lifts stretches above the waterline, the tail slips under, and foam and ripples spawn
where the body cuts the surface. Vertex colours are baked once (belly, scute checker, dorsal stripe,
glowing flank spots for the Abyssal Leviathan); a jagged mane ribbon and a maned, antlered head with
whiskers ride on top. The same class runs the **hooked** dragon: the fight drives its head from the
bobber (bigger thrash on a surge), and on landing or escape it dives away.

**Journal art (`ui/fishArt.ts`)** replaces the single re-tinted fish icon. Most fish share one
configurable builder (body from four Béziers, fins attached along the sampled outline so they never
float, tail type, clipped markings, finlets, bill, barbels, beak); eels, flatfish, crustaceans,
cephalopods, sharks, rays, jellyfish, pufferfish and the four dragons each have a dedicated drawing.
Undiscovered species render as a dark silhouette via CSS, so the shape teases the catch without
spoiling it. Output is cached per species.

### 8c. Economy notes (why it is shaped this way)
The first pass had houses, smokehouses and boats paying coins per second. That is the classic
idle-game tap, and it broke the game: after a day the numbers dwarfed every price and buying
things stopped meaning anything. The rebuild:
- **Coins come only from `sellAll`.** Nothing else calls `gain()`. Fishing stays the earner.
- **Every multiplier is capped** (`sellMult` +90%, bait-shop luck +4, `boatMult` +120%) so
  stacking a dozen markets can't run away with the price curve.
- **Buildings and boats pay in materials and time**, which are consumed by upgrade costs that
  scale at 2.15^level — a Lv 8 market wants over a thousand wood, so a big fleet is a supply
  line rather than a money printer.
- **Pearls are drop-only; dragon scales nearly so.** They come off legendary catches, dragons and
  sunken chests, and the last two rungs of every gear ladder need them. The one exception: the GRAM
  shop sells single dragon scales (1 USD each, `docs/GRAM_SHOP.md`); pearls are never for sale. Boat loot deliberately
  excludes them (an early build let a maxed fleet mine ~48 pearls per night, which would have
  let the fleet buy the endgame outright).
- **The fight curve** puts the fish's strength on one exponent (`pull = fight^0.6`), which both
  slows the reel and loads the line, and caps surge length. Before that, progress decay scaled
  linearly with `fight` while surge length scaled *up* with it, which made anything above about
  `fight` 2 mathematically unlandable no matter how the player played.

## 8b. Rendering notes
- The deck stands about 4.2 m above the water on thick braced concrete columns, matching
  the reference pier's proportions. A shadow decal fakes the pier's shadow on the water,
  since the water shader doesn't sample shadow maps.
- To avoid a blocky look: chunky boxes get bevelled edges, every part gets a baked
  vertical ambient-occlusion gradient, and the shared material adds world-space
  weathering (stains, rain streaks on vertical faces). Characters use capsules with knee
  and elbow joints.
- `?slot=name` (dev builds only) uses a separate local save, for testing without
  touching your own.

## 9. Character & IP note
The prototype character is *inspired by* the brief: a wild-haired wandering swordsman
with a red short-sleeve jinbei, baggy navy shorts, ink bands on the wrists and ankles,
geta, and a sword on his back, wearing the woven bamboo hat (toggle in the Bag). A 1:1
likeness of Mugen (Samurai Champloo, Manglobe/Fuji TV) in a commercial game carries IP
risk. Before launch, the final design should be an original character that keeps the
vibe without copying the design.

## 10. Open decisions
- Hosting and domain for the Mini App (it needs HTTPS). Is there a Bot token yet?
- Whether cosmetics should be Stars-only or also earnable.
- ~~Whether to add a second currency for rare progression~~ — **decided: pearls**, plus dragon
  scales as a third, both drop-only. Open question is whether pearls should ever be purchasable
  with Stars; doing so would make the top gear pay-to-win, so the current answer is no.
- ~~Whether dragons should stay pure luck or get a hunted event~~ — **decided: both.** Once a Dragon
  Shrine stands, a dragon surfaces every few minutes and circles the base at 30–44 m for about a
  minute (toast + visible serpent). While one is in sight, mythic odds roughly double, so you can
  see it and go after it. Still rare, still needs Lv 7–8 gear and deep offshore water.
