// Creates the shop's products in your Tamamo project from src/catalog.js. Safe to re-run: products
// that already exist are left alone (change prices in the dashboard after the first run).
// A new product also gets its picture, demo/gram_shop/<externalProductId>.png, when there is one.
//
// Token prices ($TONFISH): with TOKEN_PER_GRAM set (how many tokens one GRAM buys on the market
// today), every product without a token price gets one: its GRAM price x TOKEN_PER_GRAM, less
// TOKEN_DISCOUNT (default 0.25, i.e. 25% cheaper than paying in GRAM), rounded down to three
// significant figures (4,257,000 -> 4,250,000: a price a player can read, and never less of a discount).
// TOKEN_REPRICE=true reprices products that already have one. Tamamo supplies the token's decimals
// once it accepts the token (dashboard > Payments > Settings > Your token); before that, set
// TOKEN_DECIMALS (9 for $TONFISH) and the prices are sent in base units instead.
//
// Supply packs (earnedOnly in src/catalog.js) always get their own priceTokens, TOKEN_PER_GRAM or not.
//
// A product whose token price is set in the dashboard as "% off GRAM" (Tamamo 4.3.0) is never
// repriced here, not even with TOKEN_REPRICE=true: Tamamo already keeps it that much cheaper than
// GRAM at the market price, which is what TOKEN_PER_GRAM only approximates.
import { readFile } from 'node:fs/promises';
import { TamamoServer, TamamoError } from '@tamamo/sdk/server';
import { CATALOG } from '../src/catalog.js';

const picture = (id) => readFile(new URL(`../../demo/gram_shop/${id}.png`, import.meta.url)).catch(() => null);

if (!process.env.TAMAMO_SECRET_KEY) {
  console.error('Set TAMAMO_SECRET_KEY (a tm_test_sk_... key from the Tamamo dashboard) in server/.env first.');
  process.exit(1);
}
const perGram = process.env.TOKEN_PER_GRAM ? Number(process.env.TOKEN_PER_GRAM) : null;
const discount = Number(process.env.TOKEN_DISCOUNT ?? '0.25');
if (perGram !== null && !(perGram > 0 && discount >= 0 && discount < 1)) {
  console.error('TOKEN_PER_GRAM must be a positive number and TOKEN_DISCOUNT between 0 and 1.');
  process.exit(1);
}
/** "150" for a product whose GRAM price is 5 at 40 tokens per GRAM and a 25% discount. Display math only: Tamamo stores the exact units. */
const tokenPrice = (priceGram) => {
  const exact = Number(priceGram) * perGram * (1 - discount);
  if (exact < 1) return String(Math.max(0.001, Math.floor(exact * 1000) / 1000)); // a token worth more than the item
  const step = 10 ** Math.max(0, Math.floor(Math.log10(exact)) - 2);
  return String(Math.floor(exact / step) * step);
};

const decimals = process.env.TOKEN_DECIMALS ? Number(process.env.TOKEN_DECIMALS) : null;
/** "2.5" -> base units as a string, exactly (no floating point past this point). */
const toUnits = (tokens) => {
  const [whole, frac = ''] = tokens.split('.');
  return (BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0')).toString();
};
const priceInput = (tokens) => (decimals === null ? { jettonPriceTokens: tokens } : { jettonPrice: toUnits(tokens) });

const tamamo = new TamamoServer({ secretKey: process.env.TAMAMO_SECRET_KEY, apiBaseUrl: process.env.TAMAMO_API_URL || undefined });

for (const [externalProductId, item] of Object.entries(CATALOG)) {
  let product;
  try {
    product = await tamamo.products.create({
      externalProductId, name: item.name, description: item.description,
      ...(item.fiatPrice ? { fiatPrice: item.fiatPrice, fiatCurrency: item.fiatCurrency } : { priceGram: item.priceGram }),
    });
    console.log(product.pricing === 'fiat'
      ? `created ${product.externalProductId}: ${product.fiatPrice} ${product.fiatCurrency} (paid in GRAM)`
      : `created ${product.externalProductId}: ${product.priceGram} GRAM`);
    const image = await picture(externalProductId);
    if (image) {
      await tamamo.products.setImage(externalProductId, image, `${externalProductId}.png`);
      console.log(`        ${externalProductId}: picture uploaded`);
    }
  } catch (error) {
    if (error instanceof TamamoError && error.code === 'PRODUCT_ID_TAKEN') {
      console.log(`exists  ${externalProductId}`);
      product = await tamamo.products.retrieve(externalProductId);
    } else {
      throw error;
    }
  }
  if (product.jettonPricing === 'discount') {
    console.log(`        ${externalProductId}: ${product.jettonDiscountPercent}% off GRAM in tokens, left as it is`);
    continue;
  }
  // A supply pack has a fixed token price of its own (its GRAM price is only nominal).
  if (item.priceTokens) {
    if (!product.jettonPrice || process.env.TOKEN_REPRICE === 'true') {
      const updated = await tamamo.products.update(externalProductId, priceInput(item.priceTokens));
      console.log(`        ${externalProductId}: ${updated.jetton?.priceDisplay ?? item.priceTokens} ${updated.jetton?.symbol ?? 'tokens'} (earned tokens only)`);
    }
    continue;
  }
  // A USD-priced item uses what it costs in GRAM right now (priceGram is null without a fresh rate).
  if (perGram !== null && product.priceGram && (!product.jettonPrice || process.env.TOKEN_REPRICE === 'true')) {
    const updated = await tamamo.products.update(externalProductId, priceInput(tokenPrice(product.priceGram)));
    console.log(`        ${externalProductId}: ${updated.jetton?.priceDisplay ?? tokenPrice(product.priceGram)} ${updated.jetton?.symbol ?? 'tokens'}`
      + ` (vs ${product.priceGram} GRAM)`);
  }
}
const project = await tamamo.project();
console.log(project.readyForPayments
  ? `Ready: payments go to ${project.receivingWallet} (${project.mode} mode).`
  : 'Almost: set a receiving wallet in the dashboard (Developers -> your project -> Settings) before buying.');
