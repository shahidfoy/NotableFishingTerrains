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
The server also runs `create schema if not exists` and creates its two tables on start, so the
user needs `create` on the database if you skip the `authorization` line above. Tables end up in
`fishing_terrains.tamamo_events` and `fishing_terrains.purchases`; nothing is written to `public`.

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
| `TELEGRAM_PURCHASES` / `TELEGRAM_BOT_TOKEN` | Leave off unless you opt in (see `server/README.md`) |

3. On the existing static site add the **build-time** variable `VITE_GRAM_SHOP_API=/api`.
   Build command `npm ci && npm run build`, source dir `client`, output dir `dist`.
4. Add the app to the database cluster's **Trusted Sources** so it can connect.
5. Register `https://<your app or domain>/api/tamamo/webhook` in the Tamamo dashboard and put its
   `whsec_...` in `TAMAMO_WEBHOOK_SECRET`.

The existing "deploy on every merge to main" behaviour carries over: both components deploy on push.

## Checks

- `https://<app>/api/shop/config` returns JSON (publishable key only, never the secrets).
- `select * from fishing_terrains.purchases;` after a test purchase.
