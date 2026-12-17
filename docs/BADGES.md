# Catch badges

The rarest catches in the game have a Tamamogram badge: one for each of the 20 legendary and mythic
species, from the Blue Marlin to the sea dragons. A Telegram player gets the badge the first time that
species goes into their journal, and it shows on their Tamamogram profile. It is **off** until you
switch it on (`CATCH_BADGES=true` on the game server), so nothing changes in the live game before
the badges exist on Tamamogram.

Commoner fish (common to epic) have no badge: a badge for a sardine would be earned in the first
minute and mean little.

## How it works

- The game (`client/src/state/BadgeSync.ts`) sends the ids of the legendary and mythic species in the
  player's journal to `POST /api/badges/catches`: on start-up, after each first catch of one, and
  after signing in with Telegram in a browser. Sending the whole list means catches made before badges
  existed, or before a badge was made on Tamamogram, still earn it later.
- The server (`server/src/catch-badges.js`) verifies the player's Telegram sign-in (Mini App initData
  or a web session), keeps only species that have a badge, skips the ones already awarded, and awards
  the rest with `@tamamo/sdk` (`tamamo.badges.award('catch-<species>', { telegramId })`). It records
  each award per key mode (`catch_badges` table in Postgres, or the JSON ledger), so a catch is sent
  to Tamamo once per badge.
- A badge that is not made on Tamamogram yet is skipped and tried again on the next report. Any
  other Tamamo error (down, rate limited) stops that report; the game tries again a couple of
  minutes later.
- Only Telegram players earn them: a badge lives on a Telegram account. Anonymous browser players
  get nothing until they sign in with Telegram, and then the whole journal counts.

**Trust.** Catches live in the player's save (on their device or in Telegram's cloud storage); the
server never sees a fish being caught. So a badge is awarded on the game's word, from a verified
Telegram account: the same trust as the achievements the bot already gives. That is fine for
collection badges. Don't attach GRAM rewards to them, since a modified client could claim them all.

## Setting it up

1. **Tamamo:** deploy Tamamo 4.26.0 or later with `TAMAMO_BADGES_ENABLED=true`. The 20 badges fit
   the default limit of 30 custom badges per game (`TAMAMO_BADGES_CUSTOM_PER_PROJECT`).
2. **Make the badges:** `cd server && npm run create-badges` makes each badge in the table below with
   the game's secret key and uploads its picture from `badges/art/`. It is safe to re-run: what
   exists is left alone, and a badge with no picture gets one. `-- --dry-run` shows what it would do;
   `-- --update` also rewrites names and descriptions that differ. Badges belong to the game, so a
   test key and a live key make the same ones. (On Tamamo 4.25 there is no API for this: make them by
   hand in Payments → Badges, with the key, name, description and picture from the table.)
3. **Check them:** `npm run check-badges` lists each catch badge and whether it is ready on
   Tamamogram; `npm run check-badges -- --todo` prints only the ones still to make.
4. **Switch it on:** set `CATCH_BADGES=true` on the game server (it also needs `TAMAMO_SECRET_KEY`
   and `TELEGRAM_BOT_TOKEN`) and deploy. The server log says why if it stays off. The game build
   needs nothing new: it uses the same `VITE_GRAM_SHOP_API` as the shop.

Badges you make later reach players who caught that species before: their next report awards it.

## The pictures

`badges/art/catch-<species>.png` (384×384) are medals drawn from the game's own creature sprites,
each set in a small scene of where it lives: the marlin in sunlit water, the kraken in the abyss, the
storm serpent in lightning, the starlight whale among stars. Legendary badges have a gold sunburst
and a blue ribbon with five stars; mythic ones a rose star, a gem and a violet ribbon with six.
`badges/art/all.png` shows all 20 on one sheet. To redraw them after changing the art code
(`tools/badges/art.ts`) or a species:

```
cd tools/badges && npm install && npm run render
```

## The badges

`server/src/catch-badges.js` is the list the server awards from; a test keeps it in step with the
game's legendary and mythic species (`client/src/data/content.ts`) and checks every picture exists. A
legendary or mythic species added to the game needs a row there, a picture (`npm run render`) and
`npm run create-badges`.

