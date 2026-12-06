import { CATALOG } from './catalog.js';

/** Stamped on a pack's metadata once it has had its catalog price. */
const MARK = '1';

/**
 * Makes sure the supply packs (earnedOnly in catalog.js) exist in Tamamo with their token price, so
 * a deploy that adds packs shows them without anyone running `npm run setup-products`. Runs once at
 * start-up. A pack gets its catalog price once, and is marked (metadata.supplyPack) when it does:
 * after that a price changed in the Tamamo dashboard is never overwritten. The mark is what lets an
 * existing product that became a pack (the Starter Kit, once sold for GRAM) take its new token
 * price. Everything else in the catalog (hats) is still set up by setup-products, which also uploads
 * pictures and derives token prices.
 *
 * A pack priced in the dashboard as a discount off GRAM (jettonPricing 'discount', Tamamo 4.3.0)
 * is left alone, marked or not: its token price follows the market by design, and writing the
 * catalog's fixed priceTokens would switch that off.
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
    if (product.jettonPricing === 'discount') continue;
    if (product.metadata?.supplyPack !== MARK) {
      await tamamo.products.update(id, { jettonPriceTokens: item.priceTokens, description: item.description, metadata: { ...product.metadata, supplyPack: MARK } });
      done.push(`priced ${id} at ${item.priceTokens} tokens`);
    }
  }
  return done;
}
