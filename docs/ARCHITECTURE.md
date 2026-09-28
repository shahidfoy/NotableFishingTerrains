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
| Base size | **Tile grid, 2.4 m tiles, capped at 11 × 11** (start 3 × 3). 11 structure types (1×1 and 2×2), up to 5 levels, 6 palettes, 4 rotations, max 4 boats | Stays readable on a phone, and every base's layout ends up different. The grid is also a compact format for sharing and cosmetics. |
| Backend | Spring Boot 3 (Java 21) + PostgreSQL 16 | Matches your stack. Java 21 is already installed. |
| Authority | Server-authoritative economy from Phase 2 | Required before any store or leaderboard exists. |

## 2. Phase 1: what exists now (`client/`)

```
client/src
├── core/        Game (composition root, tap routing, frame loop), CameraRig (diorama ~32°/46.5°), Input
├── world/       Terrain (open-sea seabed + reef shallows → mesh, depth texture, queries)
│                Water (depth-tinted translucent shader: caustics, foam, glitter), Kit, Effects
├── city/        Base (platform tiles on pillars, railings, stairs + floating dock, pillar foam,
│                structures on the grid, build ghosts, pathfinding), buildings.ts (generators),
│                Debris (drifting flotsam), Boats (+Birds), boatModels.ts, props.ts
├── player/      Player (walkable character, woven-hat texture, walk cycle, rod)
├── fishing/     Fishing (cast/bite/fight + debris hauling), FishSchool (instanced)
├── state/       Store (all game commands), SaveService (localStorage + Telegram CloudStorage)
├── data/        content.ts (species, structures, crops, debris, costs), grid.ts (tile grid rules)
├── ui/          Hud (resources, sheets: shop/bag/journal/build/structure/seeds), styles, icons
└── telegram.ts  SDK wrapper: expand, disableVerticalSwipes, haptics, BackButton, CloudStorage
```

**Core loops**

1. **Gather (Raft):** planks, driftwood, palm fronds, barrels and crates drift past on
   the current. Tap one and the character walks to the nearest platform edge, casts, and
   hauls it in for wood, fiber or scrap. Crates sometimes contain rope and seeds. Debris
   Nets collect automatically.
2. **Craft (tiers):**
   - Tier 1, **Workbench**: fiber becomes rope. Unlocks the Craft menu (hooks and rod
     upgrades), Market, and Bait Shop.
   - Tier 2, **Smelter**: 2 scrap + 1 wood (fuel) becomes 1 metal over 15 s, or 8 s at
     level 2. Queue up to 10, and it keeps working offline. Metal unlocks the Metal Hook
     (2× hauling, longer reach), the Grappling Hook (3× hauling, +1 loot), rods at level
     3 and up, the Boathouse, Smokehouse, and Radio Tower.
   - Tier 3, **Sprinkler**: auto-waters planted beds within 1–2 tiles from the rain tank,
     offline too.
3. **Expand:** in Build mode, tap a "+" ghost tile to pour a new concrete platform
   (cost grows with base size). Tap a free tile to place structures (1×1: garden bed, rain
   collector, net, lantern; 2×2: house, market, bait shop, boathouse, smokehouse, radio
   tower, flower garden). Structures can be upgraded, recolored, rotated, and removed.
4. **Farm (Stardew):** plant seeds in a bed. Crops only grow while the soil is wet, and
   one watering lasts about a third of the grow time, so each crop needs about three
   waterings. Water comes from rain collectors. There are 6 crops (radish, 2 min, up to
   pumpkin, 50 min). Growth continues offline.
5. **Fish:** tap open water to cast from the nearest edge. Wait for the bite, strike,
   then hold to reel and let go when the fish surges. Sell fish and crops from the Bag.
6. **Idle:** houses, smokehouses and boats earn coins, at 50% offline for up to 8 hours.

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
  bait_level    smallint not null default 1,
  last_collected_at timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  version       int not null default 0         -- optimistic locking
);
create table tile (                          -- owned platform tiles
  player_id bigint references player(id) on delete cascade,
  i smallint not null check (i between -5 and 5), j smallint not null check (j between -5 and 5),
  primary key (player_id, i, j)
);
create table structure (
  id uuid primary key, player_id bigint references player(id) on delete cascade,
  type text not null,                          -- house|bed|collector|net|lantern|market|bait|smoke|boathouse|lighthouse|garden
  i smallint not null, j smallint not null,    -- anchor tile (footprint comes from type)
  level smallint not null, rotation smallint not null default 0, palette smallint not null default 0,
  crop text, crop_growth real, crop_wet_until timestamptz,   -- garden beds
  cosmetic text
);
create table inventory (player_id bigint references player(id) on delete cascade,
  item text not null, qty int not null, primary key (player_id, item));  -- wood, scrap, rope, water, seed:*, crop:*
create table boat (
  id uuid primary key, player_id bigint references player(id) on delete cascade,
  level smallint not null, palette smallint not null, cosmetic text, slot smallint not null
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
| POST | `/api/gear/rod` · `/api/gear/bait` | upgrades |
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
{ "v": 2, "tiles": ["-1,-1", "0,-1", "…"],
  "structs": [{ "type": "house", "i": -1, "j": -1, "level": 5, "rot": 0, "pal": 2 }, { "type": "bed", "i": 2, "j": 0, "crop": "tomato" }],
  "boats": [{ "level": 4, "pal": 1 }], "cosmetics": [] }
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
| **1. Playable prototype** ✅ (this repo) | Sea platform base, tile expansion, debris hooking and nets, farming (6 crops), fishing (10 species), 11 structure types, walkable character, boats, offline progress, local and CloudStorage saves, Telegram integration | Fun for 20 min on a phone at 60 fps |
| **2. Backend** | Spring Boot and Postgres, initData auth, server-authoritative commands, cast sessions, Flyway, Docker Compose, deployment (for example Fly.io, Railway, or a VPS behind Caddy for HTTPS), bot plus menu button | Two devices share a save and cheating attempts are rejected |
| **3. Art & feel** | glTF asset pipeline, final character model (see §9), audio (waves, reel, splashes, music), day/night cycle and weather, more species and zones, boat trips or events, tutorial polish, quality tiers | Matches the reference mood and holds 60 fps on mid-range Android |
| **4. Social** | Visit bases, likes, weekly biggest-fish leaderboards, share cards, referral rewards | A shared link opens the friend's base |
| **5. Store** | Telegram Stars for cosmetics only (building skins, boat liveries, hats, decorations), no pay-to-win | Purchases verified by the webhook, idempotent grants |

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
- Crafting tiers: workbench, then smelter (scrap to metal), then tools (better hook, sprinkler).
- Day/night and weather: rain fills collectors, storms bring more debris, lanterns glow at night.
- Hunger and cooking (optional survival mode). Recipes from fish plus crops sell for more.
- Multi-floor structures that players can walk inside or on top of (rooftop gardens).
- Visiting boats: a trader boat with daily seed and cosmetic stock.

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
- Whether to add a second currency (for example pearls) for rare progression.
