# Catch badges

Every species a player can land in the game has a Tamamogram badge: 60 of them, from the Anchovy to
the sea dragons. A Telegram player gets the badge the first time that species goes into their
journal, and it shows on their Tamamogram profile. It is **off** until you switch it on
(`CATCH_BADGES=true` on the game server), so nothing changes in the live game before the badges
exist on Tamamogram.

## How it works

- The game (`client/src/state/BadgeSync.ts`) sends the ids of the species in the player's journal to
  `POST /api/badges/catches`: on start-up, after each first catch, and after signing in with
  Telegram in a browser. Sending the whole journal means catches made before badges existed, or
  before a badge was made on Tamamogram, still earn it later.
- The server (`server/src/catch-badges.js`) verifies the player's Telegram sign-in (Mini App initData
  or a web session), keeps only known species, skips the ones already awarded, and awards the rest
  with `@tamamo/sdk` 1.9 (`tamamo.badges.award('catch-<species>', { telegramId })`). It records each
  award per key mode (`catch_badges` table in Postgres, or the JSON ledger), so a journal is sent to
  Tamamo once per badge.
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

1. **Tamamo:** deploy Tamamo 4.25.0 or later with `TAMAMO_BADGES_ENABLED=true`, and raise
   `TAMAMO_BADGES_CUSTOM_PER_PROJECT` to at least **60** (its default, 30, is less than the number
   of species; archived badges count too, so leave some room, for example 80).
2. **Make the badges** in the Tamamo dashboard, Payments → Badges, one per row of the table below:
   the key exactly as shown, the name, the description and the picture from `badges/art/`.
   Tamamo has no secret-key API for making badges, so this is done by hand. Make them first for the
   mode you will test with: a test key's awards only show in the dashboard's test view.
3. **Check them:** `cd server && npm run check-badges` lists each catch badge and whether it is
   ready on Tamamogram; `npm run check-badges -- --todo` prints only the ones still to make, with the
   text to paste.
4. **Switch it on:** set `CATCH_BADGES=true` on the game server (it also needs `TAMAMO_SECRET_KEY`
   and `TELEGRAM_BOT_TOKEN`) and deploy. The server log says why if it stays off. The game build
   needs nothing new: it uses the same `VITE_GRAM_SHOP_API` as the shop.

Badges you make later reach players who caught that species before: their next report awards it.

## The pictures

`badges/art/catch-<species>.png` (384×384) are first-pass medals drawn from the game's own fish
art: the rim takes the species' rarity colour, night species sit on a dark face, the sea dragons
and myths get a gold-lined deep-sea face, and the pips under the fish show the rarity.
`badges/art/all.png` shows all 60 on one sheet. To redraw them after changing the art code
(`tools/badges/art.ts`) or a species:

```
cd tools/badges && npm install && npm run render
```

## The badges

`server/src/catch-badges.js` is the list the server awards from; a test keeps it in step with the
game's species (`client/src/data/content.ts`) and checks every picture exists. A species added to
the game needs a row there, a picture (`npm run render`) and a badge on Tamamogram.

