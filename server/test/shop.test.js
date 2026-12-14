import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signWebhookPayload } from '@tamamo/sdk/server';
import { createApp } from '../src/app.js';
import { FileLedger } from '../src/ledger.js';
import { signInitData } from '../src/telegram.js';

const WEBHOOK_SECRET = 'whsec_shop_test_secret';
const SECRET_KEY = 'tm_test_sk_' + 'a'.repeat(43);
const quiet = { info() {}, warn() {}, error() {} };

/** A fake Tamamo API: records calls, answers from `routes` ("METHOD /path" -> body). */
function fakeTamamo(routes = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const { pathname } = new URL(url);
    const key = `${init.method ?? 'GET'} ${pathname}`;
    calls.push({ key, url, init });
    const body = await (typeof routes[key] === 'function' ? routes[key](init) : routes[key]);
    if (body === undefined) return new Response(JSON.stringify({ error: { code: 'NOT_FOUND' } }), { status: 404 });
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { fetch, calls };
}

const BOT_TOKEN = '123456:test-bot-token';

async function start(routes, env = {}) {
  const ledger = new FileLedger(join(mkdtempSync(join(tmpdir(), 'nft-shop-')), 'shop.json'));
  const tamamo = fakeTamamo({ 'GET /api/v1/entitlements': { object: 'list', data: [], hasMore: false, total: 0 }, ...routes });
  const server = createApp({
    TAMAMO_WEBHOOK_SECRET: WEBHOOK_SECRET,
    TAMAMO_SECRET_KEY: SECRET_KEY,
    TAMAMO_PUBLISHABLE_KEY: 'tm_test_pk_' + 'b'.repeat(43),
    TAMAMO_API_URL: 'https://tamamo.test',
    PUBLIC_URL: 'https://fish.example',
    ...env,
  }, { ledger, fetch: tamamo.fetch, log: quiet });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { ledger, base, calls: tamamo.calls, close: () => new Promise((r) => server.close(r)) };
}

function confirmed(overrides = {}) {
  return {
    id: 'evt_1', event: 'payment.confirmed', paymentId: 'pay_1', externalProductId: 'kitsune_kasa',
    playerId: 'p_player_a', amount: '3000000000', currency: 'GRAM', mode: 'test', ...overrides,
  };
}

