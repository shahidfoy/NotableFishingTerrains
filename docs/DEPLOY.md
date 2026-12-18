# Deploying to DigitalOcean (App Platform)

The game stays a static site; the shop backend (`server/`) is added to the **same app** as a service
on the `/api` route, so both share one origin. Template: [`.do/app.example.yaml`](../.do/app.example.yaml).

## 1. Give the game its own schema and database user (one time)

Connect to the cluster as `doadmin` (database `defaultdb`, or whichever database you use) and run:

```sql
create user notablefishing with password 'CHOOSE-A-STRONG-PASSWORD';
create schema if not exists fishing_terrains authorization notablefishing;
alter role notablefishing set search_path = fishing_terrains;
revoke all on schema public from notablefishing;   -- it can't touch what's in public
```

(Or create the user in the DO dashboard: Databases > Users & Databases; then run the schema lines.)
The server also runs `create schema if not exists` and creates its tables on start, so the
user needs `create` on the database if you skip the `authorization` line above. Tables end up in
`fishing_terrains` (`tamamo_events`, `purchases`, `nft_holdings` and `nft_mints` for the shop; `bot_users`, `achievements` and
`bot_broadcasts` for the Telegram bot); nothing is written to `public`.

## 2. Set up the service

1. App > Settings > **Add Component > Service** from `shahidfoy/NotableFishingTerrains`, source dir
   `server`, run command `npm start`, HTTP port `8787`, route `/api` (preserve path prefix).
   Or edit the app spec to match `.do/app.example.yaml`.
2. Environment variables (mark the secret ones as Encrypted):

| Variable | Value |
|---|---|
| `DATABASE_URL` | Secret. The cluster's connection string, with user `notablefishing` |
| `DATABASE_CA_CERT` | Secret. CA certificate from the cluster's page |
| `DATABASE_SCHEMA` | `fishing_terrains` |
| `PUBLIC_URL` | `${APP_URL}` (or your custom domain) |
| `TAMAMO_PROJECT_ID`, `TAMAMO_PUBLISHABLE_KEY` | From the Tamamo dashboard (public values) |
| `TAMAMO_SECRET_KEY`, `TAMAMO_WEBHOOK_SECRET` | Secret. `tm_test_...` first, live keys later |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | Secret. Turn on the Telegram bot: see step 3 below |
| `TOKEN_PAYMENTS` | `false` until $TONFISH is set up in Tamamo (see `docs/GRAM_SHOP.md`, "Paying in $TONFISH") |
| `TELEGRAM_PURCHASES` | `false` unless you opt in to selling inside Telegram (see `server/README.md`) |
| `CATCH_BADGES` | `false` until the catch badges exist on Tamamogram (see `docs/BADGES.md`) |

3. On the existing static site add the **build-time** variable `VITE_GRAM_SHOP_API=/api`.
   Build command `npm ci && npm run build`, source dir `client`, output dir `dist`.
4. Add the app to the database cluster's **Trusted Sources** so it can connect.
5. Register `https://<your app or domain>/api/tamamo/webhook` in the Tamamo dashboard and put its
   `whsec_...` in `TAMAMO_WEBHOOK_SECRET`.

The existing "deploy on every merge to main" behaviour carries over: both components deploy on push.

## 3. Turn on the Telegram bot

The bot runs inside the `shop` service: no extra component. It welcomes players on `/start`,
messages them when they earn achievements, and announces big updates after a deploy.

1. In @BotFather, `/mybots` > your bot > **API Token**. Put it in `TELEGRAM_BOT_TOKEN` (Encrypted).
2. Make up a webhook secret, 1-256 characters of `A-Z a-z 0-9 _ -` (for example
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`), and put it in
   `TELEGRAM_WEBHOOK_SECRET` (Encrypted). Telegram sends it with every update, so nobody else can
   post fake ones.
3. Optional: `TELEGRAM_COMMUNITY_URL` (a channel or group link) and `X_URL` add buttons under the
   welcome message.
4. Set the service's health check to HTTP path `/api/health` (already in `.do/app.yaml`).

On start the server registers its webhook (`<PUBLIC_URL>/api/telegram/webhook`), the command
list, the bot's description and the **Play** menu button, so there is nothing else to click in
BotFather. The logs say `Telegram bot ready`. Use a different bot for local development: starting
a local server with the production token and a webhook secret would point the bot at your laptop.

**Announcing a big feature.** Add an entry at the top of `server/announcements.json` in the same
pull request as the feature (format in `server/src/bot/announcements.js`; `npm test` checks it).
About three minutes after that deploy is up and healthy (`ANNOUNCE_DELAY_SECONDS`, default 180) the
server sends it once to every player who started the bot and has not muted updates. A deploy that
fails or is rolled back never announces. The logs say `Broadcast "<id>" done: N sent`.

## Checks

- `https://<app>/api/shop/config` returns JSON (publishable key only, never the secrets).
- `select * from fishing_terrains.purchases;` after a test purchase.
- `https://<app>/api/health` returns `{"ok":true}`; send `/start` to the bot.
- `select count(*) from fishing_terrains.bot_users;` and `select * from fishing_terrains.bot_broadcasts;`.
