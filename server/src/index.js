import { TamamoServer } from '@tamamo/sdk/server';
import { createApp } from './app.js';
import { ensureSupplyPacks } from './products.js';

const port = Number(process.env.PORT ?? 8787);
const server = createApp();
server.listen(port, () => {
  console.log(`GRAM shop backend on http://localhost:${port}`);
  console.log(process.env.DATABASE_URL ? 'Purchases are recorded in Postgres (DATABASE_URL).' : `Purchases are recorded in ${process.env.DATA_FILE || 'data/shop.json'} (set DATABASE_URL for Postgres).`);
  for (const name of ['TAMAMO_SECRET_KEY', 'TAMAMO_PUBLISHABLE_KEY', 'TAMAMO_WEBHOOK_SECRET']) {
    if (!process.env[name]) console.warn(`${name} is not set - see server/README.md. The shop stays hidden until it is.`);
  }
  if (process.env.TELEGRAM_PURCHASES === 'true') {
    console.log(process.env.TELEGRAM_BOT_TOKEN
      ? 'Selling inside the Telegram Mini App is ON.'
      : 'TELEGRAM_PURCHASES=true but TELEGRAM_BOT_TOKEN is not set: the shop stays closed in Telegram.');
  }
  startBot(server.bot);
  syncSupplyPacks();
});

/** Creates any supply pack missing from Tamamo (AUTO_SUPPLY_PACKS=false skips it). Never blocks start-up. */
function syncSupplyPacks() {
  if (!process.env.TAMAMO_SECRET_KEY || process.env.AUTO_SUPPLY_PACKS === 'false') return;
  const tamamo = new TamamoServer({ secretKey: process.env.TAMAMO_SECRET_KEY, apiBaseUrl: process.env.TAMAMO_API_URL || undefined });
  ensureSupplyPacks(tamamo)
    .then((done) => console.log(done.length ? `Supply packs: ${done.join(', ')}.` : 'Supply packs: all in Tamamo already.'))
    .catch((error) => console.error(`Supply packs could not be set up in Tamamo (${error.code ?? 'error'}): ${error.message}. `
      + 'They stay hidden until they exist with a token price; npm run setup-products does it by hand.'));
}

/**
 * Point Telegram at this deploy, then, once it has stayed up for ANNOUNCE_DELAY_SECONDS, send any
 * new announcement from announcements.json. The wait is what makes it "after a successful deploy":
 * App Platform only switches traffic to a new deploy once it passes its health check, and a deploy
 * that crashes or is rolled back in the meantime never gets to announce anything.
 */
function startBot(bot) {
  if (!bot) {
    console.log(process.env.TELEGRAM_BOT_TOKEN
      ? 'Telegram bot is off: set TELEGRAM_WEBHOOK_SECRET (and an https PUBLIC_URL) to turn it on. Achievements are still recorded.'
      : 'Telegram bot is off (no TELEGRAM_BOT_TOKEN).');
    return;
  }
  bot.setup().catch((error) => console.error(`Telegram bot setup failed: ${error.message}`));
  const delay = Number(process.env.ANNOUNCE_DELAY_SECONDS ?? 180);
  setTimeout(() => {
    bot.broadcastPending().catch((error) => console.error(`Announcement broadcast failed: ${error.message}`));
  }, delay * 1000);
}
