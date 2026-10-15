// Creates the shop's products in your Tamamo project from src/catalog.js. Safe to re-run: products
// that already exist are left alone (change prices in the dashboard after the first run).
import { TamamoServer, TamamoError } from '@tamamo/sdk/server';
import { CATALOG } from '../src/catalog.js';

if (!process.env.TAMAMO_SECRET_KEY) {
  console.error('Set TAMAMO_SECRET_KEY (a tm_test_sk_... key from the Tamamo dashboard) in server/.env first.');
  process.exit(1);
}
const tamamo = new TamamoServer({ secretKey: process.env.TAMAMO_SECRET_KEY, apiBaseUrl: process.env.TAMAMO_API_URL || undefined });

for (const [externalProductId, item] of Object.entries(CATALOG)) {
  try {
    const product = await tamamo.products.create({
      externalProductId, name: item.name, description: item.description,
      ...(item.fiatPrice ? { fiatPrice: item.fiatPrice, fiatCurrency: item.fiatCurrency } : { priceGram: item.priceGram }),
    });
    console.log(product.pricing === 'fiat'
      ? `created ${product.externalProductId}: ${product.fiatPrice} ${product.fiatCurrency} (paid in GRAM)`
      : `created ${product.externalProductId}: ${product.priceGram} GRAM`);
  } catch (error) {
    if (error instanceof TamamoError && error.code === 'PRODUCT_ID_TAKEN') {
      console.log(`exists  ${externalProductId}`);
    } else {
      throw error;
    }
  }
}
const project = await tamamo.project();
console.log(project.readyForPayments
  ? `Ready: payments go to ${project.receivingWallet} (${project.mode} mode).`
  : 'Almost: set a receiving wallet in the dashboard (Developers -> your project -> Settings) before buying.');
