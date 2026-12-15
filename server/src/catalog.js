/**
 * What the GRAM shop sells, keyed by the externalProductId used in Tamamo.
 *
 * The server only needs to know which ids exist and whether a player may own more than one: it
 * records "player X paid for item Y" and nothing else. What an item *does* lives in the game
 * (client/src/data/gram.ts), because the save is still client-side in Phase 1.
 *
 * Prices live in Tamamo. scripts/setup-products.js creates the products from this table once;
 * an item is priced either in GRAM (priceGram) or in a national currency (fiatPrice + fiatCurrency,
 * converted to GRAM by Tamamo each time a payment is created; @tamamo/sdk 1.1.0 and up);
 * after that the dashboard is the source of truth and the game shows whatever price Tamamo
 * returns, so neither this file nor a modified client can change what something costs.
 *
 * Every item can also carry a second price in the game's own token ($TONFISH), set in Tamamo
 * (`jettonPrice`) and offered only when TOKEN_PAYMENTS=true. setup-products derives it from the GRAM
 * price with TOKEN_PER_GRAM and TOKEN_DISCOUNT, so the token is always the cheaper way to pay.
 *
 * Supply packs (earnedOnly) are sold only for $TONFISH the player has *earned* (Tamamo Rewards), at
 * their fixed priceTokens. A spend never moves anything on chain: the tokens stay in the game's
 * rewards pool for other players to earn, and there is no wallet prompt and no network fee. That is
 * why they are not sold through the wallet: at a few hundred tokens, the ~0.05 GRAM a jetton transfer
 * needs for gas would cost far more than the pack. Tamamo still requires a GRAM price on every
 * product; theirs is nominal, and the shop server refuses to open a wallet payment for them.
 *
 * `lasting` marks what the player keeps once delivered: a hat, a rod finish, the hat trunk's hats,
 * aquarium tank sets (client/src/data/gram.ts `hat`, `hats`, `rodSkin`, `decor`). Everything else is contents, used up once
 * delivered: materials and seeds (the dragon scale, the supply packs, the Starter Kit). It matters
 * for items held as Tamamogram NFTs (src/tamamogram-nfts.js): a lasting item is the player's while
 * their wallet holds the NFT, contents are handed out once per NFT, ever.
 */
export const CATALOG = {
  // A welcome deal for earned $TONFISH, once per player: about half what its contents cost as packs.
  starter_kit: {
    name: 'Starter Kit',
    description: 'A castaway crate: 40 wood, 20 fiber, 20 scrap, 10 rope and a bag of carrot and tomato seeds. One per player.',
    priceGram: '1',
    priceTokens: '50',
    earnedOnly: true,
    once: true,
  },
  kitsune_kasa: {
    name: 'Kitsune Kasa',
    description: 'A red-lacquered straw hat with a white fox charm. Only sold in the GRAM shop.',
    priceGram: '3',
    once: true,
    lasting: true,
  },
  tidecaller_rod: {
    name: 'Tidecaller Rod',
    description: 'A pearl-teal rod finish with a gold reel and a glowing tip. Looks only: it fishes like your current rod.',
    priceGram: '5',
    once: true,
    lasting: true,
  },
  // ---- hats: the shop's main line. Each is a model in client/src/player/Hats.ts.
  tonfish_beanie: {
    name: 'Tonfish Beanie',
    description: 'A TON-blue knitted beanie with a plush tonfish on top. Made for $TONFISH holders.',
    priceGram: '2',
    once: true,
    lasting: true,
  },
  angler_hood: {
    name: 'Anglerfish Hood',
    description: 'A deep-sea hood with needle teeth and a lure that glows at night.',
    priceGram: '4',
    once: true,
    lasting: true,
  },
  coral_crown: {
    name: 'Coral Crown',
    description: 'Pink and orange reef coral grown into a crown, with a pearl set in front.',
    priceGram: '4',
    once: true,
    lasting: true,
  },
  samurai_kabuto: {
    name: 'Samurai Kabuto',
    description: 'A lacquered helmet with a golden crescent crest, for the most disciplined anglers.',
    priceGram: '6',
    once: true,
    lasting: true,
  },
  hat_trunk: {
    name: 'Hat Trunk',
    description: 'Every hat in the coin hat shop at once (all but the Golden Crown), without the grind.',
    priceGram: '8',
    once: true,
    lasting: true,
  },
  // ---- aquarium tank sets: decorations for the walk-in Aquarium (client/src/data/decor.ts)
  tank_abyss_set: {
    name: 'Abyss Tank Set',
    description: 'Glowing abyss sand, a deep-sea vent and sea-green Abyss Glow light, for every tank in your Aquarium.',
    priceGram: '4',
    once: true,
    lasting: true,
  },
  tank_royal_set: {
    name: 'Royal Reef Tank Set',
    description: 'Pearl sand, a Pearl Palace and Golden Hour light, for every tank in your Aquarium.',
    priceGram: '6',
    once: true,
    lasting: true,
  },
  dragon_scale: {
    name: 'Dragon Scale',
    description: 'One dragon scale, for the top rung of a gear ladder. Paid in GRAM at the going rate for 1 USD.',
    fiatPrice: '1',
    fiatCurrency: 'USD',
    // a material, not a keepsake: buy as many as you like, each payment delivers one
    once: false,
  },
  // ---- supply packs: earned $TONFISH only, repeatable. What each holds is in client/src/data/gram.ts.
  wood_100: supply('100 Wood', 'A bundle of 100 dry planks for building.', '100'),
  fiber_100: supply('100 Fiber', 'A bale of 100 fiber for rope and nets.', '100'),
  scrap_100: supply('100 Scrap', 'A crate of 100 scrap for the smelter and machines.', '100'),
  rope_50: supply('50 Rope', '50 coils of ready-made rope, no workbench time needed.', '100'),
  metal_20: supply('20 Metal', '20 smelted metal bars for gear, sprinklers and boats.', '150'),
  seed_bag: supply('Garden Seed Bag', '10 each of radish, carrot, tomato and cabbage seeds.', '100'),
  rare_seed_bag: supply('Rare Seed Bag', '5 eggplant, 3 pumpkin and 2 melon seeds.', '150'),
  builder_crate: supply('Builder\'s Crate', '200 wood, 100 fiber, 100 scrap and 50 rope: a big build in one go.', '400'),
};

/** A pack bought with earned tokens only: repeatable, priced in tokens, with Tamamo's required GRAM price set nominally. */
function supply(name, description, priceTokens) {
  return { name, description, priceGram: '0.1', priceTokens, earnedOnly: true, once: false };
}

export const isItem = (id) => typeof id === 'string' && Object.hasOwn(CATALOG, id);

/** Kept by the player once delivered (a hat, a rod finish), rather than contents used up (materials, seeds). */
export const isLasting = (id) => isItem(id) && CATALOG[id].lasting === true;