async function deliver(base, event, secret = WEBHOOK_SECRET) {
  const body = JSON.stringify(event);
  return fetch(`${base}/api/tamamo/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Tamamo-Signature': signWebhookPayload(body, secret) },
    body,
  });
}

/** Sign in as a new anonymous player; returns the cookie to send back and the id. */
async function signIn(base) {
  const response = await fetch(`${base}/api/shop/inventory`);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  return { cookie, playerId: (await response.json()).playerId };
}

test('a verified payment.confirmed records the purchase for that player', async () => {
  const app = await start();
  try {
    const response = await deliver(app.base, confirmed());
    assert.equal(response.status, 200);
    assert.equal((await response.json()).outcome, 'granted');
    assert.deepEqual((await app.ledger.grantsFor('p_player_a')).map((g) => [g.paymentId, g.item]), [['pay_1', 'kitsune_kasa']]);
  } finally {
    await app.close();
  }
});

test('the same event delivered twice is recorded once', async () => {
  const app = await start();
  try {
    await deliver(app.base, confirmed());
    const again = await deliver(app.base, confirmed());
    assert.equal(again.status, 200);
    assert.equal((await again.json()).outcome, 'duplicate_event');
    assert.equal((await app.ledger.grantsFor('p_player_a')).length, 1);
  } finally {
    await app.close();
  }
});

test('a second event for an already-recorded payment delivers nothing', async () => {
  const app = await start();
  try {
    await deliver(app.base, confirmed());
    const other = await deliver(app.base, confirmed({ id: 'evt_2' }));
    assert.equal((await other.json()).outcome, 'duplicate_payment');
    assert.equal((await app.ledger.grantsFor('p_player_a')).length, 1);
  } finally {
    await app.close();
  }
});

test('a bad or missing signature is rejected and records nothing', async () => {
  const app = await start();
  try {
    assert.equal((await deliver(app.base, confirmed(), 'whsec_wrong')).status, 400);
    const unsigned = await fetch(`${app.base}/api/tamamo/webhook`, { method: 'POST', body: JSON.stringify(confirmed()) });
    assert.equal(unsigned.status, 400);
    assert.equal((await app.ledger.grantsFor('p_player_a')).length, 0);
  } finally {
    await app.close();
  }
});

test('failed, expired and test events deliver nothing', async () => {
  const app = await start();
  try {
    await deliver(app.base, confirmed({ id: 'evt_f', event: 'payment.failed' }));
    await deliver(app.base, confirmed({ id: 'evt_e', event: 'payment.expired', paymentId: 'pay_2' }));
    const ping = await deliver(app.base, { id: 'evt_t', event: 'webhook.test' });
    assert.equal(ping.status, 200);
    assert.equal((await app.ledger.grantsFor('p_player_a')).length, 0);
  } finally {
    await app.close();
  }
});

test('a confirmed payment for an item this build does not sell is acknowledged, not delivered', async () => {
  const app = await start();
  try {
    const response = await deliver(app.base, confirmed({ externalProductId: 'golden_rod' }));
    assert.equal(response.status, 200); // a retry would not help, so do not ask for one
    assert.equal((await response.json()).outcome, 'unknown_product');
    assert.equal((await app.ledger.grantsFor('p_player_a')).length, 0);
  } finally {
    await app.close();
  }
});

test('buying creates the payment on the server for the cookie player and returns only id + clientSecret', async () => {
  const app = await start({
    'POST /api/v1/payments': { id: 'pay_9', clientSecret: 'pay_9_secret_x', amountGram: '5', status: 'awaiting_wallet' },
  });
  try {
    const { cookie, playerId } = await signIn(app.base);
    const response = await fetch(`${app.base}/api/shop/buy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'Idempotency-Key': 'attempt-1' },
      body: JSON.stringify({ productId: 'tidecaller_rod', playerId: 'p_someone_else' }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { id: 'pay_9', clientSecret: 'pay_9_secret_x' });
    const create = app.calls.find((c) => c.key === 'POST /api/v1/payments');
    // the player comes from the cookie, never from the request body
    assert.deepEqual(JSON.parse(create.init.body), { productId: 'tidecaller_rod', playerId });
    assert.equal(create.init.headers['Idempotency-Key'], `${playerId}:attempt-1`);
    assert.equal(create.init.headers.Authorization, `Bearer ${SECRET_KEY}`);
  } finally {
    await app.close();
  }
});

test('buying refuses unknown items, non-JSON bodies and items the player already owns', async () => {
  const app = await start({ 'POST /api/v1/payments': { id: 'pay_9', clientSecret: 's' } });
  try {
    const { cookie, playerId } = await signIn(app.base);
    const buy = (productId, type = 'application/json') => fetch(`${app.base}/api/shop/buy`, {
      method: 'POST', headers: { 'Content-Type': type, Cookie: cookie }, body: JSON.stringify({ productId }),
    });
    assert.equal((await buy('golden_rod')).status, 400);
    assert.equal((await buy('starter_kit', 'text/plain')).status, 415);
    await deliver(app.base, confirmed({ playerId, externalProductId: 'kitsune_kasa' }));
    const owned = await buy('kitsune_kasa');
    assert.equal(owned.status, 409);
    assert.equal((await owned.json()).error, 'ALREADY_OWNED');
    // a supply pack, and the Starter Kit, are paid from earned tokens only: never a wallet payment
    for (const item of ['wood_100', 'starter_kit']) {
      const supply = await buy(item);
      assert.equal(supply.status, 409);
      assert.equal((await supply.json()).error, 'EARNED_ONLY');
    }
    assert.equal(app.calls.filter((c) => c.key === 'POST /api/v1/payments').length, 0);
  } finally {
    await app.close();
  }
});

