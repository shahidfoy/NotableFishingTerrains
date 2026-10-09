import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { TamamoServer, TamamoError, constructWebhookEvent } from '@tamamo/sdk/server';
import { CATALOG, isItem } from './catalog.js';
import { FileLedger } from './ledger.js';
import { PgLedger, pgOptions } from './pg-ledger.js';
import { telegramUserId } from './telegram.js';

/**
 * The GRAM shop backend. Plain node:http, so there is nothing to read but the payment flow:
 *
 *   GET  /api/shop/config                    what the browser may know (publishable key, manifest URL)
 *   GET  /api/shop/tonconnect-manifest.json  the TON Connect manifest wallets fetch
 *   GET  /api/shop/inventory                 what this player has paid for - the game delivers from this
 *   POST /api/shop/buy                       create a Tamamo payment for this player (secret key)
 *   POST /api/tamamo/webhook                 verify the signature, record the purchase exactly once
 *
 * Everything sits under /api so the game's static host can route that prefix here and serve the
 * game itself, keeping one origin (and so a plain first-party cookie) for both.
 */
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
  };
  const secure = config.publicUrl.startsWith('https://');
  // Postgres when DATABASE_URL is set (production); otherwise a JSON file, for local development.
  const ledger = options.ledger
    ?? (env.DATABASE_URL ? new PgLedger(pgOptions(env)) : new FileLedger(env.DATA_FILE || 'data/shop.json'));
  const tamamo = config.secretKey
    ? new TamamoServer({ secretKey: config.secretKey, apiBaseUrl: config.apiBaseUrl, fetch: options.fetch })
    : null;
  const log = options.log ?? console;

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
    const existing = cookie(req, 'nft_player');
    if (existing && /^p_[A-Za-z0-9_-]{22}$/.test(existing)) return existing;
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
          }
        }
      } catch (error) {
        log.warn(`Could not read entitlements, answering from the ledger: ${error.message}`);
      }
    }
    return ledger.grantsFor(playerId);
  }

  return createServer(async (req, res) => {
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
        log.info(`Webhook ${event.id} ${event.event} ${event.paymentId ?? ''} -> ${outcome}`);
        if (outcome === 'unknown_product' || outcome === 'no_player') {
          // Paid, but not deliverable by this build. Still answer 200 (a retry cannot fix it), and
          // shout: someone created a product the game does not know, or a payment without a player.
          log.error(`Payment ${event.paymentId} for "${event.externalProductId}" was confirmed but not delivered (${outcome})`);
        }
        return send(res, 200, { received: true, outcome });
      }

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
        if (CATALOG[productId].once && await ledger.owns(playerId, productId)) {
          return send(res, 409, { error: 'ALREADY_OWNED', message: 'You already own this item' });
        }
        // The client sends a fresh id per purchase attempt; scoping it to the player means a retried
        // request returns the same payment instead of creating a second one.
        const attempt = String(req.headers['idempotency-key'] ?? '').slice(0, 64);
        try {
          const payment = await tamamo.payments.create(
            { productId, playerId },
            attempt ? { idempotencyKey: `${playerId}:${attempt}` } : {},
          );
          // The client gets exactly what it needs to pay this one payment, and nothing else.
          return send(res, 200, { id: payment.id, clientSecret: payment.clientSecret });
        } catch (error) {
          const code = error instanceof TamamoError ? error.code : 'INTERNAL_ERROR';
          log.warn(`Could not create a payment for ${productId}: ${code} ${error.message}`);
          return send(res, 502, { error: code, message: error.message });
        }
      }

      send(res, 404, { error: 'NOT_FOUND' });
    } catch (error) {
      log.error(error);
      send(res, 500, { error: 'INTERNAL_ERROR' });
    }
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 256 * 1024) {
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
