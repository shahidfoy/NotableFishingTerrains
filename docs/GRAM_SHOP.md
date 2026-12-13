# The GRAM shop: a reference integration of Tamamo Payments

Notable Fishing Terrains sells hats and a few other items for **GRAM** (TON's coin), and for less
in **$TONFISH**, the game's own token, with
[Tamamo Payments](https://tamamogram.com/docs/payments). It is written to be copied: if your game
is a browser game with a client-side save (three.js, Phaser, PixiJS, a canvas engine), on the web
or as a Telegram Mini App, this is the whole pattern end to end.

| Item | externalProductId | Price | Kind of item it demonstrates |
|---|---|---|---|
| Starter Kit | `starter_kit` | 50 earned $TONFISH | A bundle of consumables, once per player (sold for 1 GRAM before supply packs) |
| Kitsune Kasa | `kitsune_kasa` | 3 GRAM | A cosmetic you own for good (a hat) |
| Tonfish Beanie, Anglerfish Hood, Coral Crown, Samurai Kabuto | `tonfish_beanie`, `angler_hood`, `coral_crown`, `samurai_kabuto` | 2-6 GRAM | More shop-only hats |
| Hat Trunk | `hat_trunk` | 8 GRAM | Several cosmetics in one purchase (every coin-shop hat but the crown) |
| Tidecaller Rod | `tidecaller_rod` | 5 GRAM | A cosmetic upgrade to existing gear (a rod finish, looks only) |
| Dragon Scale | `dragon_scale` | 1 USD, paid in GRAM | A material bought any number of times, priced in a national currency |

Every item can also be bought in $TONFISH at a lower price (see "Paying in $TONFISH" below).
To run it, see [`server/README.md`](../server/README.md).

## The one idea

**The browser never decides that something was paid for.** It asks the shop server to start a
payment, lets the player approve it in their own wallet, and then asks the server what the player
owns. The server only believes Tamamo: a webhook signed with a secret only Tamamo and the server
know, or Tamamo's own entitlement records read with the secret key.

```
player taps "3 GRAM"
  → server creates the payment (secret key, player = Telegram account, or the id the game stores)  → { id, clientSecret }
  → @tamamo/sdk: connect TON wallet, approve one transfer
  → Tamamo verifies the transfer on chain → signed webhook → server records it once
  → game asks GET /api/shop/inventory → delivers what it has not delivered yet
```

## File map

Read them in this order.

| File | What it shows |
|---|---|
| `server/src/catalog.js` | The ids the server sells, and "one per player". Prices are set in Tamamo, not here. |
| `server/src/app.js` `/api/shop/buy` | Creating a payment for an identified player with `TamamoServer.payments.create`, an idempotency key per attempt, refusing items the player already owns. |
| `server/src/app.js` `/api/tamamo/webhook` | Raw body + `constructWebhookEvent`; 400 on a bad signature; 200 for everything verified, including events that deliver nothing. |
| `server/db/schema.sql` | The purchase ledger: one row per Tamamo event id, one per payment id. |
| `server/src/pg-ledger.js` | Idempotent recording in Postgres: claim the event id, insert the purchase, in one transaction; unique keys absorb duplicates and races. (`src/ledger.js` is the same contract over a JSON file, for local runs.) |
| `server/src/telegram.js` | Verifying a Telegram Mini App's signed `initData`, so a Telegram player is their account. |
| `server/src/wallet-proofs.js`, `app.js` `/api/shop/tamamogram/*` | Restoring purchases made on tamamogram.com: a TON Connect `ton_proof` checked by Tamamo, then that wallet's entitlements, each delivered once. |
| `server/src/tamamogram-nfts.js`, `test/tamamogram-nfts.test.js` | Items held as NFTs of the game's Tamamogram collection, read through toncenter v3: lasting items while held, contents once per NFT. `app.js` `mintTo()` and `deliverMint()`: buying such an item in the game. |
| `server/src/app.js` `inventory()` | Restoring from `tamamo.entitlements.list({ playerId })`, so a lost or late webhook never loses a purchase. |
| `server/test/shop.test.js`, `ledger.test.js` | Every rule above as a test, against a fake Tamamo API and (with `TEST_DATABASE_URL`) real Postgres. |
| `client/src/shop/GramShop.ts` | The client: lazy-loads `@tamamo/sdk` and `@tonconnect/ui`, `tamamo.getProducts()` for names and prices, `tamamo.purchase({ createPayment, onStage })`, then polls the server until the payment shows up. |
| `client/src/data/gram.ts` | externalProductId → what the item gives in the game. The only game-specific table. |
| `client/src/state/Store.ts` `deliverGram` | Applying server-listed purchases to the save exactly once per payment id. |
| `server/src/rewards.js`, `app.js` `/api/rewards` | Earning the token: daily check-ins and streaks, spending earned tokens on items, withdrawals, through Tamamo's rewards API. |
| `client/src/ui/Hud.ts` `gramHtml` | The shop tab: hats first, GRAM and $TONFISH prices side by side, player-friendly stage text, error messages from `error.playerMessage`, "Owned" from the server. |

## Decisions, and why

**A server, even though the game has none yet.** Creating a payment needs the secret key, and
deciding that a payment was made needs the webhook secret. Neither can be in a browser. The server
here is the smallest thing that can hold them: three routes and a webhook, no framework.

**Payments created server-side, not with the publishable key.** The SDK can create payments from the
client, but then `playerId` is whatever the browser claims. Created on the server, the player id
comes from the server's own session, so the webhook says truthfully who paid.

**The Telegram account as the player, in Telegram.** Inside the Mini App every shop request carries
`Telegram.WebApp.initData`, which Telegram signs with a key derived from the bot token. The server
checks the signature and freshness and uses `tg_<user id>`, so purchases are stored against the
Telegram account and follow it to every device; a forged or stale initData gets a 401, never a
fallback identity.

**An anonymous cookie as the player, on the web.** The web version has no accounts, so the server
issues a random id on first contact: in an `HttpOnly`, `SameSite=Lax` cookie, and in the inventory
response, which the game keeps in `localStorage` beside its save and sends back as `X-Player-Id`.
The header is what counts when the game is embedded on another site (it runs in an iframe on
Tamamo): browsers do not send the cookie from a cross-site frame, so with the cookie alone every
request was a new player, and a purchase was recorded for an id the game never asked about again.
Swap `player()` in `app.js` for your real login and every purchase follows the player to any device.

**Postgres for the record of purchases.** Two tables with unique keys on event id and payment id do
all the deduplication, so any number of server instances can take webhooks at once, and nothing is
lost when a host replaces its disk. Tamamo's entitlements remain the backstop either way.

**One origin for the game and the shop.** The game is served statically and the server is mounted
on `/api` of the same domain (Vite's proxy in development, an App Platform route in production). No
CORS, and the cookie is first-party.

**Delivery into a client-side save.** In Phase 1 the save lives in the browser, so the server can
only say "this player paid for these payments". The game applies each payment id to the save once
(`data.gram`). A fresh save gets its purchases back, and syncing twice never doubles a crate. When
the save moves server-side (Phase 2), the webhook writes into it directly and this step disappears.
Until then the save can be edited like any local save; what the payment flow guarantees is that no
one receives a GRAM item without paying, and that everyone who paid receives it.

**Prices from Tamamo.** The shop lists `tamamo.getProducts()` filtered to the ids this build can
deliver. Change a price in the dashboard and every player sees it; the client never sends a price.

**Almost nothing pay-to-win.** Cosmetics, one early crate of common materials, and dragon scales one
at a time. Coins and pearls stay drop-only, and the rod finish changes how the rod looks, never how
it fishes. Dragon scales are the deliberate exception to `ARCHITECTURE.md`'s drop-only rule: the top
rung of a gear ladder still needs pearls too, so a scale shortens the climb without buying it.

**A price in dollars.** The Dragon Scale is priced at 1 USD (`fiatPrice` + `fiatCurrency`, from
`@tamamo/sdk` 1.1.0, and the Tamamo deployment must enable fiat pricing). The player still pays
GRAM: Tamamo converts the price at the market rate when the payment is created and keeps that
amount, so the webhook and the ledger work exactly as for GRAM prices. If no fresh rate exists,
creating the payment fails with `PRICE_UNAVAILABLE`, which the server passes on as a 503 and the
shop shows as "try again shortly"; nothing is charged. The shop's button shows the dollar price.

**Switch wallet.** The shop shows which wallet will pay and a **Switch wallet** button, which calls
`tonConnectUI.disconnect()`. TON Connect remembers a session in the browser, and a wallet can forget
it on its side (common with Telegram Wallet); the approval request then goes nowhere and the player
waits on "Confirm the transaction" forever. Disconnecting ends that wait and the next purchase opens
the wallet picker. The abandoned payment stays open, so a late approval in the old wallet still
delivers. `@tamamo/sdk` 1.2.0 also gives up on its own after 3 minutes (`WALLET_NO_RESPONSE`).

**One open payment per item.** Every payment the server creates becomes a request the player's
wallet may still be holding, and a player who approves two of them pays twice. On a phone, and above
all in the Telegram Mini App, the page often reloads on the way back from the wallet app, and the
player taps the price again. So `POST /api/shop/buy` remembers the latest payment per player and item
(`open_payments`: its id and idempotency key, never its secret) and, while it still waits for the
wallet with time left to approve, hands the retry that same payment - Tamamo returns it, client
secret included, for the same idempotency key. One signed and landing answers `409
PAYMENT_IN_PROGRESS`, and the shop waits for it instead of asking the wallet again. Two buys for one item
at the same moment (a double tap, two tabs) are handled one after the other, so the second reuses
the first's payment; and the shop claims a purchase on the tap itself, before it loads anything, so
a second tap while it loads does nothing. If a one-of-a-kind
item is ever paid for twice anyway, both payments are recorded and the server logs `REFUND NEEDED`;
Tamamo records a second transfer for one payment (`payment.extra_transfer` in its dashboard). Either
way the money is in the game wallet, and the refund comes from there.

**A closed "confirm" sheet is not a failed payment.** On Android, TON Connect closes its "confirm in
your wallet" sheet on any back navigation, which in Telegram for Android includes coming back from
the wallet app, and on a tap outside it. `sendTransaction` then throws "Transaction was not sent",
but the request is already in the wallet, and the player has often just approved it. The shop used
to say "Nothing was charged", the player tapped again, approved the reused payment a second time,
and paid twice (`payment.extra_transfer` in Tamamo). Now the shop turns off TON Connect's Android
back handler (`enableAndroidBackHandler: false`). `@tamamo/sdk` 1.3.0 also keeps watching for the
transfer for 2 minutes whenever the wallet flow ends after the request was sent. It only ends with
`WALLET_PENDING` ("please don't pay again") if nothing arrives, and it won't send the same payment
to the wallet again within that window, even after a reload.

**When a purchase fails in the browser.** Neither server sees a wallet that never answers or a
request the wallet refuses, so the shop posts each failure to `POST /api/shop/report` and the server
logs it on one line: `Purchase failed in the browser: <player> <item> at <step> -> <code>: <message> |
payment … | wallet … | ton-connect … | <platform>`. `ton-connect` is what TON Connect itself last
reported (its `ton-connect-ui-*` window events), which is often more specific than the error thrown.
No secrets or addresses are sent; reports are rate-limited per player. Every buy also logs whether it
created a payment, reused the open one, or is still waiting on a signed one.

**Repeatable items.** `once: false` in `catalog.js` lets the server create a payment for an item the
player already bought, and `repeat: true` in `data/gram.ts` keeps the shop from showing it as
"Owned". Each payment id is still delivered exactly once, so every payment is exactly one scale.

**Inside Telegram only when you opt in.** Telegram's developer terms say digital goods sold inside a
Mini App must be paid with Telegram Stars (and that anything sold elsewhere should also be buyable
with Stars there). Many TON games sell for TON in their Mini Apps regardless, so this is a choice for
the game's owner, made with two flags: `VITE_GRAM_SHOP_IN_TELEGRAM` in the build and
`TELEGRAM_PURCHASES` on the server. With either off, the GRAM tab, the shop-only hats and every shop
request are absent in Telegram; with both on, the game passes `allowInsideTelegramMiniApp` to the
SDK, which otherwise refuses with `TELEGRAM_STARS_REQUIRED`.

**Paying in $TONFISH.** Tamamo 4.0 lets a project sell for its own token as well as GRAM, at a
second price per product. The shop shows both buttons, the token's marked "Best price", plus a
"Get TONFISH" button that opens the token's Tamamo page (the game sells items, never the token
itself). The server passes `currency: "JETTON"` to `payments.create`; the SDK (1.4.0 and up) builds
the token transfer once the wallet is connected, after checking the wallet holds enough, so a
player short of tokens is told before paying any gas. Delivery is unchanged: the same webhook, the
same inventory. Switching an open purchase between GRAM and the token cancels the open payment
first, so a wallet still holding the old request can never charge twice. To turn it on:

1. In Tamamo, link $TONFISH to the project as its token and accept it for the key's mode
   (Payments > Settings > Your token). The deploy needs `TAMAMO_PAYMENTS_JETTONS_ENABLED=true`.
2. Give each product a token price, in the dashboard or with
   `TOKEN_PER_GRAM=<tokens per GRAM> npm run setup-products` (25% under the GRAM price by default,
   `TOKEN_DISCOUNT` to change it, `TOKEN_REPRICE=true` to redo existing prices, and
   `TOKEN_DECIMALS=9` to send base units before step 1 is done). Prices are rounded down to three
   significant figures, and the shop shows them with thousands separators (4,250,000 TONFISH).
3. `TOKEN_PAYMENTS=true` on the server, and a client built with `@tamamo/sdk` 1.4.0 or later.
   With an older SDK, or no token price on an item, the shop simply shows GRAM only.

The player still needs a little GRAM for the network fee (0.05 per transfer attached, most of it
refunded).

**A shop sheet that does not fight the finger.** Sheets with live numbers redraw twice a second.
They used to be rebuilt wholesale, which replaced the scrolling list mid-swipe (the swipe stopped)
and the button being pressed (the tap was lost). `Hud.renderSheet` now swaps only the rows whose
HTML changed, the shop tabs stay pinned while the list scrolls, and the purchase panel is pinned
to the bottom of the sheet, so it is visible whichever item was tapped.

**Sign in with Telegram, in the browser.** In the Mini App a player is their Telegram account; in a
browser they used to be an anonymous id in this browser only. Now the shop offers **Sign in with
Telegram** wherever the bot runs. Telegram's Login Widget needs a popup, which Tamamo's sandboxed
player never allows, so the game's own bot does the proving (`server/src/auth.js`): the browser gets
a `t.me/<bot>?start=login_<nonce>` link and a 4-digit code, the bot asks the player to confirm and
shows the same code (so a link somebody else sent cannot sign *their* browser in as you), and the
browser, polling, receives a signed session for `tg_<id>` - the same id the Mini App uses. The
browser's old anonymous id is linked to it, so what it bought before comes along (purchases stay
recorded under the id that paid; inventory merges them). The nonce is stored only as a hash, expires
in ten minutes, is approved by the first Telegram account that taps Yes and is collected once, by
the browser that started it. Sessions last 90 days and are signed with a key derived from the bot
token. Buying while signed in is a web purchase: `TELEGRAM_PURCHASES` governs only the Mini App.

**Earning $TONFISH by playing.** The game's rewards come from its Tamamo rewards pool (Tamamo 4.1,
`docs/rewards-architecture.md` in Tamamo): a wallet of $TONFISH the developer holds and anyone can top
up from the game's Tamamo page. Tamamo keeps the ledger, the caps and the withdrawal queue; this server
only says who earned what (`server/src/rewards.js`, a thin client over `/api/v1/rewards`). Players:

