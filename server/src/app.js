import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { TamamoServer, TamamoError, constructWebhookEvent } from '@tamamo/sdk/server';
import { CATALOG, isItem } from './catalog.js';
import { FileLedger } from './ledger.js';
import { PgLedger, pgOptions } from './pg-ledger.js';
import { telegramUser, telegramUserId } from './telegram.js';
import { isAchievement } from './bot/achievements.js';
import { loadAnnouncements } from './bot/announcements.js';
import { TelegramApi } from './bot/api.js';
import { Bot } from './bot/bot.js';
import { FileBotStore, PgBotStore } from './bot/store.js';

/**
 * The GRAM shop backend. Plain node:http, so there is nothing to read but the payment flow:
 *
 *   GET  /api/shop/config                    what the browser may know (publishable key, manifest URL)
 *   GET  /api/shop/tonconnect-manifest.json  the TON Connect manifest wallets fetch
 *   GET  /api/shop/inventory                 what this player has paid for - the game delivers from this
 *   POST /api/shop/buy                       create a Tamamo payment for this player (secret key), or
 *                                            hand back the one a retried purchase is still paying;
 *                                            in GRAM, or in the game's token ($TONFISH) with
 *                                            {currency: "JETTON"} when TOKEN_PAYMENTS=true
 *   POST /api/shop/report                    the game says why a purchase failed in the player's browser
 *   POST /api/tamamo/webhook                 verify the signature, record the purchase exactly once
 *
 * and the Telegram bot (src/bot/), when TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET are set:
 *
 *   POST /api/telegram/webhook               updates from Telegram (checked against the secret token)
 *   POST /api/achievements                   the game reports what this Telegram player has earned;
 *                                            new ones are recorded and the bot messages the player
 *   GET  /api/health                         for the host's health check
 *
 * Everything sits under /api so the game's static host can route that prefix here and serve the
 * game itself, keeping one origin (and so a plain first-party cookie) for both.
 */
/** A web player's id: the cookie's value, or the X-Player-Id header the game sends back. */
const PLAYER_ID = /^p_[A-Za-z0-9_-]{22}$/;
/** How long past expiresAt Tamamo still looks for its transfer (TAMAMO_PAYMENTS_EXPIRY_GRACE). */
const PAYMENT_GRACE_MS = 2 * 60 * 1000;
/** Too little time left to open a wallet and approve: start a new payment instead of reusing it. */
const REUSE_MIN_LEFT_MS = 45 * 1000;

