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
 */
export const CATALOG = {
  starter_kit: {
    name: 'Starter Kit',
    description: 'A castaway crate: 40 wood, 20 fiber, 20 scrap, 10 rope and a bag of carrot and tomato seeds.',
    priceGram: '1',
    once: true,
  },
  kitsune_kasa: {
    name: 'Kitsune Kasa',
    description: 'A red-lacquered straw hat with a white fox charm. Only sold in the GRAM shop.',
    priceGram: '3',
    once: true,
  },
  tidecaller_rod: {
    name: 'Tidecaller Rod',
    description: 'A pearl-teal rod finish with a gold reel and a glowing tip. Looks only: it fishes like your current rod.',
    priceGram: '5',
    once: true,
  },
  dragon_scale: {
    name: 'Dragon Scale',
    description: 'One dragon scale, for the top rung of a gear ladder. Paid in GRAM at the going rate for 1 USD.',
    fiatPrice: '1',
    fiatCurrency: 'USD',
    // a material, not a keepsake: buy as many as you like, each payment delivers one
    once: false,
  },
};

export const isItem = (id) => typeof id === 'string' && Object.hasOwn(CATALOG, id);