- **Check in daily.** `POST /api/rewards/checkin` pays the streak day's amount from `REWARD_DAILY`
  (tokens, one per day of the streak, the last repeating; a missed UTC day resets it). The credit's
  reference is `checkin:<player>:<day>`, so a double tap or two tabs credit once; the day is recorded
  only after Tamamo agreed, so a refusal (pool empty, a cap reached) leaves today open to try again.
- **Spend it in the shop.** Items with a token price get a **Use … earned** button once the balance
  covers it. Tamamo takes the product's token price; the item is then delivered like a purchase
  (`reward:<reference>` in the ledger). A one-of-a-kind item's reference is `spend:<player>:<item>`,
  so however it is retried it is paid once.
- **Buy supply packs.** Wood, fiber, scrap, rope, metal and seed bags (`earnedOnly` in
  `server/src/catalog.js`) are sold for earned tokens only, at a fixed `priceTokens` (100 $TONFISH for
  100 wood, and so on), as often as the player likes; each tap's reference is
  `spend:<player>:<item>:<attempt>`. A spend moves nothing on chain: the tokens stay in the pool wallet
  for other players to earn, with no wallet prompt and no network fee. Paying for a pack from a wallet
  would make no sense, because the ~0.05 GRAM of gas a jetton transfer needs would cost about 100 times
  more than the pack. So `/api/shop/buy` refuses packs (`EARNED_ONLY`), and their GRAM price in Tamamo,
  which every product needs, is only nominal. The server creates any pack missing from Tamamo, with
  its token price, when it starts (`src/products.js`; `AUTO_SUPPLY_PACKS=false` skips it). A price
  changed in the dashboard, or a pack archived there, is left alone.
