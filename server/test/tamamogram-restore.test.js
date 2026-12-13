import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signWebhookPayload } from '@tamamo/sdk/server';
import { createApp } from '../src/app.js';
import { FileLedger } from '../src/ledger.js';
import { signInitData } from '../src/telegram.js';
import { proofDomains } from '../src/wallet-proofs.js';

const WEBHOOK_SECRET = 'whsec_shop_test_secret';
const SECRET_KEY = 'tm_test_sk_' + 'a'.repeat(43);
const BOT_TOKEN = '123456:test-bot-token';
const quiet = { info() {}, warn() {}, error() {} };

const WALLET = 'UQ_buyer_wallet_friendly';
const PAYLOAD = 'ab'.repeat(32);
const PROOF = { timestamp: 1765600000, domain: { lengthBytes: 12, value: 'fish.example' }, payload: PAYLOAD, signature: 'c2lnbmF0dXJl' };

const entitlement = (overrides = {}) => ({
  id: 'ent_1', object: 'entitlement', paymentId: 'pay_site_1', externalProductId: 'kitsune_kasa', playerId: null,
  wallet: WALLET, source: 'tamamogram', mode: 'test', revokedAt: null, ...overrides,
});

/**
 * A fake Tamamo with the wallet-proof endpoints: a challenge, a verify that accepts only the proof
 * above (or refuses everything with `refuse`), and entitlements per wallet and per player.
 */
function fakeTamamo({ byWallet = [entitlement()], byPlayer = {}, refuse = null } = {}) {
  const calls = [];
  const ok = (body, status = 200) => new Response(JSON.stringify(body), { status });
  const fail = (status, code, message) => new Response(JSON.stringify({ error: { code, message } }), { status });
  const fetch = async (url, init = {}) => {
    const { pathname, searchParams } = new URL(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method ?? 'GET', pathname, search: searchParams, body, auth: init.headers?.Authorization });
    if (pathname === '/api/v1/wallet-proofs/challenges') {
      return ok({ object: 'wallet_proof_challenge', payload: PAYLOAD, expiresAt: '2026-12-13T10:10:00Z' }, 201);
    }
    if (pathname === '/api/v1/wallet-proofs/verify') {
      if (refuse) return fail(refuse.status, refuse.code, refuse.message);
      if (body.proof?.payload !== PAYLOAD) return fail(400, 'WALLET_PROOF_INVALID', 'unknown challenge');
      return ok({ object: 'wallet_proof', address: WALLET, addressRaw: '0:abc', verified: true });
    }
    if (pathname === '/api/v1/entitlements') {
      const data = searchParams.has('wallet') ? byWallet : byPlayer[searchParams.get('playerId')] ?? [];
      return ok({ object: 'list', data, hasMore: false, total: data.length });
    }
    return fail(404, 'NOT_FOUND', 'no such route');
  };
  return { fetch, calls };
}

