# GRAM shop server

The small backend behind the game's **GRAM** tab. It sells three items with
[Tamamo Payments](https://tamamogram.com/docs/payments) and is meant to be read and copied: about
300 lines of plain `node:http`, one dependency (`@tamamo/sdk`), and a test for every rule that keeps
money safe.

| externalProductId | Item | Price | What the player gets |
|---|---|---|---|
| `starter_kit` | Starter Kit | 1 GRAM | 40 wood, 20 fiber, 20 scrap, 10 rope, 5 carrot + 3 tomato seeds |
| `kitsune_kasa` | Kitsune Kasa | 3 GRAM | An exclusive hat (red-lacquered kasa with a fox charm) |
| `tidecaller_rod` | Tidecaller Rod | 5 GRAM | A rod finish: teal blank, gold reel, glowing tip. Looks only |

Each can be bought once per player. Nothing sold affects fishing odds, and coins, pearls and dragon
scales are never for sale (see `docs/ARCHITECTURE.md` §5: no pay-to-win).

## How a purchase works

```
 Game (client/src/shop/GramShop.ts)            Shop server (this folder)              Tamamo
 ─────────────────────────────────            ─────────────────────────              ──────
 tap "3 GRAM"
   tamamo.purchase({ createPayment }) ──────▶ POST /api/shop/buy
                                               player from the cookie
                                               tamamo.payments.create(...) ─────────▶ payment
                       { id, clientSecret } ◀─
   TON Connect: connect, approve ───────────────────────────────────────────────────▶ verifies the
   (the player's own wallet signs)                                                    transfer on chain
   purchase() resolves: "go and ask the server"
                                               POST /api/tamamo/webhook ◀─────────── payment.confirmed
                                               verify signature, record once          (signed, retried)
   GET /api/shop/inventory ─────────────────▶ ledger ∪ Tamamo entitlements
   Store.deliverGram(grants)  ◀────────────── [{ paymentId, item }]
   (once per paymentId per save)
```

Three things carry the weight:

1. **The server creates the payment** (`src/app.js`, `/api/shop/buy`) for the player it identified.
   The secret key never leaves it; the browser gets the payment's `id` and `clientSecret` and nothing
   else. The player id comes from the cookie, never from the request body.
2. **Only a verified webhook (or Tamamo's own record) delivers.** `constructWebhookEvent` checks the
   signature against the *raw* body. `src/ledger.js` records each event id and each payment id once,
   so a retried or replayed webhook never delivers twice. The game delivers what the server lists,
   never what the purchase flow said in the browser.
3. **Delivery cannot get lost.** `/api/shop/inventory` merges the ledger with
   `tamamo.entitlements.list({ playerId })`. A webhook that is misconfigured, still retrying, or that
   landed on a disk the host has since wiped does not cost the player their item.

On the game side, `Store.deliverGram` (`client/src/state/Store.ts`) applies each payment to the save
once, keyed by payment id, and `client/src/data/gram.ts` says what each item gives.

## Run it locally (test mode, free)

1. In the [Tamamo dashboard](https://tamamogram.com/developers), open your project:
   - **Settings:** set a *test* receiving wallet (a testnet wallet you control).
   - **API Keys:** create a test secret key and a test publishable key.
   - **Webhooks:** add `<PUBLIC_URL>/api/tamamo/webhook` for test mode and copy the signing secret.
2. Configure and start the server:

   ```bash
   cd server
   cp .env.example .env       # fill in the four TAMAMO_ values
   npm install
   npm run setup-products     # creates the three products in your project
   npm run dev                # http://localhost:8787
   ```

3. Start the game with the shop turned on (Vite proxies `/api` to port 8787):

   ```bash
   cd client
   cp .env.example .env.local # VITE_GRAM_SHOP_API=/api
   npm run dev
   ```

4. Wallets and webhooks need a public **https** URL: run `cloudflared tunnel --url http://localhost:5173`,
   set `PUBLIC_URL` in `server/.env` to the tunnel URL, restart the server, and register
   `<tunnel>/api/tamamo/webhook` in the dashboard.
5. Open the game at the tunnel URL in a normal browser, then **Shop → GRAM**. Pay with a testnet wallet
   (free coins from [@testgiver_ton_bot](https://t.me/testgiver_ton_bot)), or skip the wallet: start
   a purchase, then in the dashboard open the payment under **Payments** and press
   **Simulate → Confirm**. The item appears in the game within a few seconds either way.

```bash
npm test    # webhook signatures, duplicates, failed/expired events, restore, no secrets in /config
```

## Configuration

| Variable | Secret? | Notes |
|---|---|---|
| `TAMAMO_SECRET_KEY` | **yes** | `tm_test_sk_…` / `tm_live_sk_…`. Server only. |
| `TAMAMO_WEBHOOK_SECRET` | **yes** | `whsec_…`, shown once when you add the webhook. Server only. |
| `TAMAMO_PUBLISHABLE_KEY` | no | `tm_test_pk_…`. Sent to the browser by `/api/shop/config`. |
| `TAMAMO_PROJECT_ID` | no | Optional; the SDK then checks the key belongs to this project. |
| `PUBLIC_URL` | no | The https origin the game is served from. Used for the TON Connect manifest and the `Secure` cookie flag. |
| `TONCONNECT_ICON_URL` | no | The icon wallets show; defaults to Tamamo's. |
| `TAMAMO_API_URL` | no | Defaults to `https://tamamogram.com`. |
| `DATA_FILE` | no | Where the ledger is written. Default `data/shop.json`. |
| `PORT` | no | Default 8787. |

The game itself only needs `VITE_GRAM_SHOP_API` at build time (`client/.env.example`). Without it the
shop is not built in: no requests, no GRAM tab.

## Deploy (DigitalOcean App Platform)

Keep the game and its shop on **one origin**: the game as a static site, this server as a service on
the `/api` route. Same origin means the player cookie is first-party and there is no CORS to set up.

```yaml
# .do/app.yaml (excerpt)
static_sites:
  - name: game
    source_dir: client
    build_command: npm run build
    output_dir: dist
    envs:
      - { key: VITE_GRAM_SHOP_API, value: /api, scope: BUILD_TIME }
services:
  - name: shop
    source_dir: server
    run_command: npm start
    http_port: 8787
    routes:
      - { path: /api, preserve_path_prefix: true }
    envs:
      - { key: PUBLIC_URL, value: "${APP_URL}" }
      - { key: TAMAMO_PUBLISHABLE_KEY, value: tm_test_pk_... }
      - { key: TAMAMO_SECRET_KEY, type: SECRET, value: tm_test_sk_... }
      - { key: TAMAMO_WEBHOOK_SECRET, type: SECRET, value: whsec_... }
```

Then register `https://<your app>/api/tamamo/webhook` in the dashboard (test and live separately).

**The ledger file and production.** App Platform's disk is wiped on every deploy. Purchases survive
that anyway (the inventory endpoint re-reads them from Tamamo's entitlements), but run exactly one
instance of this service, and before going live replace `Ledger` with a real database: the two
tables are in the comment at the top of `src/ledger.js`. When the game gains a server-side save
(Phase 2), deliver into it straight from the webhook and drop the client-side `deliverGram` step.

## Going live

1. Create live keys and a live webhook in the dashboard, and set a **live** receiving wallet.
2. Products are shared by test and live mode, so there is nothing to create again: check their
   prices in the dashboard.
3. Swap the three `TAMAMO_` secrets for the live ones and redeploy.

## Rules this example keeps (and yours should too)

- `TAMAMO_SECRET_KEY` and `TAMAMO_WEBHOOK_SECRET` never reach the browser, a `VITE_` variable, a log
  or Git. A test asserts `/api/shop/config` carries neither.
- Items are delivered only for a verified `payment.confirmed` (or an un-revoked Tamamo entitlement),
  idempotently on the event id *and* the payment id.
- Prices are whatever Tamamo says. The client never computes or sends one.
- **No GRAM purchases inside Telegram.** Telegram requires digital goods sold in a Mini App to be paid
  with Telegram Stars, so the game hides the GRAM shop there entirely (and the SDK refuses with
  `TELEGRAM_STARS_REQUIRED` as a backstop). GRAM is for the web version.

More: [integration guide for agents](https://tamamogram.com/docs/ai-integration.md) ·
[webhooks](https://tamamogram.com/docs/payments/webhooks.md) ·
[API reference](https://tamamogram.com/docs/payments/api-reference.md).
