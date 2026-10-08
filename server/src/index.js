import { createApp } from './app.js';

const port = Number(process.env.PORT ?? 8787);
createApp().listen(port, () => {
  console.log(`GRAM shop backend on http://localhost:${port}`);
  for (const name of ['TAMAMO_SECRET_KEY', 'TAMAMO_PUBLISHABLE_KEY', 'TAMAMO_WEBHOOK_SECRET']) {
    if (!process.env[name]) console.warn(`${name} is not set - see server/README.md. The shop stays hidden until it is.`);
  }
});