- **Add $TONFISH from a wallet (top-ups).** The rewards panel offers `REWARD_TOPUPS` (default
  `1000,5000,25000`; `off` turns it off) whenever Tamamo (4.2+) allows top-ups.
  - **How it flows:** `POST /api/rewards/topup` asks Tamamo for a transfer from the player's own wallet straight into the pool wallet, carrying a one-time code. The wallet signs it, and the game polls `GET /api/rewards/topup?id=` until Tamamo has read the transfer arriving on chain and credited it. Nothing a client says is credited.
  - **What players can buy with it:** packs and items, like earned tokens.
  - **Why only the configured amounts:** each top-up is one wallet transaction with its own network fee (about 0.05 GRAM attached, most of it returned). A modified client can't ask for dust.
- **Withdraw.** The whole balance, to the connected TON wallet (no address to mistype). The developer
  pays it from the pool wallet in the Tamamo dashboard after the pool's delay.

So nobody misses it, the earned balance sits with the resources (tap it for the shop), and once a
day a pop-up offers the day's reward a few seconds after launch - claimable right there - or, to a
signed-out browser player, invites them to sign in (with "don't remind me"). It never covers an open
sheet, a fight or sailing, so a new player sees "How to play" first.

Only Telegram players earn - in the Mini App, or signed in with Telegram in a browser. An anonymous
browser id costs nothing to make, so it could farm check-ins by the thousand; a Telegram account is
the one identity the server can check. Abuse limits live in Tamamo (per-player and whole-pool daily
caps, a smallest withdrawal, the withdrawal delay) and every credit must be covered by what the pool
wallet holds. To turn it on: deploy Tamamo with `TAMAMO_REWARDS_ENABLED=true`, set the pool up in
Payments > Rewards and fund it, then `REWARDS=true` here.