export function createApp(env = process.env, options = {}) {
  const config = {
    secretKey: env.TAMAMO_SECRET_KEY ?? '',
    webhookSecret: env.TAMAMO_WEBHOOK_SECRET ?? '',
    publishableKey: env.TAMAMO_PUBLISHABLE_KEY ?? '',
    projectId: env.TAMAMO_PROJECT_ID ?? '',
    apiBaseUrl: env.TAMAMO_API_URL || 'https://tamamogram.com',
    publicUrl: (env.PUBLIC_URL || 'http://localhost:5173').replace(/\/$/, ''),
    iconUrl: env.TONCONNECT_ICON_URL || 'https://tamamogram.com/tamamo-icon-512.png',
    // Selling inside the Telegram Mini App: off unless TELEGRAM_PURCHASES=true, and it needs the bot
    // token, which is how the server checks who a Telegram player is.
    botToken: env.TELEGRAM_BOT_TOKEN ?? '',
    telegramPurchases: env.TELEGRAM_PURCHASES === 'true',
    // The bot also needs a secret Telegram sends back with every update (so nobody else can post
    // fake ones) and an https game URL (Telegram only opens Mini Apps over https).
    telegramWebhookSecret: env.TELEGRAM_WEBHOOK_SECRET ?? '',
    // Paying in the game's own token ($TONFISH, Tamamo 4.0 jetton payments): off unless
    // TOKEN_PAYMENTS=true, and Tamamo must accept the token for the key's mode too (Payments >
    // Settings > Your token). TOKEN_URL is where the shop sends players who have none.
    tokenPayments: env.TOKEN_PAYMENTS === 'true',
    tokenUrl: env.TOKEN_URL || 'https://tamamogram.com/token/EQDvZinjs0In-011JT-cg2K12XzgZU3s-KphV1X7XyzmgWma',
  };
  const secure = config.publicUrl.startsWith('https://');
  // Postgres when DATABASE_URL is set (production); otherwise a JSON file, for local development.
  const ledger = options.ledger
    ?? (env.DATABASE_URL ? new PgLedger(pgOptions(env)) : new FileLedger(env.DATA_FILE || 'data/shop.json'));
  const tamamo = config.secretKey
    ? new TamamoServer({ secretKey: config.secretKey, apiBaseUrl: config.apiBaseUrl, fetch: options.fetch })
    : null;
  const log = options.log ?? console;
  // What the bot remembers lives next to the purchases: Postgres in production, a JSON file locally.
  // Achievements are recorded whenever the bot token is set (it is how a player is verified);
  // messaging them also needs the webhook secret and an https URL (createBot).
  const botStore = !config.botToken ? null : options.botStore
    ?? (ledger instanceof PgLedger ? new PgBotStore(ledger) : new FileBotStore(env.BOT_DATA_FILE || 'data/bot.json'));
  const bot = botStore ? createBot(env, config, botStore, options, log) : null;

  /**
   * Who is buying, or null when the request claims an identity it cannot prove (answer 401).
   *
   * Tamamo only needs a stable id it can hand back in the webhook. Inside Telegram that is the
   * player's Telegram account, proven by the Mini App's signed initData, so purchases follow them
   * to every device. On the web the game has no accounts yet, so a player is an anonymous id in an
   * HttpOnly cookie, issued on first contact. A game with real sign-in passes its own user id here
   * instead, and gets restore-on-any-device for free from the entitlements call below.
   */
  function player(req, res) {
    const initData = req.headers['x-telegram-init-data'];
    if (initData) {
      const id = telegramUserId(String(initData), config.botToken);
      return id === null ? null : `tg_${id}`;
    }
    // The game keeps the id beside its save and sends it back: inside the Tamamo iframe the cookie
    // below never comes back (a cross-site frame), so it alone made every request a new player.
    // The id is the same unguessable bearer value as the cookie, and a cross-site page cannot send a
    // custom header without a CORS preflight this server never answers.
    const sent = req.headers['x-player-id'];
    if (typeof sent === 'string' && PLAYER_ID.test(sent)) return sent;
    const existing = cookie(req, 'nft_player');
    if (existing && PLAYER_ID.test(existing)) return existing;
    const id = `p_${randomBytes(16).toString('base64url')}`;
    res.setHeader('Set-Cookie',
      `nft_player=${id}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`);
    return id;
  }

  /**
   * The webhook is the delivery path; Tamamo's entitlements are the backstop. Merging them here
   * means a purchase is never lost to a webhook that is misconfigured, still retrying, or that
   * landed on a disk the host has since wiped. Best effort: if Tamamo is unreachable the ledger
   * alone answers.
   */
  async function inventory(playerId) {
    if (tamamo) {
      try {
        for (const entitlement of await tamamo.entitlements.list({ playerId })) {
          if (await ledger.restore(entitlement)) {
            log.info(`Delivered ${entitlement.paymentId} (${entitlement.externalProductId}) from Tamamo's entitlements; the webhook has not arrived yet`);
            await warnIfPaidTwice(playerId, entitlement.externalProductId);
          }
        }
      } catch (error) {
        log.warn(`Could not read entitlements, answering from the ledger: ${error.message}`);
      }
    }
    return ledger.grantsFor(playerId);
  }

  /**
   * A one-of-a-kind item paid for twice: two payments, each with the player's approval, both
   * confirmed. Every payment is recorded (the money was paid), but only one can be delivered, so the
   * other is owed back. Tamamo never holds the money; whoever owns the game wallet refunds it.
   */
  async function warnIfPaidTwice(playerId, item) {
    if (!CATALOG[item]?.once) return;
    const paid = (await ledger.grantsFor(playerId)).filter((g) => g.item === item);
    if (paid.length > 1) {
      log.error(`REFUND NEEDED: ${playerId} paid ${paid.length} times for ${item}, which they can own once: `
        + `${paid.map((g) => g.paymentId).join(', ')}. Keep the first, refund the rest from the game wallet.`);
    }
  }

  /**
   * Waits for any buy already running for this key, then holds it; call the result to let the next
   * one in. In-process: enough for one shop instance, which is how it is deployed.
   */
  const buyLocks = new Map();
  async function buyLock(key) {
    const before = buyLocks.get(key) ?? Promise.resolve();
    let release;
    const mine = new Promise((resolve) => { release = resolve; });
    const chained = before.then(() => mine);
    buyLocks.set(key, chained);
    await before;
    return () => {
      release();
      if (buyLocks.get(key) === chained) buyLocks.delete(key);
    };
  }

  /** At most 20 failure reports per player per 10 minutes, so a looping client cannot flood the log. */
  const reports = new Map();
  function reportAllowed(playerId) {
    const now = Date.now();
    const recent = (reports.get(playerId) ?? []).filter((t) => now - t < 10 * 60_000);
    if (recent.length >= 20) return false;
    recent.push(now);
    reports.set(playerId, recent);
    if (reports.size > 10_000) reports.delete(reports.keys().next().value); // forget the oldest player
    return true;
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://local');
    try {
      // ---- Tamamo webhook: raw body, verify, record once ------------------------------------
      if (req.method === 'POST' && url.pathname === '/api/tamamo/webhook') {
        const raw = await readBody(req); // the RAW body: re-serialised JSON would not match the signature
        let event;
        try {
          event = constructWebhookEvent(raw, req.headers['tamamo-signature'], config.webhookSecret);
        } catch (error) {
          log.warn(`Rejected webhook: ${error.message}`);
          return send(res, 400, { error: 'invalid signature' });
        }
        // If the ledger throws (database down), the 500 below makes Tamamo retry the delivery later.
        const outcome = await ledger.applyEvent(event);
        // duplicate_payment: this payment is already recorded (usually from Tamamo's entitlements, a
        // moment before its webhook). One payment, one charge - not a second purchase.
        log.info(`Webhook ${event.id} ${event.event} ${event.paymentId ?? ''} -> ${outcome}`
          + (outcome === 'duplicate_payment' ? ' (already delivered; not a second charge)' : ''));
        if (outcome === 'granted') await warnIfPaidTwice(event.playerId, event.externalProductId);
        if (outcome === 'unknown_product' || outcome === 'no_player') {
          // Paid, but not deliverable by this build. Still answer 200 (a retry cannot fix it), and
          // shout: someone created a product the game does not know, or a payment without a player.
          log.error(`Payment ${event.paymentId} for "${event.externalProductId}" was confirmed but not delivered (${outcome})`);
        }
        return send(res, 200, { received: true, outcome });
      }

      // ---- Telegram bot: updates from Telegram ------------------------------------------------
      if (req.method === 'POST' && url.pathname === '/api/telegram/webhook') {
        if (!bot) return send(res, 404, { error: 'NOT_FOUND' });
        if (!sameSecret(req.headers['x-telegram-bot-api-secret-token'], config.telegramWebhookSecret)) {
          log.warn('Rejected a Telegram update without the right secret token');
          return send(res, 401, { error: 'invalid secret' });
        }
        let update;
        try {
          update = JSON.parse(await readBody(req));
        } catch {
          return send(res, 400, { error: 'INVALID_REQUEST' });
        }
        // 200 once it is genuine, even if handling failed: Telegram would redeliver it forever.
        try {
          await bot.handleUpdate(update);
        } catch (error) {
          log.error(`Telegram update ${update?.update_id} failed: ${error.message}`);
        }
        return send(res, 200, { ok: true });
      }

      // ---- Achievements: the game says what this Telegram player has earned --------------------
      if (req.method === 'POST' && url.pathname === '/api/achievements') {
        if (!botStore) return send(res, 503, { error: 'BOT_NOT_CONFIGURED', message: 'TELEGRAM_BOT_TOKEN is not set on the server' });
        if (!String(req.headers['content-type']).startsWith('application/json')) {
          return send(res, 415, { error: 'INVALID_REQUEST', message: 'Send JSON' });
        }
        // Telegram players only: the bot can only ever message a Telegram account.
        const user = telegramUser(String(req.headers['x-telegram-init-data'] ?? ''), config.botToken);
        if (!user) return send(res, 401, { error: 'AUTHENTICATION_REQUIRED', message: 'Telegram sign-in could not be verified' });
        let body;
        try {
          body = JSON.parse((await readBody(req)) || '{}');
        } catch {
          return send(res, 400, { error: 'INVALID_REQUEST', message: 'Body is not JSON' });
        }
        // Only ids the bot has words for; the rules live in the game (Phase 1 trusts the client's save).
        const earned = Array.isArray(body.earned) ? body.earned.filter(isAchievement).slice(0, 100) : [];
        // initData says whether they allowed messages when the game opened; `writeAccess` is the game
        // saying they have just granted it (requestWriteAccess). Either way it only reaches their own chat.
        await botStore.upsertUser({
          id: user.id, firstName: user.firstName, languageCode: user.languageCode,
          canWrite: user.allowsWriteToPm || body.writeAccess === true || undefined,
        });
        const fresh = await botStore.recordAchievements(`tg_${user.id}`, earned);
        let notified = false;
        if (fresh.length && bot) {
          try {
            notified = await bot.notifyAchievements(user.id, fresh);
          } catch (error) {
            log.warn(`Could not message ${user.id} about ${fresh.join(', ')}: ${error.message}`);
          }
        }
        return send(res, 200, { recorded: fresh, notified });
      }

      if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true });

      if (req.method === 'GET' && url.pathname === '/api/shop/config') {
        // Only values that are safe in a browser. Never the secret key or the webhook secret.
        return send(res, 200, {
          // all three keys, or a purchase could be paid and then wait on the entitlement backstop
          enabled: Boolean(tamamo && config.publishableKey && config.webhookSecret),
          publishableKey: config.publishableKey,
          projectId: config.projectId,
          apiBaseUrl: config.apiBaseUrl,
          manifestUrl: `${config.publicUrl}/api/shop/tonconnect-manifest.json`,
          // whether this server sells to Telegram players; without it the Mini App keeps the shop closed
          telegram: config.telegramPurchases && Boolean(config.botToken),
          items: Object.keys(CATALOG),
          // whether to offer the token price at all; which token and what it costs come from Tamamo
          token: config.tokenPayments ? { url: config.tokenUrl } : null,
        });
      }

      if (req.method === 'GET' && url.pathname === '/api/shop/tonconnect-manifest.json') {
        return send(res, 200, { url: config.publicUrl, name: 'Notable Fishing Terrains', iconUrl: config.iconUrl });
      }

      if (req.method === 'GET' && url.pathname === '/api/shop/inventory') {
        const playerId = player(req, res);
        if (!playerId) return send(res, 401, { error: 'AUTHENTICATION_REQUIRED', message: 'Telegram sign-in could not be verified' });
        return send(res, 200, { playerId, items: await inventory(playerId) });
      }

      // ---- Create a payment for this player --------------------------------------------------
      if (req.method === 'POST' && url.pathname === '/api/shop/buy') {
        if (!tamamo) return send(res, 503, { error: 'SHOP_NOT_CONFIGURED', message: 'TAMAMO_SECRET_KEY is not set on the server' });
        // JSON only: a cross-site form cannot send it without a CORS preflight this server never answers.
        if (!String(req.headers['content-type']).startsWith('application/json')) {
          return send(res, 415, { error: 'INVALID_REQUEST', message: 'Send JSON' });
        }
        const playerId = player(req, res);
        if (!playerId) return send(res, 401, { error: 'AUTHENTICATION_REQUIRED', message: 'Telegram sign-in could not be verified' });
        // Inventory stays open to Telegram players either way, so turning sales off never strands a purchase.
        if (playerId.startsWith('tg_') && !config.telegramPurchases) {
          return send(res, 403, { error: 'TELEGRAM_PURCHASES_DISABLED', message: 'GRAM purchases are not enabled inside Telegram' });
        }
        let body;
        try {
          body = JSON.parse((await readBody(req)) || '{}');
        } catch {
          return send(res, 400, { error: 'INVALID_REQUEST', message: 'Body is not JSON' });
        }
        const productId = body.productId;
        if (!isItem(productId)) return send(res, 400, { error: 'INVALID_PRODUCT', message: 'Unknown item' });
        const currency = body.currency ?? 'GRAM';
        if (currency !== 'GRAM' && currency !== 'JETTON') {
          return send(res, 400, { error: 'INVALID_REQUEST', message: 'currency is GRAM or JETTON' });
        }
        if (currency === 'JETTON' && !config.tokenPayments) {
          return send(res, 409, { error: 'CURRENCY_UNAVAILABLE', message: 'This shop does not take its token yet' });
        }
        // A GRAM payment is created exactly as before the token existed, so its idempotency key still
        // matches the same request (Tamamo refuses a key replayed with a different body).
        const request = currency === 'JETTON' ? { productId, playerId, currency } : { productId, playerId };
        if (CATALOG[productId].once && await ledger.owns(playerId, productId)) {
          return send(res, 409, { error: 'ALREADY_OWNED', message: 'You already own this item' });
        }
        // One at a time per player and item: two taps (or two tabs) at once would otherwise both find
        // no open payment and create two - two wallet requests for one purchase.
        const release = await buyLock(`${playerId}|${productId}`);
        try {
          // A retry of a purchase still waiting for the wallet pays that same payment. The player
          // tapping "buy" again because the wallet seemed silent is common on phones and in the Mini
          // App (the page often reloads on the way back from the wallet app), and every new payment
          // is one more request the wallet may still hold: approving two would charge twice.
          const latest = await ledger.latestPayment(playerId, productId);
          if (latest && Date.parse(latest.expiresAt) + PAYMENT_GRACE_MS > Date.now()) {
            // re-read, which also checks the chain; one Tamamo no longer has (keys switched between
            // test and live) is simply not reused
            const current = await tamamo.payments.retrieve(latest.paymentId).catch((error) => {
              if (error instanceof TamamoError && error.code === 'PAYMENT_NOT_FOUND') return { status: 'gone' };
              throw error;
            });
            const sameCurrency = (current.currency ?? 'GRAM') === currency;
            if (current.status === 'awaiting_wallet' && sameCurrency && Date.parse(current.expiresAt) - Date.now() > REUSE_MIN_LEFT_MS) {
              // same key, same request: Tamamo returns the same payment with its client secret
              const same = await tamamo.payments.create(request, { idempotencyKey: latest.idempotencyKey });
              log.info(`Buy ${productId} for ${playerId}: reusing ${same.id}, still waiting for the wallet`);
              return send(res, 200, { id: same.id, clientSecret: same.clientSecret });
            }
            if (current.status === 'awaiting_wallet' && !sameCurrency) {
              // The player switched between GRAM and the token. Two open payments for one item would
              // let a wallet still holding the first request charge them twice, so the old one is
              // cancelled first; if it cannot be (it was just signed), it is in progress, not replaced.
              const cancelled = await tamamo.payments.cancel(latest.paymentId).then(() => true, () => false);
              if (!cancelled) {
                return send(res, 409, { error: 'PAYMENT_IN_PROGRESS', message: 'Your last payment for this item is being confirmed' });
              }
              log.info(`Buy ${productId} for ${playerId}: cancelled ${latest.paymentId} to pay in ${currency} instead`);
            }
            if (current.status === 'submitted' || current.status === 'confirming') {
              // signed and on its way: asking the wallet again could only charge them twice
              log.info(`Buy ${productId} for ${playerId}: ${latest.paymentId} is ${current.status}, not asking again`);
              return send(res, 409, { error: 'PAYMENT_IN_PROGRESS', message: 'Your last payment for this item is being confirmed' });
            }
            if (current.status === 'confirmed' && CATALOG[productId].once) {
              return send(res, 409, { error: 'ALREADY_OWNED', message: 'You already own this item' });
            }
            // confirmed (a repeatable item), cancelled, expired or failed - or about to expire, too
            // late to approve: a new purchase
          }
          // The client sends a fresh id per purchase attempt; scoping it to the player means a retried
          // request returns the same payment instead of creating a second one.
          const attempt = String(req.headers['idempotency-key'] ?? '').slice(0, 64) || randomBytes(12).toString('hex');
          const idempotencyKey = `${playerId}:${attempt}`;
          const payment = await tamamo.payments.create(request, { idempotencyKey });
          await ledger.rememberPayment({ playerId, item: productId, paymentId: payment.id, idempotencyKey, expiresAt: payment.expiresAt })
            .catch((error) => log.warn(`Could not remember ${payment.id} for retries: ${error.message}`));
          log.info(`Buy ${productId} for ${playerId}: created ${payment.id}${currency === 'GRAM' ? '' : ` in ${currency}`}`);
          // The client gets exactly what it needs to pay this one payment, and nothing else.
          return send(res, 200, { id: payment.id, clientSecret: payment.clientSecret });
        } catch (error) {
          const code = error instanceof TamamoError ? error.code : 'INTERNAL_ERROR';
          log.warn(`Could not create a payment for ${productId}: ${code} ${error.message}`);
          // PRICE_UNAVAILABLE: a USD-priced item with no fresh GRAM rate. Nothing was created; the
          // player can simply try again, so say so with a 503 rather than blaming Tamamo.
          // CURRENCY_UNAVAILABLE / JETTONS_DISABLED: Tamamo does not (yet) take the token for this item
          // or mode. The GRAM price still works, so the shop says so instead of failing.
          const status = code === 'PRICE_UNAVAILABLE' ? 503 : code === 'CURRENCY_UNAVAILABLE' || code === 'JETTONS_DISABLED' ? 409 : 502;
          return send(res, status, { error: code, message: error.message });
        } finally {
          release();
        }
      }

      // ---- A purchase failed in the player's browser: put it in the log ----------------------------
      if (req.method === 'POST' && url.pathname === '/api/shop/report') {
        if (!String(req.headers['content-type']).startsWith('application/json')) {
          return send(res, 415, { error: 'INVALID_REQUEST', message: 'Send JSON' });
        }
        const playerId = player(req, res);
        if (!playerId) return send(res, 401, { error: 'AUTHENTICATION_REQUIRED', message: 'Telegram sign-in could not be verified' });
        if (!reportAllowed(playerId)) return send(res, 429, { error: 'RATE_LIMITED' });
        let body;
        try {
          body = JSON.parse((await readBody(req, 4096)) || '{}');
        } catch {
          return send(res, 400, { error: 'INVALID_REQUEST', message: 'Body is not JSON' });
        }
        // Anyone can post here, so every field is clipped to one plain line: nothing can forge log lines.
        const f = (key, max = 120) => String(body[key] ?? '-').replace(/[^\x20-\x7e]/g, ' ').slice(0, max);
        log.warn(`Purchase failed in the browser: ${playerId} ${f('item', 40)}${body.currency === 'JETTON' ? ' in JETTON' : ''} at ${f('stage', 40)} -> ${f('code', 40)}: ${f('message', 300)}`
          + ` | payment ${f('paymentId', 40)} | wallet ${f('wallet', 60)} | ton-connect ${f('walletEvent', 300)}`
          + ` | ${f('platform', 40)}${body.switched ? ' | after Switch wallet' : ''}`);
        return send(res, 204);
      }

      send(res, 404, { error: 'NOT_FOUND' });
    } catch (error) {
      log.error(error);
      send(res, 500, { error: 'INTERNAL_ERROR' });
    }
  });
  server.bot = bot; // src/index.js registers the webhook and runs the post-deploy broadcast
  return server;
}