| | Key | Name | Rarity | Description |
|---|---|---|---|---|
| <img src="../badges/art/catch-marlin.png" width="56" alt=""> | `catch-marlin` | Blue Marlin | legendary | Landed a Blue Marlin, the open sea's fastest fighter. |
| <img src="../badges/art/catch-oarfish.png" width="56" alt=""> | `catch-oarfish` | Giant Oarfish | legendary | Landed a Giant Oarfish, the long silver ribbon of the twilight deep. |
| <img src="../badges/art/catch-whiteshark.png" width="56" alt=""> | `catch-whiteshark` | Great White | legendary | Landed a Great White and lived to tell it. |
| <img src="../badges/art/catch-kraken.png" width="56" alt=""> | `catch-kraken` | Colossal Squid | legendary | Landed a Colossal Squid up from the black abyss. |
| <img src="../badges/art/catch-megalodon.png" width="56" alt=""> | `catch-megalodon` | Megalodon | legendary | Landed a Megalodon, the shark too big for any boat. |
| <img src="../badges/art/catch-reefdragon.png" width="56" alt=""> | `catch-reefdragon` | Coral Wyrm | mythic | Landed the Coral Wyrm, the reef's sea dragon, called up at a Dragon Shrine. |
| <img src="../badges/art/catch-stormdragon.png" width="56" alt=""> | `catch-stormdragon` | Storm Serpent | mythic | Landed the Storm Serpent, the sea dragon that rides the thunder. |
| <img src="../badges/art/catch-abyssdragon.png" width="56" alt=""> | `catch-abyssdragon` | Abyssal Leviathan | mythic | Landed the Abyssal Leviathan, the sea dragon of the deepest dark. |
| <img src="../badges/art/catch-tidedragon.png" width="56" alt=""> | `catch-tidedragon` | Tide Emperor | mythic | Landed the Tide Emperor, greatest of the sea dragons. |
| <img src="../badges/art/catch-sunkoi.png" width="56" alt=""> | `catch-sunkoi` | Sunfire Koi | legendary | Landed the Sunfire Koi, the island's burning gold legend. |
| <img src="../badges/art/catch-sirenray.png" width="56" alt=""> | `catch-sirenray` | Siren Ray | legendary | Landed the Siren Ray, the lagoon legend sailors sing about. |
| <img src="../badges/art/catch-ghostmarlin.png" width="56" alt=""> | `catch-ghostmarlin` | Ghost Marlin | legendary | Landed the Ghost Marlin out of the fog of the open ocean. |
| <img src="../badges/art/catch-narwhal.png" width="56" alt=""> | `catch-narwhal` | Narwhal | legendary | Landed a Narwhal from under the far northern ice. |
| <img src="../badges/art/catch-whitewhale.png" width="56" alt=""> | `catch-whitewhale` | White Whale | legendary | Landed the White Whale at last. |
| <img src="../badges/art/catch-seakraken.png" width="56" alt=""> | `catch-seakraken` | Kraken | mythic | Landed the Kraken, sinker of ships. |
| <img src="../badges/art/catch-islandturtle.png" width="56" alt=""> | `catch-islandturtle` | Island Turtle | mythic | Landed the Island Turtle, a whole island on its back. |
| <img src="../badges/art/catch-worldserpent.png" width="56" alt=""> | `catch-worldserpent` | World Serpent | mythic | Landed the World Serpent, coiled around the edge of the world. |
| <img src="../badges/art/catch-auroraray.png" width="56" alt=""> | `catch-auroraray` | Aurora Ray | legendary | Landed the Aurora Ray, a night legend that swims under the northern lights. |
| <img src="../badges/art/catch-starwhale.png" width="56" alt=""> | `catch-starwhale` | Starlight Whale | mythic | Landed the Starlight Whale, a night legend made of stars. |
| <img src="../badges/art/catch-phantommedusa.png" width="56" alt=""> | `catch-phantommedusa` | Phantom Medusa | mythic | Landed the Phantom Medusa, a night legend that drifts under the full moon. |