**Bought on Tamamogram.** Players can also buy the game's items on its project page on
tamamogram.com, outside the game. Such a purchase is an ordinary Tamamo payment (same webhook, same
entitlement), so the only question is which player it belongs to. It reaches the game in one of two
ways:

1. **Automatically, by Telegram account.** In the Tamamo payments dashboard, set the project's
   "Player id for Tamamogram purchases" to `tg_{telegramId}`. A buyer signed in to tamamogram.com with
   Telegram then pays as `tg_<their id>`, the very id the Mini App and Sign in with Telegram use, and
   `inventory()` delivers it from `entitlements.list({ playerId })` like any other purchase. No code.
2. **Restore with the wallet that paid.** For a buyer whose Telegram account differs from the one
   they play with, who plays as an anonymous browser player, or who bought before the dashboard
   setting existed, the shop has **Bought on Tamamogram? Restore**. The server asks Tamamo for a
   single-use challenge (`POST /api/shop/tamamogram/challenge`); the game reconnects TON Connect with
   a `ton_proof` over it; `POST /api/shop/tamamogram/restore` has Tamamo check the proof
   (`/api/v1/wallet-proofs/verify`, which also checks the proof was made for this game's domain) and
   reads `GET /api/v1/entitlements?wallet=` for the address Tamamo proved, never one the browser
   claims. Each Tamamogram purchase then goes to the player who restored it, through
   `ledger.restore(entitlement, playerId)`. The ledger keys on the payment id, so a purchase already
   delivered to anyone, by webhook, backstop or an earlier restore, is never delivered again; a
   purchase made *in the game* with that wallet stays with the player who made it. The domains a
   proof may name are `TAMAMOGRAM_PROOF_DOMAINS` (comma-separated), else `PUBLIC_URL`'s host (the url
   wallets sign for, from the TON Connect manifest); with neither the server refuses to restore
   rather than accept a proof made for any site. Restoring follows the same switches as buying,
   `TELEGRAM_PURCHASES` included, and is rate-limited per player. These Tamamo endpoints are newer
   than `@tamamo/sdk`, so `server/src/wallet-proofs.js` calls them directly with the secret key.