test('a dragon scale can be bought again after the first one was delivered', async () => {
  const app = await start({ 'POST /api/v1/payments': { id: 'pay_9', clientSecret: 's' } });
  try {
    const { cookie, playerId } = await signIn(app.base);
    await deliver(app.base, confirmed({ playerId, externalProductId: 'dragon_scale' }));
    const again = await fetch(`${app.base}/api/shop/buy`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ productId: 'dragon_scale' }),
    });
    assert.equal(again.status, 200);
    assert.equal(app.calls.filter((c) => c.key === 'POST /api/v1/payments').length, 1);
  } finally {
    await app.close();
  }
});

/** A fake POST /api/v1/payments that, like Tamamo, returns the same payment for the same idempotency key. */
function paymentsByKey(minutesLeft = 5) {
  const byKey = new Map();
  return (init) => {
    const key = init.headers['Idempotency-Key'];
    if (!byKey.has(key)) {
      byKey.set(key, { id: `pay_${byKey.size + 1}`, clientSecret: `pay_${byKey.size + 1}_secret`, status: 'awaiting_wallet',
        expiresAt: new Date(Date.now() + minutesLeft * 60_000).toISOString() });
    }
    return byKey.get(key);
  };
}

async function buyAs(base, cookie, productId, attempt) {
  return fetch(`${base}/api/shop/buy`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'Idempotency-Key': attempt },
    body: JSON.stringify({ productId }),
  });
}

test('buying again while the last payment still waits for the wallet pays that same payment', async () => {
  const create = paymentsByKey();
  const app = await start({
    'POST /api/v1/payments': create,
    'GET /api/v1/payments/pay_1': () => ({ id: 'pay_1', status: 'awaiting_wallet', expiresAt: new Date(Date.now() + 240_000).toISOString() }),
  });
  try {
    const { cookie } = await signIn(app.base);
    const first = await (await buyAs(app.base, cookie, 'dragon_scale', 'attempt-1')).json();
    const retry = await (await buyAs(app.base, cookie, 'dragon_scale', 'attempt-2')).json();
    assert.deepEqual(retry, first, 'the same payment and client secret, not a second payment');
    assert.equal(first.id, 'pay_1');
    const keys = app.calls.filter((c) => c.key === 'POST /api/v1/payments').map((c) => c.init.headers['Idempotency-Key']);
    assert.equal(new Set(keys).size, 1, 'replayed with the first attempt\'s key');
  } finally {
    await app.close();
  }
});

test('two buys at the same moment for one item make one payment, not two', async () => {
  const app = await start({
    // Tamamo takes a moment to create a payment, which is when the second tap gets in
    'POST /api/v1/payments': (create => async (init) => { await new Promise((r) => setTimeout(r, 50)); return create(init); })(paymentsByKey()),
    'GET /api/v1/payments/pay_1': () => ({ id: 'pay_1', status: 'awaiting_wallet', expiresAt: new Date(Date.now() + 240_000).toISOString() }),
  });
  try {
    const { cookie } = await signIn(app.base);
    const [a, b] = await Promise.all([buyAs(app.base, cookie, 'dragon_scale', 'tap-1'), buyAs(app.base, cookie, 'dragon_scale', 'tap-2')]);
    const ids = [(await a.json()).id, (await b.json()).id];
    assert.deepEqual(ids, ['pay_1', 'pay_1']);
    const keys = app.calls.filter((c) => c.key === 'POST /api/v1/payments').map((c) => c.init.headers['Idempotency-Key']);
    assert.equal(new Set(keys).size, 1, 'the second replayed the first payment instead of creating another');
  } finally {
    await app.close();
  }
});

test('a payment already signed is not asked for again, and a finished one makes way for a new purchase', async () => {
  let status = 'submitted';
  const create = paymentsByKey();
  const app = await start({
    'POST /api/v1/payments': create,
    'GET /api/v1/payments/pay_1': () => ({ id: 'pay_1', status, expiresAt: new Date(Date.now() + 240_000).toISOString() }),
  });
  try {
    const { cookie } = await signIn(app.base);
    await buyAs(app.base, cookie, 'dragon_scale', 'attempt-1');
    const signed = await buyAs(app.base, cookie, 'dragon_scale', 'attempt-2');
    assert.equal(signed.status, 409);
    assert.equal((await signed.json()).error, 'PAYMENT_IN_PROGRESS');

    status = 'confirmed'; // a dragon scale can be bought again once the last one is paid
    const next = await (await buyAs(app.base, cookie, 'dragon_scale', 'attempt-3')).json();
    assert.equal(next.id, 'pay_2');
  } finally {
    await app.close();
  }
});