async function start(tamamoOptions, env = {}) {
  const ledger = new FileLedger(join(mkdtempSync(join(tmpdir(), 'nft-restore-')), 'shop.json'));
  const tamamo = fakeTamamo(tamamoOptions);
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

/** A new anonymous web player: the cookie to send back, and the id. */
async function signIn(base) {
  const response = await fetch(`${base}/api/shop/inventory`);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  return { cookie, playerId: (await response.json()).playerId };
}

const post = (base, path, headers, body = {}) => fetch(`${base}${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});
const restore = (base, headers, body = { address: '0:abc', proof: PROOF }) => post(base, '/api/shop/tamamogram/restore', headers, body);
const walletCalls = (calls) => calls.filter((c) => c.pathname === '/api/v1/entitlements' && c.search.has('wallet'));

test('the challenge is Tamamo\'s, fetched with the secret key, and only payload and expiry reach the browser', async () => {
  const app = await start();
  try {
    const { cookie } = await signIn(app.base);
    const response = await post(app.base, '/api/shop/tamamogram/challenge', { Cookie: cookie });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { payload: PAYLOAD, expiresAt: '2026-12-13T10:10:00Z' });
    const call = app.calls.find((c) => c.pathname === '/api/v1/wallet-proofs/challenges');
    assert.equal(call.method, 'POST');
    assert.equal(call.auth, `Bearer ${SECRET_KEY}`);
  } finally {
    await app.close();
  }
});

test('a verified wallet\'s Tamamogram purchases go to the player who proved it', async () => {
  const app = await start();
  try {
    const { cookie, playerId } = await signIn(app.base);
    const response = await restore(app.base, { Cookie: cookie });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.playerId, playerId);
    assert.deepEqual(body.restored, [{ paymentId: 'pay_site_1', item: 'kitsune_kasa' }]);
    assert.deepEqual(body.items.map((g) => [g.paymentId, g.item]), [['pay_site_1', 'kitsune_kasa']]);
    assert.deepEqual((await app.ledger.grantsFor(playerId)).map((g) => g.paymentId), ['pay_site_1']);
    // Tamamo checks the proof against this game's own domain, and only the address it proved is looked up
    const verify = app.calls.find((c) => c.pathname === '/api/v1/wallet-proofs/verify');
    assert.deepEqual(verify.body, { address: '0:abc', proof: PROOF, domains: ['fish.example'] });
    assert.equal(verify.auth, `Bearer ${SECRET_KEY}`);
    assert.equal(walletCalls(app.calls)[0].search.get('wallet'), WALLET);
  } finally {
    await app.close();
  }
});

test('restoring the same wallet twice delivers each purchase once', async () => {
  const app = await start();
  try {
    const { cookie, playerId } = await signIn(app.base);
    await restore(app.base, { Cookie: cookie });
    const again = await restore(app.base, { Cookie: cookie });
    assert.equal(again.status, 200);
    const body = await again.json();
    assert.deepEqual(body.restored, []);
    assert.equal(body.found, 1);
    assert.equal(body.items.length, 1);
    assert.equal((await app.ledger.grantsFor(playerId)).length, 1);
  } finally {
    await app.close();
  }
});

test('a purchase already delivered to another player is not delivered again', async () => {
  const app = await start({ byWallet: [entitlement({ playerId: 'tg_42' })] });
  try {
    // Tamamogram filled in the owner's player id format, and the webhook delivered it to tg_42
    const event = { id: 'evt_1', event: 'payment.confirmed', paymentId: 'pay_site_1', externalProductId: 'kitsune_kasa',
      playerId: 'tg_42', amount: '3000000000', currency: 'GRAM', mode: 'test' };
    const raw = JSON.stringify(event);
    await fetch(`${app.base}/api/tamamo/webhook`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Tamamo-Signature': signWebhookPayload(raw, WEBHOOK_SECRET) }, body: raw,
    });
    const { cookie, playerId } = await signIn(app.base);
    const response = await restore(app.base, { Cookie: cookie });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).restored, []);
    assert.equal((await app.ledger.grantsFor(playerId)).length, 0);
    assert.equal((await app.ledger.grantsFor('tg_42')).length, 1);
  } finally {
    await app.close();
  }
});

test('a purchase made in the game with that wallet stays with the player who bought it', async () => {
  const app = await start({ byWallet: [entitlement({ paymentId: 'pay_game_1', playerId: 'p_the_buyer', source: 'api' })] });
  try {
    const { cookie, playerId } = await signIn(app.base);
    const body = await (await restore(app.base, { Cookie: cookie })).json();
    assert.deepEqual(body.restored, []);
    assert.equal((await app.ledger.grantsFor(playerId)).length, 0);
    assert.deepEqual((await app.ledger.grantsFor('p_the_buyer')).map((g) => g.paymentId), ['pay_game_1']);
  } finally {
    await app.close();
  }
});

test('a proof Tamamo refuses is an error and delivers nothing', async () => {
  const app = await start({ refuse: { status: 400, code: 'WALLET_PROOF_INVALID', message: 'wrong domain' } });
  try {
    const { cookie, playerId } = await signIn(app.base);
    const response = await restore(app.base, { Cookie: cookie });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'WALLET_PROOF_INVALID', message: 'wrong domain' });
    assert.equal(walletCalls(app.calls).length, 0);
    assert.equal((await app.ledger.grantsFor(playerId)).length, 0);
  } finally {
    await app.close();
  }
});

test('a malformed proof is refused before Tamamo is asked', async () => {
  const app = await start();
  try {
    const { cookie } = await signIn(app.base);
    for (const body of [{ address: '0:abc' }, { proof: PROOF }, { address: '0:abc', proof: { ...PROOF, timestamp: 'now' } }]) {
      assert.equal((await restore(app.base, { Cookie: cookie }, body)).status, 400);
    }
    assert.equal(app.calls.filter((c) => c.pathname.startsWith('/api/v1/wallet-proofs')).length, 0);
  } finally {
    await app.close();
  }
});

test('without TAMAMOGRAM_PROOF_DOMAINS or PUBLIC_URL, restoring is refused rather than taking any domain', async () => {
  const app = await start(undefined, { PUBLIC_URL: '' });
  try {
    const { cookie, playerId } = await signIn(app.base);
    for (const path of ['/api/shop/tamamogram/challenge', '/api/shop/tamamogram/restore']) {
      const response = await post(app.base, path, { Cookie: cookie }, { address: '0:abc', proof: PROOF });
      assert.equal(response.status, 503);
      assert.equal((await response.json()).error, 'RESTORE_NOT_CONFIGURED');
    }
    assert.equal(app.calls.filter((c) => c.pathname.startsWith('/api/v1/wallet-proofs')).length, 0);
    assert.equal((await app.ledger.grantsFor(playerId)).length, 0);
  } finally {
    await app.close();
  }
});

test('TAMAMOGRAM_PROOF_DOMAINS is the list of domains a proof may name', async () => {
  assert.deepEqual(proofDomains({ TAMAMOGRAM_PROOF_DOMAINS: 'fish.example, https://Play.Fish.Example/game,fish.example' }),
    ['fish.example', 'play.fish.example']);
  assert.deepEqual(proofDomains({ PUBLIC_URL: 'https://fish.example/' }), ['fish.example']);
  assert.equal(proofDomains({}), null);
  const app = await start(undefined, { TAMAMOGRAM_PROOF_DOMAINS: 'play.fish.example,fish.example' });
  try {
    const { cookie } = await signIn(app.base);
    await restore(app.base, { Cookie: cookie });
    const verify = app.calls.find((c) => c.pathname === '/api/v1/wallet-proofs/verify');
    assert.deepEqual(verify.body.domains, ['play.fish.example', 'fish.example']);
  } finally {
    await app.close();
  }
});

test('inside Telegram, restoring follows TELEGRAM_PURCHASES like buying, and goes to the Telegram account', async () => {
  const initData = signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: 777 }) }, BOT_TOKEN);
  const off = await start(undefined, { TELEGRAM_BOT_TOKEN: BOT_TOKEN });
  try {
    const response = await restore(off.base, { 'X-Telegram-Init-Data': initData });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, 'TELEGRAM_PURCHASES_DISABLED');
  } finally {
    await off.close();
  }
  const on = await start(undefined, { TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_PURCHASES: 'true' });
  try {
    const response = await restore(on.base, { 'X-Telegram-Init-Data': initData });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).playerId, 'tg_777');
    assert.deepEqual((await on.ledger.grantsFor('tg_777')).map((g) => g.paymentId), ['pay_site_1']);
  } finally {
    await on.close();
  }
});

test('restore calls are rate-limited per player', async () => {
  const app = await start();
  try {
    const { cookie } = await signIn(app.base);
    const statuses = [];
    for (let i = 0; i < 21; i++) statuses.push((await post(app.base, '/api/shop/tamamogram/challenge', { Cookie: cookie })).status);
    assert.deepEqual(statuses.slice(0, 20), Array(20).fill(200));
    assert.equal(statuses[20], 429);
  } finally {
    await app.close();
  }
});