**Held as NFTs.** In the Tamamo payments dashboard the creator can have an item mint as an NFT of
the game's own collection when it is bought, on Tamamogram or in the game; the NFT can then be
resold on Tamamogram. For
the game, holding the NFT is owning the item. Set `TAMAMOGRAM_NFT_COLLECTION` to the collection's
address (from the dashboard) to turn this on; empty, the game reads no NFTs. When a player restores
with a proved wallet (above), `server/src/tamamogram-nfts.js` also lists what that wallet holds in
the collection through toncenter v3 (`GET /api/v3/nft/items?owner_address=&collection_address=`,
`TONCENTER_URL`, by default the public toncenter for the secret key's network, and
`TONCENTER_API_KEY`). Tamamo names each NFT's content `<productId>.json`, so the file name gives the
item: the game's id, or Tamamo's `prod_` id looked up in the product list; failing that, the metadata
JSON (only from Tamamo's own host) is matched on its attributes, then its name. An NFT that matches
no item is logged and ignored. What happens next depends on the item (`lasting` in
`server/src/catalog.js`):

- **Lasting items** (the hats, the Tidecaller Rod, the Hat Trunk: what the player keeps) are the
  player's *while the wallet holds the NFT*. They are not purchases: each NFT is one row of
  `nft_holdings` (one player at a time; whoever proves the wallet holding it now takes it over), and
  `GET /api/shop/inventory` lists it with `heldAsNft: true` and the id `nft:<address>`. Every
  inventory read checks the wallets behind such rows again, at most once a minute each; an NFT gone
  from its wallet (sold, listed for sale, sent on) is looked up on its own before the row goes, so a
  patchy indexer answer takes nothing, and when the chain cannot be read nothing changes. The game
  then takes back exactly the hats and finishes that grant added (`Store.deliverGram`), unless the
  inventory still lists the same item another way, such as a purchase in the game. Listing an NFT
  for sale moves it into the sale contract, so the item is away while it is listed; after cancelling,
  restore again.
- **Contents** (the dragon scale, the supply packs and the Starter Kit: materials and seeds, used up
  once delivered) are handed out **once per NFT, ever**: a purchase keyed `nft:<address>`, so the
  first player to restore that NFT gets them and its later owners get nothing (the restore answer
  lists such NFTs under `claimedBefore`). We chose this over "once per owner" because otherwise
  passing one NFT between wallets would mint materials without limit; a buyer on the marketplace is
  buying the collectible, not a second crate.

A payment that minted an NFT also confirms like any payment. When Tamamo marks it (`nft` on the
webhook event or the entitlement: `{ collection, buyer }`) and `TAMAMOGRAM_NFT_COLLECTION` is set,
the game records the event but never delivers the payment as a purchase (`held_as_nft`): the NFT is
the item, and a purchase would stay with the buyer after they sell it. What the buyer gets instead is
the NFT itself, below. Without the setting the payment is delivered as a normal purchase, so the
buyer still gets what they paid for (and keeps it if they sell the NFT). If a restore cannot read the
chain, purchases are still delivered and the answer says `nftUnavailable: true`. Turning the setting
off hides NFT-held items in the game until it is on again (the rows stay).

**Buying an NFT item in the game.** Once the creator marks a product "Mint as NFT" (and the
project's collection is active), Tamamo changes how its payments are paid: the GRAM goes to the
collection in one message that carries a mint voucher Tamamo signs for *the wallet that pays*, and
the collection mints the NFT to that wallet and forwards the developer's share and Tamamo's fee with
the payment's comment, so the payment confirms exactly as before. The voucher needs the wallet, so
such a payment has no `transactionRequest` until the wallet is fixed on it with
`POST /api/v1/payments/{id}/transaction {wallet}`. The game does that on the server:

1. The shop sees `mintAsNft` on the product (Tamamo's product list) and shows "NFT · minted to the
   wallet you pay with". The player taps the GRAM price; the shop connects a wallet first if none is.
2. `POST /api/shop/buy {productId, wallet}` creates the payment as always, and when Tamamo answers
   with `nft` on it, `mintTo()` fixes `wallet` as its buyer (`tamamo.payments.transaction`) before
   handing back `{ id, clientSecret, mintsNft: true }`. Without a wallet it answers `409
   WALLET_REQUIRED`; if Tamamo will not mint (`NFT_DISABLED`), the payment is cancelled and the player
   told. A retry with the same wallet pays the same payment; with another wallet, the old payment
   (whose voucher only that first wallet can use) is cancelled and a new one made.
3. `tamamo.purchase()` then finds the payment's `transactionRequest` (the price plus 0.1 GRAM for the
   mint, whose unused part comes back) and the player approves it like any purchase. Should the
   connected wallet change in between, the shop stops before the request reaches it.
4. Confirmation arrives as before (webhook, entitlement). `deliverMint()` then looks in the buyer's
   wallet for the NFT (toncenter, the indexer a few seconds behind; the inventory asks again on
   every read), links it to the payment once (`nft_mints`: one NFT per payment, one payment per NFT;
   of several NFTs of the item, the newest not linked to another payment) and gives it to the player
   exactly as a restore would: a lasting item held while that wallet holds the NFT, contents once
   for that NFT. The inventory marks it `mintedBy: <payment id>`, which is how the shop sees the
   purchase it watched confirm arrive under the NFT's id. The webhook starts the same lookup in the
   background, so it answers well within Tamamo's timeout.

So a player never proves a wallet for what they bought in the game: paying from it was the proof.
After that the NFT is like any other: sold or sent on, the item leaves at the next check; whoever
holds it next restores that wallet. A purchase on Tamamogram made under the player's own id (the
`tg_{telegramId}` format) is linked the same way.

What does not mint, by Tamamo's rules: paying with $TONFISH from the wallet (Tamamo refuses the token
for a minted item, so the shop shows only the GRAM price there) and paying with earned $TONFISH
(Tamamo Rewards spends; the player gets the ordinary item, theirs for good). This game has no
Telegram Stars checkout; in the Mini App it sells with the wallet like the web, so Telegram players
mint the same way when `TELEGRAM_PURCHASES` is on.