| | Key | Name | Rarity | Description |
|---|---|---|---|---|
| <img src="../badges/art/catch-anchovy.png" width="48" alt=""> | `catch-anchovy` | Anchovy | common | Landed an Anchovy in Notable Fishing Terrains. |
| <img src="../badges/art/catch-sardine.png" width="48" alt=""> | `catch-sardine` | Sardine | common | Landed a Sardine in Notable Fishing Terrains. |
| <img src="../badges/art/catch-shrimp.png" width="48" alt=""> | `catch-shrimp` | Shrimp | common | Landed a Shrimp in Notable Fishing Terrains. |
| <img src="../badges/art/catch-jelly.png" width="48" alt=""> | `catch-jelly` | Moon Jelly | common | Landed a Moon Jelly in Notable Fishing Terrains. |
| <img src="../badges/art/catch-mackerel.png" width="48" alt=""> | `catch-mackerel` | Mackerel | common | Landed a Mackerel in Notable Fishing Terrains. |
| <img src="../badges/art/catch-mullet.png" width="48" alt=""> | `catch-mullet` | Grey Mullet | common | Landed a Grey Mullet in Notable Fishing Terrains. |
| <img src="../badges/art/catch-crab.png" width="48" alt=""> | `catch-crab` | Rock Crab | common | Landed a Rock Crab in Notable Fishing Terrains. |
| <img src="../badges/art/catch-bream.png" width="48" alt=""> | `catch-bream` | Sea Bream | common | Landed a Sea Bream in Notable Fishing Terrains. |
| <img src="../badges/art/catch-puffer.png" width="48" alt=""> | `catch-puffer` | Pufferfish | uncommon | Landed a Pufferfish in Notable Fishing Terrains. |
| <img src="../badges/art/catch-flounder.png" width="48" alt=""> | `catch-flounder` | Flounder | uncommon | Landed a Flounder in Notable Fishing Terrains. |
| <img src="../badges/art/catch-snapper.png" width="48" alt=""> | `catch-snapper` | Red Snapper | uncommon | Landed a Red Snapper in Notable Fishing Terrains. |
| <img src="../badges/art/catch-squid.png" width="48" alt=""> | `catch-squid` | Squid | uncommon | Landed a Squid in Notable Fishing Terrains. |
| <img src="../badges/art/catch-seabass.png" width="48" alt=""> | `catch-seabass` | Sea Bass | uncommon | Landed a Sea Bass in Notable Fishing Terrains. |
| <img src="../badges/art/catch-cuttle.png" width="48" alt=""> | `catch-cuttle` | Cuttlefish | uncommon | Landed a Cuttlefish in Notable Fishing Terrains. |
| <img src="../badges/art/catch-parrot.png" width="48" alt=""> | `catch-parrot` | Parrotfish | uncommon | Landed a Parrotfish in Notable Fishing Terrains. |
| <img src="../badges/art/catch-moray.png" width="48" alt=""> | `catch-moray` | Moray Eel | uncommon | Landed a Moray Eel in Notable Fishing Terrains. |
| <img src="../badges/art/catch-lobster.png" width="48" alt=""> | `catch-lobster` | Spiny Lobster | uncommon | Landed a Spiny Lobster in Notable Fishing Terrains. |
| <img src="../badges/art/catch-octopus.png" width="48" alt=""> | `catch-octopus` | Octopus | rare | Landed an Octopus, a rare catch. |
| <img src="../badges/art/catch-lionfish.png" width="48" alt=""> | `catch-lionfish` | Lionfish | rare | Landed a Lionfish, a rare catch. |
| <img src="../badges/art/catch-grouper.png" width="48" alt=""> | `catch-grouper` | Grouper | rare | Landed a Grouper, a rare catch. |
| <img src="../badges/art/catch-ray.png" width="48" alt=""> | `catch-ray` | Stingray | rare | Landed a Stingray, a rare catch. |
| <img src="../badges/art/catch-amberjack.png" width="48" alt=""> | `catch-amberjack` | Amberjack | rare | Landed an Amberjack, a rare catch. |
| <img src="../badges/art/catch-kingcrab.png" width="48" alt=""> | `catch-kingcrab` | King Crab | rare | Landed a King Crab, a rare catch. |
| <img src="../badges/art/catch-tuna.png" width="48" alt=""> | `catch-tuna` | Bluefin Tuna | rare | Landed a Bluefin Tuna, a rare catch. |
| <img src="../badges/art/catch-koi.png" width="48" alt=""> | `catch-koi` | Golden Koi | epic | Landed a Golden Koi, an epic catch few anglers ever see. |
| <img src="../badges/art/catch-angler.png" width="48" alt=""> | `catch-angler` | Anglerfish | epic | Landed an Anglerfish, an epic catch few anglers ever see. |
| <img src="../badges/art/catch-swordfish.png" width="48" alt=""> | `catch-swordfish` | Swordfish | epic | Landed a Swordfish, an epic catch few anglers ever see. |
| <img src="../badges/art/catch-hammerhead.png" width="48" alt=""> | `catch-hammerhead` | Hammerhead | epic | Landed a Hammerhead, an epic catch few anglers ever see. |
| <img src="../badges/art/catch-manta.png" width="48" alt=""> | `catch-manta` | Manta Ray | epic | Landed a Manta Ray, an epic catch few anglers ever see. |
| <img src="../badges/art/catch-sunfish.png" width="48" alt=""> | `catch-sunfish` | Ocean Sunfish | epic | Landed an Ocean Sunfish, an epic catch few anglers ever see. |
| <img src="../badges/art/catch-coelacanth.png" width="48" alt=""> | `catch-coelacanth` | Coelacanth | epic | Landed a Coelacanth, an epic catch few anglers ever see. |
| <img src="../badges/art/catch-marlin.png" width="48" alt=""> | `catch-marlin` | Blue Marlin | legendary | Landed a Blue Marlin, one of the legendary catches of the deep. |
| <img src="../badges/art/catch-oarfish.png" width="48" alt=""> | `catch-oarfish` | Giant Oarfish | legendary | Landed a Giant Oarfish, one of the legendary catches of the deep. |
| <img src="../badges/art/catch-whiteshark.png" width="48" alt=""> | `catch-whiteshark` | Great White | legendary | Landed a Great White, one of the legendary catches of the deep. |
| <img src="../badges/art/catch-kraken.png" width="48" alt=""> | `catch-kraken` | Colossal Squid | legendary | Landed a Colossal Squid, one of the legendary catches of the deep. |
| <img src="../badges/art/catch-megalodon.png" width="48" alt=""> | `catch-megalodon` | Megalodon | legendary | Landed a Megalodon, one of the legendary catches of the deep. |
| <img src="../badges/art/catch-reefdragon.png" width="48" alt=""> | `catch-reefdragon` | Coral Wyrm | mythic | Landed the Coral Wyrm, a sea dragon that only rises for a Dragon Shrine. |
| <img src="../badges/art/catch-stormdragon.png" width="48" alt=""> | `catch-stormdragon` | Storm Serpent | mythic | Landed the Storm Serpent, a sea dragon that only rises for a Dragon Shrine. |
| <img src="../badges/art/catch-abyssdragon.png" width="48" alt=""> | `catch-abyssdragon` | Abyssal Leviathan | mythic | Landed the Abyssal Leviathan, a sea dragon that only rises for a Dragon Shrine. |
| <img src="../badges/art/catch-tidedragon.png" width="48" alt=""> | `catch-tidedragon` | Tide Emperor | mythic | Landed the Tide Emperor, a sea dragon that only rises for a Dragon Shrine. |
| <img src="../badges/art/catch-sunkoi.png" width="48" alt=""> | `catch-sunkoi` | Sunfire Koi | legendary | Landed the Sunfire Koi, a legend of the open ocean. |
| <img src="../badges/art/catch-sirenray.png" width="48" alt=""> | `catch-sirenray` | Siren Ray | legendary | Landed the Siren Ray, a legend of the open ocean. |
| <img src="../badges/art/catch-ghostmarlin.png" width="48" alt=""> | `catch-ghostmarlin` | Ghost Marlin | legendary | Landed the Ghost Marlin, a legend of the open ocean. |
| <img src="../badges/art/catch-narwhal.png" width="48" alt=""> | `catch-narwhal` | Narwhal | legendary | Landed the Narwhal, a legend of the open ocean. |
| <img src="../badges/art/catch-whitewhale.png" width="48" alt=""> | `catch-whitewhale` | White Whale | legendary | Landed the White Whale, a legend of the open ocean. |
| <img src="../badges/art/catch-seakraken.png" width="48" alt=""> | `catch-seakraken` | Kraken | mythic | Landed the Kraken, a legend of the open ocean. |
| <img src="../badges/art/catch-islandturtle.png" width="48" alt=""> | `catch-islandturtle` | Island Turtle | mythic | Landed the Island Turtle, a legend of the open ocean. |
| <img src="../badges/art/catch-worldserpent.png" width="48" alt=""> | `catch-worldserpent` | World Serpent | mythic | Landed the World Serpent, a legend of the open ocean. |
| <img src="../badges/art/catch-lanternfish.png" width="48" alt=""> | `catch-lanternfish` | Lanternfish | common | Landed a Lanternfish, a glowing catch that only bites after dark. |
| <img src="../badges/art/catch-combjelly.png" width="48" alt=""> | `catch-combjelly` | Comb Jelly | common | Landed a Comb Jelly, a glowing catch that only bites after dark. |
| <img src="../badges/art/catch-hatchetfish.png" width="48" alt=""> | `catch-hatchetfish` | Hatchetfish | uncommon | Landed a Hatchetfish, a glowing catch that only bites after dark. |
| <img src="../badges/art/catch-crystaljelly.png" width="48" alt=""> | `catch-crystaljelly` | Crystal Jelly | uncommon | Landed a Crystal Jelly, a glowing catch that only bites after dark. |
| <img src="../badges/art/catch-fireflysquid.png" width="48" alt=""> | `catch-fireflysquid` | Firefly Squid | uncommon | Landed a Firefly Squid, a glowing catch that only bites after dark. |
| <img src="../badges/art/catch-lionsmane.png" width="48" alt=""> | `catch-lionsmane` | Lion's Mane Jelly | rare | Landed a Lion's Mane Jelly, a glowing catch that only bites after dark. |
| <img src="../badges/art/catch-viperfish.png" width="48" alt=""> | `catch-viperfish` | Viperfish | rare | Landed a Viperfish, a glowing catch that only bites after dark. |
| <img src="../badges/art/catch-moonkoi.png" width="48" alt=""> | `catch-moonkoi` | Moonlit Koi | epic | Landed a Moonlit Koi, a glowing catch that only bites after dark. |
| <img src="../badges/art/catch-crownjelly.png" width="48" alt=""> | `catch-crownjelly` | Abyssal Crown Jelly | epic | Landed an Abyssal Crown Jelly, a glowing catch that only bites after dark. |
| <img src="../badges/art/catch-auroraray.png" width="48" alt=""> | `catch-auroraray` | Aurora Ray | legendary | Landed the Aurora Ray, a night legend of the open ocean. |
| <img src="../badges/art/catch-starwhale.png" width="48" alt=""> | `catch-starwhale` | Starlight Whale | mythic | Landed the Starlight Whale, a night legend of the open ocean. |
| <img src="../badges/art/catch-phantommedusa.png" width="48" alt=""> | `catch-phantommedusa` | Phantom Medusa | mythic | Landed the Phantom Medusa, a night legend of the open ocean. |
