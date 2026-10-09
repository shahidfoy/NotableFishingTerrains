import { createApp } from './app.js';

const port = Number(process.env.PORT ?? 8787);
createApp().listen(port, () => {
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
});