test('a one-of-a-kind item confirmed but not yet delivered cannot be bought a second time', async () => {
  const app = await start({
    'POST /api/v1/payments': paymentsByKey(),
    'GET /api/v1/payments/pay_1': { id: 'pay_1', status: 'confirmed', expiresAt: new Date(Date.now() + 240_000).toISOString() },
  });
  try {
    const { cookie } = await signIn(app.base);
    await buyAs(app.base, cookie, 'kitsune_kasa', 'attempt-1');
    const again = await buyAs(app.base, cookie, 'kitsune_kasa', 'attempt-2');
    assert.equal(again.status, 409);
    assert.equal((await again.json()).error, 'ALREADY_OWNED');
  } finally {
    await app.close();
  }
});

test('a payment about to expire is not reused: too late to approve it', async () => {
  const app = await start({
    'POST /api/v1/payments': paymentsByKey(0.5),
    'GET /api/v1/payments/pay_1': { id: 'pay_1', status: 'awaiting_wallet', expiresAt: new Date(Date.now() + 20_000).toISOString() },
  });
  try {
    const { cookie } = await signIn(app.base);
    await buyAs(app.base, cookie, 'dragon_scale', 'attempt-1');
    const next = await (await buyAs(app.base, cookie, 'dragon_scale', 'attempt-2')).json();
    assert.equal(next.id, 'pay_2');
  } finally {
    await app.close();
  }
});

test('a remembered payment Tamamo no longer has is not reused', async () => {
  const app = await start({
    'POST /api/v1/payments': paymentsByKey(),
    'GET /api/v1/payments/pay_1': () => new Response(JSON.stringify({ error: { code: 'PAYMENT_NOT_FOUND', message: 'No such payment' } }), { status: 404 }),
  });
  try {
    const { cookie } = await signIn(app.base);
    await buyAs(app.base, cookie, 'dragon_scale', 'attempt-1');
    const next = await buyAs(app.base, cookie, 'dragon_scale', 'attempt-2');
    assert.equal(next.status, 200);
    assert.equal((await next.json()).id, 'pay_2');
  } finally {
    await app.close();
  }
});

test('a one-of-a-kind item paid for twice is recorded and flagged for a refund', async () => {
  const errors = [];
  const ledger = new FileLedger(join(mkdtempSync(join(tmpdir(), 'nft-shop-')), 'shop.json'));
  const server = createApp({ TAMAMO_WEBHOOK_SECRET: WEBHOOK_SECRET, TAMAMO_SECRET_KEY: SECRET_KEY, TAMAMO_API_URL: 'https://tamamo.test' },
    { ledger, fetch: fakeTamamo().fetch, log: { ...quiet, error: (m) => errors.push(m) } });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await deliver(base, confirmed());
    assert.deepEqual(errors, []);
    await deliver(base, confirmed({ id: 'evt_2', paymentId: 'pay_2' }));
    assert.equal((await ledger.grantsFor('p_player_a')).length, 2, 'both payments are on the record');
    assert.match(errors.join('\n'), /REFUND NEEDED: p_player_a paid 2 times for kitsune_kasa, .*: pay_1, pay_2\./);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('a purchase that failed in the browser is logged on one clipped line, rate-limited per player', async () => {
  const warnings = [];
  const ledger = new FileLedger(join(mkdtempSync(join(tmpdir(), 'nft-shop-')), 'shop.json'));
  const server = createApp({ TAMAMO_WEBHOOK_SECRET: WEBHOOK_SECRET, TAMAMO_SECRET_KEY: SECRET_KEY, TAMAMO_API_URL: 'https://tamamo.test' },
    { ledger, fetch: fakeTamamo().fetch, log: { ...quiet, warn: (m) => m.startsWith('Purchase failed') && warnings.push(m) } });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const { cookie, playerId } = await signIn(base);
    const report = (body) => fetch(`${base}/api/shop/report`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body),
    });
    const res = await report({ item: 'dragon_scale', stage: 'awaiting_wallet_confirmation', code: 'WALLET_ERROR',
      message: 'Transaction was not sent\nFAKE LOG LINE', paymentId: 'pay_1', wallet: 'Tonkeeper',
      walletEvent: 'transaction-signing-failed: Bad request (code 1)', platform: 'browser-android', switched: true });
    assert.equal(res.status, 204);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], new RegExp(`^Purchase failed in the browser: ${playerId} dragon_scale at awaiting_wallet_confirmation -> WALLET_ERROR`));
    assert.match(warnings[0], /wallet Tonkeeper \| ton-connect transaction-signing-failed: Bad request \(code 1\) \| browser-android \| after Switch wallet$/);
    assert.ok(!warnings[0].includes('\n'), 'a newline in the message cannot start a fake log line');

    for (let i = 0; i < 19; i++) await report({ code: 'X' });
    assert.equal((await report({ code: 'X' })).status, 429);
    assert.equal(warnings.length, 20);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('a USD-priced item with no current rate is a 503 the player can retry', async () => {
  const app = await start({
    'POST /api/v1/payments': () => new Response(JSON.stringify({ error: { code: 'PRICE_UNAVAILABLE', message: 'no rate' } }), { status: 503 }),
  });
  try {
    const { cookie } = await signIn(app.base);
    const res = await fetch(`${app.base}/api/shop/buy`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ productId: 'dragon_scale' }),
    });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, 'PRICE_UNAVAILABLE');
  } finally {
    await app.close();
  }
});

