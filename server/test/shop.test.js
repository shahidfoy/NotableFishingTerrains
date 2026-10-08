import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signWebhookPayload } from '@tamamo/sdk/server';
import { createApp } from '../src/app.js';
import { Ledger } from '../src/ledger.js';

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
    const body = typeof routes[key] === 'function' ? routes[key](init) : routes[key];
    if (body === undefined) return new Response(JSON.stringify({ error: { code: 'NOT_FOUND' } }), { status: 404 });
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { fetch, calls };
}

async function start(routes) {
  const ledger = new Ledger(join(mkdtempSync(join(tmpdir(), 'nft-shop-')), 'shop.json'));
  const tamamo = fakeTamamo({ 'GET /api/v1/entitlements': { object: 'list', data: [], hasMore: false, total: 0 }, ...routes });
  const server = createApp({
    TAMAMO_WEBHOOK_SECRET: WEBHOOK_SECRET,
    TAMAMO_SECRET_KEY: SECRET_KEY,
    TAMAMO_PUBLISHABLE_KEY: 'tm_test_pk_' + 'b'.repeat(43),
    TAMAMO_API_URL: 'https://tamamo.test',
    PUBLIC_URL: 'https://fish.example',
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
    assert.deepEqual(app.ledger.grantsFor('p_player_a').map((g) => [g.paymentId, g.item]), [['pay_1', 'kitsune_kasa']]);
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
    assert.equal(app.ledger.grantsFor('p_player_a').length, 1);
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
    assert.equal(app.ledger.grantsFor('p_player_a').length, 1);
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
    assert.equal(app.ledger.grantsFor('p_player_a').length, 0);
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
    assert.equal(app.ledger.grantsFor('p_player_a').length, 0);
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
    assert.equal(app.ledger.grantsFor('p_player_a').length, 0);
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
    await deliver(app.base, confirmed({ playerId, externalProductId: 'starter_kit' }));
    const owned = await buy('starter_kit');
    assert.equal(owned.status, 409);
    assert.equal((await owned.json()).error, 'ALREADY_OWNED');
    assert.equal(app.calls.filter((c) => c.key === 'POST /api/v1/payments').length, 0);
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
    assert.deepEqual(config.items, ['starter_kit', 'kitsune_kasa', 'tidecaller_rod']);
    const text = JSON.stringify(config) + (await (await fetch(config.manifestUrl.replace('https://fish.example', app.base))).text());
    assert.ok(!text.includes('tm_test_sk_'), 'the secret key must never reach the browser');
    assert.ok(!text.includes('whsec_'), 'the webhook secret must never reach the browser');
  } finally {
    await app.close();
  }
});
