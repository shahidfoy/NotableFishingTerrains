import { CATALOG } from './catalog.js';

/**
 * Makes sure the supply packs (earnedOnly in catalog.js) exist in Tamamo with their token price, so
 * a deploy that adds packs shows them without anyone running `npm run setup-products`. Runs once at
 * start-up. Only creates what is missing and only fills in a token price that is not set: a price
 * changed in the Tamamo dashboard is never overwritten. Everything else in the catalog (hats, crates)
 * is still set up by setup-products, which also uploads pictures and derives token prices.
 *
 * @returns what it did, one line per change, for the log
 */
export async function ensureSupplyPacks(tamamo) {
  const done = [];
  const existing = new Map((await tamamo.products.list({ includeArchived: true })).map((p) => [p.externalProductId, p]));
  for (const [id, item] of Object.entries(CATALOG)) {
    if (!item.earnedOnly) continue;
    let product = existing.get(id);
    if (product?.status === 'archived') continue; // taken off the shelf on purpose
    if (!product) {
      product = await tamamo.products.create({ externalProductId: id, name: item.name, description: item.description, priceGram: item.priceGram });
      done.push(`created ${id}`);
    }
    if (!product.jettonPrice) {
      await tamamo.products.update(id, { jettonPriceTokens: item.priceTokens });
      done.push(`priced ${id} at ${item.priceTokens} tokens`);
    }
  }
  return done;
}