test('inventory lists what the webhook delivered, for this player only', async () => {
  const app = await start();
  try {
    const { cookie, playerId } = await signIn(app.base);
    await deliver(app.base, confirmed({ playerId }));
    await deliver(app.base, confirmed({ id: 'evt_2', paymentId: 'pay_2', playerId: 'p_other', externalProductId: 'starter_kit' }));
    const inventory = await (await fetch(`${app.base}/api/shop/inventory`, { headers: { Cookie: cookie } })).json();
    assert.equal(inventory.playerId, playerId);
    assert.deepEqual(inventory.items.map((g) => [g.paymentId, g.item]), [['pay_1', 'kitsune_kasa']]);
  } finally {
    await app.close();
  }
});

test('inventory restores purchases from Tamamo entitlements the webhook never delivered', async () => {
  let playerId;
  const app = await start({
    'GET /api/v1/entitlements': () => ({
      object: 'list', hasMore: false, total: 2,
      data: [
        { id: 'ent_1', paymentId: 'pay_7', externalProductId: 'tidecaller_rod', playerId, revokedAt: null },
        { id: 'ent_2', paymentId: 'pay_8', externalProductId: 'starter_kit', playerId, revokedAt: '2026-10-01T00:00:00Z' },
      ],
    }),
  });
  try {
    ({ playerId } = await signIn(app.base));
    const cookie = `nft_player=${playerId}`;
    const inventory = await (await fetch(`${app.base}/api/shop/inventory`, { headers: { Cookie: cookie } })).json();
    assert.deepEqual(inventory.items.map((g) => [g.paymentId, g.item]), [['pay_7', 'tidecaller_rod']]);
    // the webhook arriving afterwards does not deliver it a second time
    const late = await deliver(app.base, confirmed({ id: 'evt_7', paymentId: 'pay_7', playerId, externalProductId: 'tidecaller_rod' }));
    assert.equal((await late.json()).outcome, 'duplicate_payment');
    const call = app.calls.find((c) => c.key === 'GET /api/v1/entitlements');
    assert.equal(new URL(call.url).searchParams.get('playerId'), playerId);
  } finally {
    await app.close();
  }
});

test('inventory still answers from the ledger when Tamamo is unreachable', async () => {
  const app = await start({ 'GET /api/v1/entitlements': () => { throw new TypeError('fetch failed'); } });
  try {
    const { cookie, playerId } = await signIn(app.base);
    await deliver(app.base, confirmed({ playerId }));
    const response = await fetch(`${app.base}/api/shop/inventory`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).items.length, 1);
  } finally {
    await app.close();
  }
});