/** The bot, or null without a webhook secret or an https URL. */
function createBot(env, config, store, options, log) {
  if (!config.telegramWebhookSecret) return null;
  if (!config.publicUrl.startsWith('https://')) {
    log.warn('TELEGRAM_WEBHOOK_SECRET is set but PUBLIC_URL is not https: the bot stays off (Telegram needs https for the webhook and the Mini App).');
    return null;
  }
  return new Bot({
    api: new TelegramApi(config.botToken, { fetch: options.telegramFetch, apiBaseUrl: env.TELEGRAM_API_URL || undefined }),
    store,
    announcements: options.announcements ?? loadAnnouncements(),
    log,
    ...(options.sleep ? { sleep: options.sleep } : {}),
    config: {
      gameUrl: gameUrl(env.TELEGRAM_GAME_URL, config.publicUrl, log),
      webhookUrl: `${config.publicUrl}/api/telegram/webhook`,
      webhookSecret: config.telegramWebhookSecret,
      welcomeImage: env.TELEGRAM_WELCOME_IMAGE || `${config.publicUrl}/bot/welcome.jpg`,
      communityUrl: env.TELEGRAM_COMMUNITY_URL || '',
      xUrl: env.X_URL || '',
    },
  });
}

/**
 * What the Play buttons open: the game's own https page. A web_app button cannot open a t.me link
 * (Telegram answers BUTTON_URL_INVALID), so a TELEGRAM_GAME_URL like that is ignored, loudly.
 */
function gameUrl(configured, publicUrl, log) {
  if (!configured) return publicUrl;
  let url;
  try {
    url = new URL(configured.trim());
  } catch {
    url = null;
  }
  if (url?.protocol === 'https:' && !/^(t\.me|telegram\.me|telegram\.dog)$/i.test(url.hostname)) return url.toString();
  log.warn(`TELEGRAM_GAME_URL "${configured}" cannot open a Mini App (it must be the game's own https address, not a t.me link): using ${publicUrl}. Clear it to silence this.`);
  return publicUrl;
}

/** Constant-time compare of the secret Telegram sends back on every webhook call. */
function sameSecret(given, expected) {
  if (!expected || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function cookie(req, name) {
  const match = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie ?? '');
  return match ? decodeURIComponent(match[1]) : null;
}