**For the player:** tap the GRAM price of an item marked NFT, connect the wallet to pay with (the
NFT goes there), approve one transaction, and the item arrives a few seconds after the payment
confirms. It stays while that wallet holds the NFT; to sell it, list it on tamamogram.com/nfts (the
item leaves while it is listed). Bought one on Tamamogram, or from another player? **Restore** with
the wallet holding it.

**Off unless configured.** Without `VITE_GRAM_SHOP_API` at build time the game is exactly the static
site it was: the SDK and TON Connect sit in lazy chunks that are never fetched.

## Adapting it to your game

1. Copy `server/` and replace `catalog.js` with your items. Run `npm run setup-products` once.
   A picture at `demo/gram_shop/<externalProductId>.png` (PNG or JPEG, at least 64 x 64, up to
   10 MB) is uploaded to each product the script creates; for an existing product, upload it in the
   dashboard or with `tamamo.products.setImage`.
2. Replace `player()` in `app.js` with your authentication, if you have one.
3. Point `DATABASE_URL` at your Postgres (or port `PgLedger` to your database: two tables, unique
   keys on event id and payment id).
4. Copy `client/src/shop/GramShop.ts` as is; write your own `data/gram.ts` and a `deliverGram` that
   applies an item to your save, once per payment id.
5. Draw `GramShop.view` in your UI: the product list, `busy.text` while a purchase runs, and
   `Owned` for what the server lists.
6. Register `<your origin>/api/tamamo/webhook` in the dashboard, and test with test keys,
   **Simulate → Confirm**, and a testnet wallet before switching to live keys.

The full rules for integrations are in Tamamo's
[guide for AI coding agents](https://tamamogram.com/docs/ai-integration.md), which applies just as
well to people.
