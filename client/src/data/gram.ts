// What each GRAM item gives the player, keyed by the externalProductId used in Tamamo.
//
// This is the one place that maps "the shop server says this player paid for X" to "what the
// game hands out". Names, descriptions and prices are not here: the shop shows what Tamamo
// returns, so a price is changed in the Tamamo dashboard and never by shipping a new client.
// Ids must match server/src/catalog.js.
//
// No pay-to-win (ARCHITECTURE.md §5): cosmetics, plus one early-game crate of common materials.
// Coins, pearls and dragon scales are never for sale.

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
  /** A rod finish from data/rodSkins.ts, owned for good and fitted. */
  rodSkin?: string;
}

export const GRAM_ITEMS: Record<string, GramItem> = {
  starter_kit: {
    label: 'Starter Kit',
    mats: { wood: 40, fiber: 20, scrap: 20, rope: 10 },
    seeds: { carrot: 5, tomato: 3 },
  },
  kitsune_kasa: { label: 'Kitsune Kasa', hat: 'kitsune' },
  tidecaller_rod: { label: 'Tidecaller Rod', rodSkin: 'tidecaller' },
};

/** One purchase as the shop server reports it. `paymentId` is unique per purchase. */
export interface GramGrant { paymentId: string; item: string; grantedAt?: string }