test('the player cookie is HttpOnly and Secure on https, and a forged cookie is replaced', async () => {
  const app = await start();
  try {
    const first = await fetch(`${app.base}/api/shop/inventory`);
    const header = first.headers.get('set-cookie');
    assert.match(header, /HttpOnly/);
    assert.match(header, /Secure/);
    assert.match(header, /SameSite=Lax/);
    const forged = await fetch(`${app.base}/api/shop/inventory`, { headers: { Cookie: 'nft_player=admin' } });
    assert.notEqual((await forged.json()).playerId, 'admin');
  } finally {
    await app.close();
  }
});

test('config and the manifest never carry a secret', async () => {
  const app = await start();
  try {
    const config = await (await fetch(`${app.base}/api/shop/config`)).json();
    assert.equal(config.enabled, true);
    assert.equal(config.manifestUrl, 'https://fish.example/api/shop/tonconnect-manifest.json');
    assert.deepEqual(config.items, ['starter_kit', 'kitsune_kasa', 'tidecaller_rod', 'tonfish_beanie', 'angler_hood', 'coral_crown',
      'samurai_kabuto', 'hat_trunk', 'tank_abyss_set', 'tank_royal_set', 'dragon_scale',
      'wood_100', 'fiber_100', 'scrap_100', 'rope_50', 'metal_20', 'seed_bag', 'rare_seed_bag', 'builder_crate']);
    const text = JSON.stringify(config) + (await (await fetch(config.manifestUrl.replace('https://fish.example', app.base))).text());
    assert.ok(!text.includes('tm_test_sk_'), 'the secret key must never reach the browser');
    assert.ok(!text.includes('whsec_'), 'the webhook secret must never reach the browser');
  } finally {
    await app.close();
  }
});

/** initData as the Mini App would send it for Telegram user `id`, signed with `token`. */
function initData(id, { token = BOT_TOKEN, age = 60 } = {}) {
  const authDate = String(Math.floor(Date.now() / 1000) - age);
  return signInitData({ auth_date: authDate, query_id: 'AAE1', user: JSON.stringify({ id, first_name: 'Ann' }) }, token);
}

test('inside Telegram the player is their Telegram account, proven by signed initData', async () => {
  const app = await start({ 'POST /api/v1/payments': { id: 'pay_t', clientSecret: 's' } }, { TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_PURCHASES: 'true' });
  try {
    const headers = { 'X-Telegram-Init-Data': initData(777) };
    const inventory = await fetch(`${app.base}/api/shop/inventory`, { headers });
    assert.equal((await inventory.json()).playerId, 'tg_777');
    assert.equal(inventory.headers.get('set-cookie'), null, 'no cookie: the Telegram account is the identity');
    const buy = await fetch(`${app.base}/api/shop/buy`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ productId: 'kitsune_kasa' }),
    });
    assert.equal(buy.status, 200);
    const create = app.calls.find((c) => c.key === 'POST /api/v1/payments');
    assert.equal(JSON.parse(create.init.body).playerId, 'tg_777');
    assert.equal((await (await fetch(`${app.base}/api/shop/config`)).json()).telegram, true);
  } finally {
    await app.close();
  }
});

test('forged, expired or unverifiable Telegram initData is refused, never downgraded to a cookie', async () => {
  const app = await start({}, { TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_PURCHASES: 'true' });
  try {
    const status = async (data) => (await fetch(`${app.base}/api/shop/inventory`, { headers: { 'X-Telegram-Init-Data': data } })).status;
    assert.equal(await status(initData(777, { token: '999:someone-elses-bot' })), 401);
    assert.equal(await status(initData(777, { age: 2 * 86400 })), 401);
    assert.equal(await status(initData(777).replace('777', '778')), 401); // tampered after signing
    assert.equal(await status('user=%7B%22id%22%3A1%7D'), 401); // unsigned
  } finally {
    await app.close();
  }
  const noToken = await start(); // a server without TELEGRAM_BOT_TOKEN cannot vouch for anyone
  try {
    const res = await fetch(`${noToken.base}/api/shop/inventory`, { headers: { 'X-Telegram-Init-Data': initData(777) } });
    assert.equal(res.status, 401);
    assert.equal((await (await fetch(`${noToken.base}/api/shop/config`)).json()).telegram, false);
  } finally {
    await noToken.close();
  }
});

