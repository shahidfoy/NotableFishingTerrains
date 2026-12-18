# GRAM shop server

The small backend behind the game's **GRAM** tab. It sells three items with
[Tamamo Payments](https://tamamogram.com/docs/payments), on the web and (opt-in) inside the Telegram
Mini App, and records every purchase in Postgres. It is meant to be read and copied: plain
`node:http`, two dependencies (`@tamamo/sdk`, `pg`), and a test for every rule that keeps money safe.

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
                                               player: Telegram account or cookie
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
   else. The player id is never taken from the request body: inside Telegram it is the player's
   Telegram account (`tg_<user id>`, from initData signed by Telegram), on the web an anonymous cookie.
2. **Only a verified webhook (or Tamamo's own record) delivers.** `constructWebhookEvent` checks the
   signature against the *raw* body. The ledger (`purchases` in Postgres) records each event id and
   each payment id once, so a retried, replayed or concurrent webhook never delivers twice. The game delivers what the server lists,
   never what the purchase flow said in the browser.
3. **Delivery cannot get lost.** `/api/shop/inventory` merges the ledger with
   `tamamo.entitlements.list({ playerId })`. A webhook that is misconfigured, still retrying, or that
   landed on a disk the host has since wiped does not cost the player their item.

Purchases made on the game's page on tamamogram.com arrive the same way when the dashboard's "Player
id for Tamamogram purchases" is `tg_{telegramId}`; otherwise the player restores them with the wallet
that paid (`POST /api/shop/tamamogram/challenge`, then `/restore`; see "Bought on Tamamogram" in
`docs/GRAM_SHOP.md`). With `TAMAMOGRAM_NFT_COLLECTION` set, the same restore also gives the items
that wallet holds as NFTs of the game's collection: a hat or rod finish while the wallet holds the
NFT (re-checked on the chain at most once a minute), materials once per NFT, ever ("Held as NFTs" in
`docs/GRAM_SHOP.md`). An item the creator mints as an NFT can be bought in the game too: the shop
sends the connected wallet with `POST /api/shop/buy {productId, wallet}`, the server fixes it as the
payment's buyer (Tamamo signs the mint for that wallet), and once the NFT shows in that wallet the
buyer has it like a restored one ("Buying an NFT item in the game" in `docs/GRAM_SHOP.md`).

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
npm test    # webhook signatures, duplicates, failed/expired events, restore, Telegram identity, no secrets in /config
TEST_DATABASE_URL=postgres://shop:shop@localhost:5432/shop npm test   # also runs the ledger tests against Postgres
```

## Purchases database (Postgres)

Set `DATABASE_URL` and the server records purchases in Postgres, creating its two tables on start
from [`db/schema.sql`](db/schema.sql) (idempotent, so restarts and extra instances are fine):

| Table | One row per | Why |
|---|---|---|
| `tamamo_events` | Tamamo webhook event id | A redelivered event is recognised and ignored |
| `purchases` | Tamamo payment id | `player_id`, `item`, `amount` (nanograms), `mode`, `source`, `granted_at`: one payment can never deliver twice. An NFT's contents are a row too, `source = 'nft'`, keyed `nft:<address>`: once per NFT, ever |
| `nft_holdings` | NFT of the game's Tamamogram collection | A lasting item a player has while the wallet in `wallet` holds that NFT; removed when it no longer does |
| `nft_mints` | payment made for a player that minted an NFT | Which NFT that payment minted, linked once it showed in the paying wallet: one NFT per payment and one payment per NFT |

A Telegram player's purchases are rows with `player_id = 'tg_<telegram user id>'`, so they follow the
account to every device; a quick look at what someone owns is
`select item, granted_at from purchases where player_id = 'tg_123456789'`.

Locally, `docker compose up -d` in this folder starts Postgres 16 and
`DATABASE_URL=postgres://shop:shop@localhost:5432/shop` points at it. Without `DATABASE_URL` the server
falls back to a JSON file (`DATA_FILE`), which is only for local development on one instance.

## Selling inside the Telegram Mini App (opt-in)

Off by default, and it takes three settings:

| Where | Setting |
|---|---|
| Client build | `VITE_GRAM_SHOP_IN_TELEGRAM=true` (and optionally `VITE_TELEGRAM_APP_URL=https://t.me/<bot>/<app>`, so external wallet apps send the player back into Telegram) |
| Server | `TELEGRAM_PURCHASES=true` |
| Server | `TELEGRAM_BOT_TOKEN` (from @BotFather) |

Inside Telegram every shop request carries `Telegram.WebApp.initData`. The server checks its
signature with the bot token (`src/telegram.js`) and refuses anything forged, tampered with or older
than a day, so nobody can buy as, or read the purchases of, another Telegram account. If either flag
is off the shop shows as closed in Telegram; turning `TELEGRAM_PURCHASES` off later never strands a
purchase, because the inventory stays readable.

**Know the trade-off.** Telegram's developer terms still say digital goods sold inside Mini Apps must
be paid with Telegram Stars, and that items sold elsewhere should also be buyable with Stars in the
Mini App. Plenty of TON games sell for TON anyway, and Telegram mandates TON Connect for crypto in
Mini Apps, but the written rule is there and enforcement is Telegram's call, which is why this is a
flag and not the default.

## The Telegram bot

The same server runs [@NotableFishingTerrainsBot](https://t.me/NotableFishingTerrainsBot)
(`src/bot/`), in webhook mode: Telegram POSTs updates to `/api/telegram/webhook`, which checks
the `TELEGRAM_WEBHOOK_SECRET` that Telegram sends back with each one. On start the server registers
the webhook, the commands, the bot description and the **Play** menu button itself.

- **`/start`** sends a greeting with a reply keyboard (Play · Achievements · What's new · How to play ·
  Notifications), then the game banner (`client/public/bot/welcome.jpg`) with inline buttons: Play
  (opens the Mini App), How to play, Achievements, What's new, plus Community and X when
  `TELEGRAM_COMMUNITY_URL` / `X_URL` are set. The keyboard buttons send text, never open the Mini App
  directly: a Mini App opened from a keyboard button gets no `initData`, so it could not load the
  player's cloud save.
- **Achievements.** The game decides what is earned (`client/src/data/achievements.ts`) and, inside
  Telegram, POSTs the whole earned list to `/api/achievements` with its signed initData. The server
  keeps the new ones (`achievements` table) and the bot messages the player once: one message per
  report, so a returning player with ten new ones gets a single summary. Only ids in
  `src/bot/achievements.js` are accepted (a test keeps the two lists in sync). The bot can only write
  to players who pressed `/start` or allowed it in the Mini App; the game asks once
  (`requestWriteAccess`) the first time a player earns something without having allowed it.
- **Update announcements.** `announcements.json` (newest first) feeds "What's new". An entry with
  `"broadcast": true` is sent once to every player who wants news, about three minutes after the
  deploy that adds it comes up healthy. Progress is saved per batch in `bot_broadcasts` under a lease,
  so a restart resumes and two instances never both send. Entries older than 14 days are never
  broadcast. Players turn either kind of message off with `/notifications`; a player who blocks the
  bot is skipped from then on.

Setup is in [docs/DEPLOY.md](../docs/DEPLOY.md#3-turn-on-the-telegram-bot).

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
| `TAMAMOGRAM_PROOF_DOMAINS` | no | Hostnames the game is served from, comma-separated (`fish.example,www.fish.example`). A wallet proof for **Restore from Tamamogram** must name one. Default: `PUBLIC_URL`'s host; with neither set, restoring answers 503. |
| `TAMAMOGRAM_NFT_COLLECTION` | no | The game's NFT collection on Tamamogram (`EQ...` or `0:...`). Set, a wallet restore also gives the items that wallet holds as its NFTs, and an item bought in the game as an NFT is had while the paying wallet holds it. Empty (default): no NFTs are read, and an NFT purchase is delivered as an ordinary one. |
| `TONCENTER_URL` | no | toncenter for reading those NFTs (v3 API). Default: `https://testnet.toncenter.com` with a `tm_test_` key, `https://toncenter.com` with a `tm_live_` key. |
| `TONCENTER_API_KEY` | no | toncenter API key, sent as `X-API-Key`. Without one toncenter allows about 1 request a second. |
| `DATABASE_URL` | **yes** | Postgres connection string. Set it in production. |
| `DATABASE_CA_CERT` | no | The managed database's CA certificate (PEM), to verify its TLS. |
| `DATABASE_POOL_MAX` | no | Connections the server may hold. Default 5. Lower it on a small shared cluster. |
| `DATA_FILE` | no | Without `DATABASE_URL`: the JSON file purchases go to. Default `data/shop.json`. |
| `TOKEN_PAYMENTS` | no | `true` to also take $TONFISH (Tamamo token payments; see `docs/GRAM_SHOP.md`). Default off. |
| `TOKEN_URL` | no | Where "Get TONFISH" goes. Default: $TONFISH's page on Tamamo. |
| `TELEGRAM_PURCHASES` | no | `true` to sell inside the Telegram Mini App. Default off. |
| `CATCH_BADGES` | no | `true` to award a Tamamogram badge for each legendary or mythic species a Telegram player catches (needs Tamamo 4.25 with badges on, `TAMAMO_SECRET_KEY` and `TELEGRAM_BOT_TOKEN`; see `docs/BADGES.md`). Default off. |
| `TELEGRAM_BOT_TOKEN` | **yes** | Verifies Telegram players' initData. Needed for Telegram sales, achievements, catch badges and the bot. |
| `TELEGRAM_WEBHOOK_SECRET` | **yes** | Turns the bot on (with an https `PUBLIC_URL`). Telegram echoes it on every update. |
| `TELEGRAM_COMMUNITY_URL`, `X_URL` | no | Extra buttons under the welcome message. |
| `TELEGRAM_WELCOME_IMAGE` | no | The welcome banner. Default `<PUBLIC_URL>/bot/welcome.jpg`. |
| `TELEGRAM_GAME_URL` | no | What the Play buttons open. Default `PUBLIC_URL`. |
| `ANNOUNCE_DELAY_SECONDS` | no | How long a deploy must stay up before it broadcasts. Default 180. |
| `BOT_DATA_FILE` | no | Without `DATABASE_URL`: where the bot keeps its data. Default `data/bot.json`. |
| `PORT` | no | Default 8787. |

The game itself only needs `VITE_GRAM_SHOP_API` at build time (`client/.env.example`), plus
`VITE_GRAM_SHOP_IN_TELEGRAM` to sell inside Telegram. Without `VITE_GRAM_SHOP_API` the shop is not
built in: no requests, no GRAM tab.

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
      - { key: DATABASE_URL, value: "${shop-db.DATABASE_URL}" }
      - { key: DATABASE_CA_CERT, value: "${shop-db.CA_CERT}" }
      - { key: TAMAMO_PUBLISHABLE_KEY, value: tm_test_pk_... }
      - { key: TAMAMO_SECRET_KEY, type: SECRET, value: tm_test_sk_... }
      - { key: TAMAMO_WEBHOOK_SECRET, type: SECRET, value: whsec_... }
      # only to sell inside Telegram (and VITE_GRAM_SHOP_IN_TELEGRAM=true on the static site)
      - { key: TELEGRAM_PURCHASES, value: "false" }
      - { key: TELEGRAM_BOT_TOKEN, type: SECRET, value: "123456:..." }
databases:
  - name: shop-db
    engine: PG
    production: true   # a managed cluster; a dev database is fine for testing
```

Then register `https://<your app>/api/tamamo/webhook` in the dashboard (test and live separately).

With `DATABASE_URL` set the service can run any number of instances. (Without it, App Platform's
disk is wiped on every deploy; purchases still survive because the inventory endpoint re-reads them
from Tamamo's entitlements, but use the database.) When the game gains a server-side save (Phase 2),
deliver into it straight from the webhook and drop the client-side `deliverGram` step.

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
- **Inside Telegram only on purpose.** The shop is hidden in the Mini App unless both the build and
  the server opt in (above), and the SDK refuses with `TELEGRAM_STARS_REQUIRED` unless the game
  passes `allowInsideTelegramMiniApp`. A Telegram player is who Telegram's signature says, never who
  the request claims.

More: [integration guide for agents](https://tamamogram.com/docs/ai-integration.md) ·
[webhooks](https://tamamogram.com/docs/payments/webhooks.md) ·
[API reference](https://tamamogram.com/docs/payments/api-reference.md).
