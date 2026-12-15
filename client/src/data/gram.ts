// What each GRAM item gives the player, keyed by the externalProductId used in Tamamo.
//
// This is the one place that maps "the shop server says this player paid for X" to "what the
// game hands out". Names, descriptions and prices are not here: the shop shows what Tamamo
// returns, so a price is changed in the Tamamo dashboard and never by shipping a new client.
// Ids must match server/src/catalog.js.
//
// Mostly cosmetics (hats first: they are what the shop is for), plus the Starter Kit and supply packs, for earned $TONFISH. Coins and pearls are never for
// sale; dragon scales are the one drop-only material also sold, one per payment. Supply packs of the
// common materials and seeds are sold for earned $TONFISH only.

import type { Mat } from './content';

export interface GramItem {
  /** Shown in the delivery toast, and in the shop if Tamamo is unreachable. */
  label: string;
  /** Materials added to the stores, once per payment. */
  mats?: Partial<Record<Mat, number>>;
  /** Seeds added to the seed bag, once per payment. */
  seeds?: Record<string, number>;
  /** A hat from data/hats.ts, owned for good and put on. */
  hat?: string;
  /** Several hats at once, owned for good (none is put on: the player picks). */
  hats?: string[];
  /** A rod finish from data/rodSkins.ts, owned for good and fitted. */
  rodSkin?: string;
  /** Aquarium tank decorations from data/decor.ts, owned for good. */
  decor?: string[];
  /** Can be bought again and again (server/src/catalog.js `once: false`), so never shown as owned. */
  repeat?: boolean;
  /** Sold only for earned tokens (server/src/catalog.js `earnedOnly`): no GRAM or wallet buttons. */
  earnedOnly?: boolean;
}

/** A supply pack: bought again and again, with earned $TONFISH only (the tokens stay in the rewards pool). */
const supply = (label: string, give: Pick<GramItem, 'mats' | 'seeds'>): GramItem => ({ label, ...give, repeat: true, earnedOnly: true });

export const GRAM_ITEMS: Record<string, GramItem> = {
  starter_kit: {
    label: 'Starter Kit',
    mats: { wood: 40, fiber: 20, scrap: 20, rope: 10 },
    seeds: { carrot: 5, tomato: 3 },
    // once per player, for earned $TONFISH (server/src/catalog.js)
    earnedOnly: true,
  },
  kitsune_kasa: { label: 'Kitsune Kasa', hat: 'kitsune' },
  tidecaller_rod: { label: 'Tidecaller Rod', rodSkin: 'tidecaller' },
  tonfish_beanie: { label: 'Tonfish Beanie', hat: 'tonfish' },
  angler_hood: { label: 'Anglerfish Hood', hat: 'angler' },
  coral_crown: { label: 'Coral Crown', hat: 'coral' },
  samurai_kabuto: { label: 'Samurai Kabuto', hat: 'kabuto' },
  // every coin-shop hat but the crown, which also asks for pearls and stays an achievement
  hat_trunk: { label: 'Hat Trunk', hats: ['frog', 'chef', 'cat', 'panda', 'bunny', 'captain', 'fox', 'pirate', 'wizard', 'viking'] },
  // ---- aquarium tank decorations (data/decor.ts): sand, centrepiece and light as one set
  tank_abyss_set: { label: 'Abyss Tank Set', decor: ['abysssand', 'vent', 'abyssglow'] },
  tank_royal_set: { label: 'Royal Reef Tank Set', decor: ['pearlsand', 'palace', 'golden'] },
  dragon_scale: { label: 'Dragon Scale', mats: { scale: 1 }, repeat: true },
  // ---- supply packs (earned $TONFISH only)
  wood_100: supply('100 Wood', { mats: { wood: 100 } }),
  fiber_100: supply('100 Fiber', { mats: { fiber: 100 } }),
  scrap_100: supply('100 Scrap', { mats: { scrap: 100 } }),
  rope_50: supply('50 Rope', { mats: { rope: 50 } }),
  metal_20: supply('20 Metal', { mats: { metal: 20 } }),
  seed_bag: supply('Garden Seed Bag', { seeds: { radish: 10, carrot: 10, tomato: 10, cabbage: 10 } }),
  rare_seed_bag: supply('Rare Seed Bag', { seeds: { eggplant: 5, pumpkin: 3, melon: 2 } }),
  builder_crate: supply("Builder's Crate", { mats: { wood: 200, fiber: 100, scrap: 100, rope: 50 } }),
};

/**
 * One purchase as the shop server reports it. `paymentId` is unique per purchase. `heldAsNft`: a
 * lasting item the player has while a wallet they proved holds its NFT on Tamamogram (paymentId
 * "nft:<address>"); once the server stops listing it, the game takes it back (Store.deliverGram).
 * `mintedBy`: the in-game payment that minted that NFT, so the shop knows the purchase has arrived.
 */
export interface GramGrant { paymentId: string; item: string; grantedAt?: string; heldAsNft?: boolean; mintedBy?: string }