test('with TELEGRAM_PURCHASES off, Telegram players cannot buy but still receive what they paid for', async () => {
  const app = await start({ 'POST /api/v1/payments': { id: 'pay_t', clientSecret: 's' } }, { TELEGRAM_BOT_TOKEN: BOT_TOKEN });
  try {
    const headers = { 'X-Telegram-Init-Data': initData(42) };
    assert.equal((await (await fetch(`${app.base}/api/shop/config`)).json()).telegram, false);
    const buy = await fetch(`${app.base}/api/shop/buy`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ productId: 'starter_kit' }),
    });
    assert.equal(buy.status, 403);
    assert.equal((await buy.json()).error, 'TELEGRAM_PURCHASES_DISABLED');
    assert.equal(app.calls.filter((c) => c.key === 'POST /api/v1/payments').length, 0);
    // bought while sales were on: still listed, so the game still delivers it
    await deliver(app.base, confirmed({ playerId: 'tg_42' }));
    const inventory = await (await fetch(`${app.base}/api/shop/inventory`, { headers })).json();
    assert.deepEqual(inventory.items.map((g) => g.item), ['kitsune_kasa']);
  } finally {
    await app.close();
  }
});

// ---- Paying in the game's token ($TONFISH) ------------------------------------------------------

test('the token is refused until TOKEN_PAYMENTS is on, and config only offers it then', async () => {
  const off = await start({ 'POST /api/v1/payments': paymentsByKey() });
  try {
    assert.equal((await (await fetch(`${off.base}/api/shop/config`)).json()).token, null);
    const { cookie } = await signIn(off.base);
    const res = await fetch(`${off.base}/api/shop/buy`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ productId: 'coral_crown', currency: 'JETTON' }),
    });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error, 'CURRENCY_UNAVAILABLE');
    const odd = await fetch(`${off.base}/api/shop/buy`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ productId: 'coral_crown', currency: 'USD' }),
    });
    assert.equal(odd.status, 400);
    assert.equal(off.calls.filter((c) => c.key === 'POST /api/v1/payments').length, 0);
  } finally {
    await off.close();
  }
  const on = await start({}, { TOKEN_PAYMENTS: 'true', TOKEN_URL: 'https://tamamo.test/token/x' });
  try {
    assert.deepEqual((await (await fetch(`${on.base}/api/shop/config`)).json()).token, { url: 'https://tamamo.test/token/x' });
  } finally {
    await on.close();
  }
});

test('with TOKEN_PAYMENTS on, a token purchase asks Tamamo for a JETTON payment; GRAM is unchanged', async () => {
  const app = await start({ 'POST /api/v1/payments': paymentsByKey() }, { TOKEN_PAYMENTS: 'true' });
  try {
    const { cookie, playerId } = await signIn(app.base);
    const buy = (productId, currency) => fetch(`${app.base}/api/shop/buy`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(currency ? { productId, currency } : { productId }),
    });
    assert.equal((await buy('samurai_kabuto', 'JETTON')).status, 200);
    assert.equal((await buy('angler_hood')).status, 200);
    const bodies = app.calls.filter((c) => c.key === 'POST /api/v1/payments').map((c) => JSON.parse(c.init.body));
    assert.deepEqual(bodies, [
      { productId: 'samurai_kabuto', playerId, currency: 'JETTON' },
      { productId: 'angler_hood', playerId },
    ]);
  } finally {
    await app.close();
  }
});

test('switching from GRAM to the token cancels the open GRAM payment first, so only one can be paid', async () => {
  let cancelled = 0;
  const app = await start({
    'POST /api/v1/payments': paymentsByKey(),
    'GET /api/v1/payments/pay_1': () => ({ id: 'pay_1', status: cancelled ? 'cancelled' : 'awaiting_wallet', currency: 'GRAM',
      expiresAt: new Date(Date.now() + 240_000).toISOString() }),
    'POST /api/v1/payments/pay_1/cancel': () => { cancelled++; return { id: 'pay_1', status: 'cancelled' }; },
  }, { TOKEN_PAYMENTS: 'true' });
  try {
    const { cookie } = await signIn(app.base);
    await buyAs(app.base, cookie, 'coral_crown', 'attempt-1');
    const token = await fetch(`${app.base}/api/shop/buy`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'Idempotency-Key': 'attempt-2' },
      body: JSON.stringify({ productId: 'coral_crown', currency: 'JETTON' }),
    });
    assert.equal(token.status, 200);
    assert.equal((await token.json()).id, 'pay_2');
    assert.equal(cancelled, 1);
  } finally {
    await app.close();
  }
});

test('if the open payment cannot be cancelled (just signed), switching currency waits instead of paying twice', async () => {
  const app = await start({
    'POST /api/v1/payments': paymentsByKey(),
    'GET /api/v1/payments/pay_1': { id: 'pay_1', status: 'awaiting_wallet', currency: 'GRAM', expiresAt: new Date(Date.now() + 240_000).toISOString() },
    'POST /api/v1/payments/pay_1/cancel': () => new Response(JSON.stringify({ error: { code: 'PAYMENT_NOT_CANCELLABLE', message: 'no' } }), { status: 409 }),
  }, { TOKEN_PAYMENTS: 'true' });
  try {
    const { cookie } = await signIn(app.base);
    await buyAs(app.base, cookie, 'coral_crown', 'attempt-1');
    const token = await fetch(`${app.base}/api/shop/buy`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'Idempotency-Key': 'attempt-2' },
      body: JSON.stringify({ productId: 'coral_crown', currency: 'JETTON' }),
    });
    assert.equal(token.status, 409);
    assert.equal((await token.json()).error, 'PAYMENT_IN_PROGRESS');
    assert.equal(app.calls.filter((c) => c.key === 'POST /api/v1/payments').length, 1);
  } finally {
    await app.close();
  }
});

test('Tamamo not taking the token for an item is a 409 the shop can explain, not a 502', async () => {
  const app = await start({
    'POST /api/v1/payments': () => new Response(JSON.stringify({ error: { code: 'CURRENCY_UNAVAILABLE', message: 'No token price' } }), { status: 409 }),
  }, { TOKEN_PAYMENTS: 'true' });
  try {
    const { cookie } = await signIn(app.base);
    const res = await fetch(`${app.base}/api/shop/buy`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ productId: 'hat_trunk', currency: 'JETTON' }),
    });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error, 'CURRENCY_UNAVAILABLE');
  } finally {
    await app.close();
  }
});

// ---- Inside the Tamamo iframe the cookie never comes back ---------------------------------------

test('a player id sent in X-Player-Id is who buys and whose inventory is read, with no cookie at all', async () => {
  const app = await start({ 'POST /api/v1/payments': paymentsByKey() });
  try {
    // first contact, as from a cross-site iframe: no cookie, no header - the game stores the id it gets
    const first = await (await fetch(`${app.base}/api/shop/inventory`)).json();
    const headers = { 'X-Player-Id': first.playerId };
    const buy = await fetch(`${app.base}/api/shop/buy`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ productId: 'tonfish_beanie' }),
    });
    assert.equal(buy.status, 200);
    const create = app.calls.find((c) => c.key === 'POST /api/v1/payments');
    assert.equal(JSON.parse(create.init.body).playerId, first.playerId, 'the purchase goes to the stored id, not a new one');
    await deliver(app.base, confirmed({ playerId: first.playerId, externalProductId: 'tonfish_beanie' }));
    const inventory = await (await fetch(`${app.base}/api/shop/inventory`, { headers })).json();
    assert.equal(inventory.playerId, first.playerId);
    assert.deepEqual(inventory.items.map((g) => g.item), ['tonfish_beanie']);
  } finally {
    await app.close();
  }
});

test('a malformed X-Player-Id is ignored, never trusted', async () => {
  const app = await start();
  try {
    const { cookie, playerId } = await signIn(app.base);
    const res = await (await fetch(`${app.base}/api/shop/inventory`, { headers: { Cookie: cookie, 'X-Player-Id': 'admin' } })).json();
    assert.equal(res.playerId, playerId, 'falls back to the cookie');
  } finally {
    await app.close();
  }
});
