// Items held as NFTs of the game's Tamamogram collection: restoring with a proved wallet reads what it
// holds through toncenter v3, lasting items are had while held, contents once per NFT ever. Against a
// fake Tamamo and a fake toncenter on one fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signWebhookPayload } from '@tamamo/sdk/server';
import { createApp } from '../src/app.js';
import { FileLedger } from '../src/ledger.js';
import { NFT_RECHECK_MS, rawAddress, toncenterBaseUrl } from '../src/tamamogram-nfts.js';

const WEBHOOK_SECRET = 'whsec_shop_test_secret';
const SECRET_KEY = 'tm_test_sk_' + 'a'.repeat(43);
const PAYLOAD = 'ab'.repeat(32);
const PROOF = { timestamp: 1765600000, domain: { lengthBytes: 12, value: 'fish.example' }, payload: PAYLOAD, signature: 'c2lnbmF0dXJl' };

const raw = (byte) => `0:${byte.repeat(32)}`;
const COLLECTION = raw('c0');
const WALLET_1 = raw('01');
const WALLET_2 = raw('02');
const NFT_KASA = raw('a1');
const NFT_ROD = raw('a2');
const NFT_SCALE = raw('a3');

/** A user-friendly address, as wallets and explorers show it (bounceable EQ..., non-bounceable UQ...). */
function friendly(address, { bounceable = true } = {}) {
  const [wc, hex] = address.split(':');
  const bytes = Buffer.alloc(36);
  bytes[0] = bounceable ? 0x11 : 0x51;
  bytes.writeInt8(Number(wc), 1);
  Buffer.from(hex, 'hex').copy(bytes, 2);
  let crc = 0;
  for (const byte of bytes.subarray(0, 34)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  bytes.writeUInt16BE(crc, 34);
  return bytes.toString('base64url');
}

const METADATA = 'https://tamamo.test/api/nfts/metadata/proj_1/';
const PRODUCTS = [
  { id: 'prod_kasa', externalProductId: 'kitsune_kasa', name: 'Kitsune Kasa' },
  { id: 'prod_rod', externalProductId: 'tidecaller_rod', name: 'Tidecaller Rod' },
  { id: 'prod_scale', externalProductId: 'dragon_scale', name: 'Dragon Scale' },
];

/**
 * Tamamo (wallet proofs for WALLET_1 or WALLET_2, entitlements, products, metadata JSON) and toncenter
 * (nft/items over `chain`: nft address -> { owner, uri, index }). `state.proving` picks the wallet
 * the next proof is for; `state.chainDown` makes toncenter fail; `state.walletListsEmpty` has it
 * leave everything out of a wallet's list while each NFT's own record stays right.
 */
function fakeWorld({ chain = {}, byWallet = [], byPlayer = {}, metadata = {}, minting = [] } = {}) {
  const calls = [];
  // payments the shop creates: `minting` lists the items Tamamo mints as NFTs (an active collection)
  const state = { proving: WALLET_1, chainDown: false, walletListsEmpty: false, chain, payments: {}, byKey: {}, transactionError: null };
  const ok = (body, status = 200) => new Response(JSON.stringify(body), { status });
  const fail = (code, status) => ok({ error: { code, message: code } }, status);
  const fetch = async (url, init = {}) => {
    const { host, pathname, searchParams } = new URL(url);
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ host, pathname, method, body, search: searchParams, headers: init.headers ?? {} });
    if (method === 'POST' && pathname === '/api/v1/payments') {
      const key = init.headers?.['Idempotency-Key'];
      if (key && state.byKey[key]) return ok(state.payments[state.byKey[key]], 201);
      const id = `pay_${Object.keys(state.payments).length + 1}`;
      state.payments[id] = {
        id, status: 'awaiting_wallet', currency: 'GRAM', externalProductId: body.productId, playerId: body.playerId,
        clientSecret: `${id}_secret_x`, expiresAt: '2099-01-01T00:00:00Z',
        nft: minting.includes(body.productId) ? { collection: friendly(COLLECTION), buyer: null, transactionRequestPath: `/api/v1/client/payments/${id}/transaction` } : null,
        transactionRequest: minting.includes(body.productId) ? null : { validUntil: 4070908800, network: '-3', messages: [] },
      };
      if (key) state.byKey[key] = id;
      return ok(state.payments[id], 201);
    }
    const paying = /^\/api\/v1\/payments\/(pay_\d+)(\/transaction|\/cancel)?$/.exec(pathname);
    if (paying) {
      const payment = state.payments[paying[1]];
      if (!payment) return fail('PAYMENT_NOT_FOUND', 404);
      if (paying[2] === '/cancel') {
        payment.status = 'cancelled';
        return ok(payment);
      }
      if (paying[2] === '/transaction') {
        if (state.transactionError) return fail(state.transactionError, 409);
        const buyer = rawAddress(body.wallet);
        if (payment.nft.buyer && rawAddress(payment.nft.buyer) !== buyer) return fail('INVALID_REQUEST', 400);
        payment.nft.buyer = friendly(buyer, { bounceable: false });
        payment.transactionRequest = { validUntil: 4070908800, network: '-3', messages: [{ address: payment.nft.collection, amount: '3100000000', payload: 'te6mint' }] };
        return ok(payment.transactionRequest);
      }
      return ok(payment);
    }
    if (host === 'testnet.toncenter.com' || host === 'chain.test') {
      if (state.chainDown) return new Response('{"error":"down"}', { status: 503 });
      if (pathname !== '/api/v3/nft/items') return ok({ error: 'no route' }, 404);
      const item = (address) => ({
        address: address.toUpperCase(), init: true, index: String(state.chain[address].index ?? 0),
        collection_address: COLLECTION.toUpperCase(), owner_address: state.chain[address].owner.toUpperCase(),
        content: state.chain[address].uri === undefined ? {} : { uri: state.chain[address].uri },
      });
      let list;
      if (searchParams.has('address')) {
        list = Object.keys(state.chain).filter((a) => a === rawAddress(searchParams.get('address'))).map(item);
      } else {
        assert.equal(rawAddress(searchParams.get('collection_address')), COLLECTION);
        const owner = rawAddress(searchParams.get('owner_address'));
        const offset = Number(searchParams.get('offset') ?? 0);
        list = state.walletListsEmpty ? [] : Object.keys(state.chain).filter((a) => state.chain[a].owner === owner).slice(offset, offset + Number(searchParams.get('limit'))).map(item);
      }
      return ok({
        nft_items: list,
        address_book: Object.fromEntries(list.map((n) => [n.address, { user_friendly: friendly(rawAddress(n.address)) }])),
        metadata: {},
      });
    }
    if (pathname === '/api/v1/wallet-proofs/challenges') return ok({ payload: PAYLOAD, expiresAt: '2026-12-13T10:10:00Z' }, 201);
    if (pathname === '/api/v1/wallet-proofs/verify') {
      return ok({ object: 'wallet_proof', address: friendly(state.proving, { bounceable: false }), addressRaw: state.proving, verified: true });
    }
    if (pathname === '/api/v1/entitlements') {
      const data = searchParams.has('wallet') ? byWallet : byPlayer[searchParams.get('playerId')] ?? [];
      return ok({ object: 'list', data, hasMore: false, total: data.length });
    }
    if (pathname === '/api/v1/products') return ok({ object: 'list', data: PRODUCTS, hasMore: false, total: PRODUCTS.length });
    if (pathname.startsWith('/api/nfts/metadata/') && metadata[pathname]) return ok(metadata[pathname]);
    return ok({ error: { code: 'NOT_FOUND', message: 'no such route' } }, 404);
  };
  return { fetch, calls, state };
}

async function start(world, env = {}) {
  const ledger = new FileLedger(join(mkdtempSync(join(tmpdir(), 'nft-nfts-')), 'shop.json'));
  const warnings = [];
  const log = { info() {}, warn: (m) => warnings.push(m), error: (m) => warnings.push(m) };
  const server = createApp({
    TAMAMO_WEBHOOK_SECRET: WEBHOOK_SECRET,
    TAMAMO_SECRET_KEY: SECRET_KEY,
    TAMAMO_PUBLISHABLE_KEY: 'tm_test_pk_' + 'b'.repeat(43),
    TAMAMO_API_URL: 'https://tamamo.test',
    PUBLIC_URL: 'https://fish.example',
    TAMAMOGRAM_NFT_COLLECTION: friendly(COLLECTION),
    ...env,
  }, { ledger, fetch: world.fetch, log });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { ledger, base, warnings, close: () => new Promise((r) => server.close(r)) };
}

async function signIn(base) {
  const response = await fetch(`${base}/api/shop/inventory`);
  return { cookie: response.headers.get('set-cookie').split(';')[0], playerId: (await response.json()).playerId };
}

const restore = async (base, cookie) => {
  const response = await fetch(`${base}/api/shop/tamamogram/restore`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ address: 'UQ_whatever_the_browser_says', proof: PROOF }),
  });
  return { status: response.status, body: await response.json() };
};
const inventory = async (base, cookie) => (await (await fetch(`${base}/api/shop/inventory`, { headers: { Cookie: cookie } })).json()).items;
const chainCalls = (world) => world.calls.filter((c) => c.pathname === '/api/v3/nft/items');
const nftGrant = (address, item) => ({ paymentId: `nft:${address}`, item, heldAsNft: true });
const strip = (items) => items.map(({ grantedAt, ...rest }) => rest);
/** Waits for something done in the background (the webhook's NFT lookup) to show. */
async function until(check, ms = 2000) {
  for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 10))) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out waiting');
  }
}

test('addresses: raw and user-friendly forms read the same, a bad checksum reads as nothing', () => {
  const address = raw('5a');
  assert.equal(rawAddress(friendly(address)), address);
  assert.equal(rawAddress(friendly(address, { bounceable: false })), address);
  assert.equal(rawAddress(friendly(address).replace(/-/g, '+').replace(/_/g, '/')), address);
  assert.equal(rawAddress(address.toUpperCase()), address);
  assert.equal(rawAddress(`-1:${'ff'.repeat(32)}`), `-1:${'ff'.repeat(32)}`);
  const broken = friendly(address);
  assert.equal(rawAddress(broken.slice(0, -1) + (broken.endsWith('A') ? 'B' : 'A')), null);
  for (const bad of ['', '0:abc', 'EQ_short', null, undefined]) assert.equal(rawAddress(bad), null);
});

test('toncenter is the public one for the key\'s network unless TONCENTER_URL says otherwise', () => {
  assert.equal(toncenterBaseUrl({ TAMAMO_SECRET_KEY: 'tm_test_sk_x' }), 'https://testnet.toncenter.com');
  assert.equal(toncenterBaseUrl({ TAMAMO_SECRET_KEY: 'tm_live_sk_x' }), 'https://toncenter.com');
  assert.equal(toncenterBaseUrl({ TONCENTER_URL: 'https://my.toncenter.example/api/v3/' }), 'https://my.toncenter.example');
});

test('restoring a wallet gives the lasting items it holds as NFTs of the game\'s collection, flagged as held', async () => {
  const world = fakeWorld({ chain: {
    [NFT_KASA]: { owner: WALLET_1, uri: `${METADATA}prod_kasa.json`, index: 0 },
    [NFT_ROD]: { owner: WALLET_1, uri: 'tidecaller_rod.json', index: 1 },
    [raw('99')]: { owner: WALLET_2, uri: `${METADATA}prod_kasa.json` }, // someone else's
  } });
  const app = await start(world, { TONCENTER_API_KEY: 'tc_key' });
  try {
    const { cookie, playerId } = await signIn(app.base);
    const { status, body } = await restore(app.base, cookie);
    assert.equal(status, 200);
    assert.equal(body.found, 2);
    assert.deepEqual(body.restored.map((r) => [r.paymentId, r.item, r.nft]).sort(), [
      [`nft:${NFT_KASA}`, 'kitsune_kasa', friendly(NFT_KASA)],
      [`nft:${NFT_ROD}`, 'tidecaller_rod', friendly(NFT_ROD)],
    ]);
    assert.deepEqual(body.claimedBefore, []);
    assert.equal(body.nftUnavailable, false);
    assert.deepEqual(strip(body.items).sort((a, b) => a.paymentId.localeCompare(b.paymentId)),
      [nftGrant(NFT_KASA, 'kitsune_kasa'), nftGrant(NFT_ROD, 'tidecaller_rod')]);
    // held, not bought: nothing in the purchase ledger
    assert.deepEqual(await app.ledger.grantsFor(playerId), []);
    // only the wallet Tamamo proved is read, in the game's collection, with the API key
    const call = chainCalls(world)[0];
    assert.equal(call.host, 'testnet.toncenter.com');
    assert.equal(call.search.get('owner_address'), WALLET_1);
    assert.equal(rawAddress(call.search.get('collection_address')), COLLECTION);
    assert.equal(call.search.get('limit'), '100');
    assert.equal(call.headers['X-API-Key'], 'tc_key');
    // the restore's own inventory used that read: one chain call in all
    assert.equal(chainCalls(world).length, 1);
    // and buying the held item again is refused like any owned one
    const buy = await fetch(`${app.base}/api/shop/buy`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ productId: 'kitsune_kasa' }),
    });
    assert.equal(buy.status, 409);
    assert.equal((await buy.json()).error, 'ALREADY_OWNED');
  } finally {
    await app.close();
  }
});

test('a lasting item goes once its NFT leaves the wallet, read again at most once a minute', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-13T12:00:00Z') });
  const world = fakeWorld({ chain: { [NFT_KASA]: { owner: WALLET_1, uri: `${METADATA}prod_kasa.json` } } });
  const app = await start(world);
  try {
    const { cookie } = await signIn(app.base);
    await restore(app.base, cookie);
    world.state.chain[NFT_KASA].owner = WALLET_2; // sold
    // within the minute: the last read stands, no chain call
    const before = chainCalls(world).length;
    assert.deepEqual(strip(await inventory(app.base, cookie)), [nftGrant(NFT_KASA, 'kitsune_kasa')]);
    assert.equal(chainCalls(world).length, before);
    t.mock.timers.tick(NFT_RECHECK_MS + 1);
    assert.deepEqual(await inventory(app.base, cookie), []);
    // the wallet was read, then the NFT itself looked up before taking it back
    assert.deepEqual(chainCalls(world).slice(before).map((c) => c.search.has('address') ? 'nft' : 'wallet'), ['wallet', 'nft']);
  } finally {
    await app.close();
  }
});

test('an indexer that leaves an NFT out of a wallet\'s list but still shows it there takes nothing', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-13T12:00:00Z') });
  const world = fakeWorld({ chain: { [NFT_KASA]: { owner: WALLET_1, uri: `${METADATA}prod_kasa.json` } } });
  const app = await start(world);
  try {
    const { cookie } = await signIn(app.base);
    await restore(app.base, cookie);
    world.state.walletListsEmpty = true; // the NFT's own record still names WALLET_1
    t.mock.timers.tick(NFT_RECHECK_MS + 1);
    assert.deepEqual(strip(await inventory(app.base, cookie)), [nftGrant(NFT_KASA, 'kitsune_kasa')]);
    assert.ok(chainCalls(world).some((c) => c.search.get('address') === NFT_KASA));
  } finally {
    await app.close();
  }
});

test('when the chain cannot be read, inventory keeps what is held and a restore still delivers purchases', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-13T12:00:00Z') });
  const site = { id: 'ent_1', paymentId: 'pay_site_1', externalProductId: 'coral_crown', playerId: null, source: 'tamamogram', revokedAt: null };
  const world = fakeWorld({ chain: { [NFT_KASA]: { owner: WALLET_1, uri: `${METADATA}prod_kasa.json` } }, byWallet: [site] });
  const app = await start(world);
  try {
    const { cookie } = await signIn(app.base);
    await restore(app.base, cookie);
    world.state.chainDown = true;
    t.mock.timers.tick(NFT_RECHECK_MS + 1);
    const items = await inventory(app.base, cookie);
    assert.deepEqual(items.map((g) => g.paymentId).sort(), [`nft:${NFT_KASA}`, 'pay_site_1']);
    assert.ok(app.warnings.some((w) => w.includes('keeping what they hold')));

    const other = await signIn(app.base);
    const { status, body } = await restore(app.base, other.cookie);
    assert.equal(status, 200);
    assert.equal(body.nftUnavailable, true);
    assert.deepEqual(body.restored, []); // pay_site_1 already went to the first player
    assert.equal(body.found, 1);
  } finally {
    await app.close();
  }
});

test('an NFT\'s contents go to the first player who restores it, once, and never to its next owner', async () => {
  const world = fakeWorld({ chain: { [NFT_SCALE]: { owner: WALLET_1, uri: `${METADATA}prod_scale.json` } } });
  const app = await start(world);
  try {
    const first = await signIn(app.base);
    let { body } = await restore(app.base, first.cookie);
    assert.deepEqual(body.restored.map((r) => [r.paymentId, r.item]), [[`nft:${NFT_SCALE}`, 'dragon_scale']]);
    // contents are a purchase, kept for good: no heldAsNft flag
    assert.deepEqual(strip(body.items), [{ paymentId: `nft:${NFT_SCALE}`, item: 'dragon_scale' }]);
    ({ body } = await restore(app.base, first.cookie));
    assert.deepEqual(body.restored, []);
    assert.deepEqual(body.claimedBefore, []);

    // sold on to wallet 2; its new owner restores it
    world.state.chain[NFT_SCALE].owner = WALLET_2;
    world.state.proving = WALLET_2;
    const second = await signIn(app.base);
    ({ body } = await restore(app.base, second.cookie));
    assert.equal(body.found, 1);
    assert.deepEqual(body.restored, []);
    assert.deepEqual(body.claimedBefore, [{ item: 'dragon_scale', nft: friendly(NFT_SCALE) }]);
    assert.deepEqual(body.items, []);
    assert.deepEqual(await app.ledger.grantsFor(second.playerId), []);
    // and the first player keeps what they had
    assert.deepEqual((await app.ledger.grantsFor(first.playerId)).map((g) => g.paymentId), [`nft:${NFT_SCALE}`]);
  } finally {
    await app.close();
  }
});

test('a sold lasting item moves to the player who restores it with the new wallet', async () => {
  const world = fakeWorld({ chain: { [NFT_KASA]: { owner: WALLET_1, uri: `${METADATA}prod_kasa.json` } } });
  const app = await start(world);
  try {
    const seller = await signIn(app.base);
    await restore(app.base, seller.cookie);
    world.state.chain[NFT_KASA].owner = WALLET_2;
    world.state.proving = WALLET_2;
    const buyer = await signIn(app.base);
    const { body } = await restore(app.base, buyer.cookie);
    assert.deepEqual(body.restored.map((r) => r.item), ['kitsune_kasa']);
    assert.deepEqual(strip(body.items), [nftGrant(NFT_KASA, 'kitsune_kasa')]);
    // the seller's row moved, before any re-check of their wallet
    assert.deepEqual(await app.ledger.nftHoldings(seller.playerId), []);
    assert.deepEqual(await inventory(app.base, seller.cookie), []);
  } finally {
    await app.close();
  }
});

test('restoring again with the wallet takes back what it no longer holds, but keeps a purchase of the same item', async () => {
  const bought = { id: 'ent_9', paymentId: 'pay_game_9', externalProductId: 'tidecaller_rod', playerId: null, revokedAt: null };
  const world = fakeWorld({ chain: {
    [NFT_KASA]: { owner: WALLET_1, uri: `${METADATA}prod_kasa.json` },
    [NFT_ROD]: { owner: WALLET_1, uri: `${METADATA}prod_rod.json` },
  } });
  const app = await start(world);
  try {
    const { cookie, playerId } = await signIn(app.base);
    await restore(app.base, cookie);
    await app.ledger.restore(bought, playerId); // the rod also bought outright, in the game
    world.state.chain[NFT_KASA].owner = WALLET_2;
    world.state.chain[NFT_ROD].owner = WALLET_2;
    const { body } = await restore(app.base, cookie); // a restore reads fresh, not from the minute's cache
    assert.equal(body.found, 0);
    assert.deepEqual(strip(body.items), [{ paymentId: 'pay_game_9', item: 'tidecaller_rod' }]);
  } finally {
    await app.close();
  }
});

test('an NFT is named from its metadata on Tamamo\'s host when its file name is not an item, never from another host', async () => {
  const world = fakeWorld({
    chain: {
      [raw('d1')]: { owner: WALLET_1, uri: `${METADATA}item-7.json` },
      [raw('d2')]: { owner: WALLET_1, uri: `${METADATA}item-8.json` },
      [raw('d3')]: { owner: WALLET_1, uri: 'https://elsewhere.example/item-9.json' },
      [raw('d4')]: { owner: WALLET_1, uri: `${METADATA}item-10.json` },
    },
    metadata: {
      '/api/nfts/metadata/proj_1/item-7.json': { name: 'Something', attributes: [{ trait_type: 'Product ID', value: 'prod_rod' }] },
      '/api/nfts/metadata/proj_1/item-8.json': { name: 'coral crown' },
      '/api/nfts/metadata/proj_1/item-10.json': { name: 'A fish nobody sells' },
    },
  });
  const app = await start(world);
  try {
    const { cookie } = await signIn(app.base);
    const { body } = await restore(app.base, cookie);
    assert.equal(body.found, 2);
    assert.deepEqual(body.restored.map((r) => r.item).sort(), ['coral_crown', 'tidecaller_rod']);
    assert.equal(world.calls.filter((c) => c.host === 'elsewhere.example').length, 0);
    assert.equal(app.warnings.filter((w) => w.includes('matches no item')).length, 2);
  } finally {
    await app.close();
  }
});

test('a payment that minted an NFT is not a purchase that outlives the NFT; without the collection it is', async () => {
  const nft = { collection: friendly(COLLECTION), buyer: friendly(WALLET_1, { bounceable: false }) };
  const event = { id: 'evt_nft', event: 'payment.confirmed', paymentId: 'pay_nft_1', externalProductId: 'kitsune_kasa',
    playerId: 'p_someone', amount: '3000000000', currency: 'GRAM', mode: 'test', nft };
  const entitlement = { id: 'ent_nft', paymentId: 'pay_nft_1', externalProductId: 'kitsune_kasa', playerId: null,
    source: 'tamamogram', revokedAt: null, nft };
  const deliver = (base) => {
    const body = JSON.stringify(event);
    return fetch(`${base}/api/tamamo/webhook`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Tamamo-Signature': signWebhookPayload(body, WEBHOOK_SECRET) }, body,
    }).then((r) => r.json());
  };

  const world = fakeWorld({ chain: { [NFT_KASA]: { owner: WALLET_1, uri: `${METADATA}prod_kasa.json` } }, byWallet: [entitlement] });
  const on = await start(world);
  try {
    assert.equal((await deliver(on.base)).outcome, 'held_as_nft');
    assert.deepEqual(await on.ledger.grantsFor('p_someone'), []);
    // the player it was bought for holds it through the wallet that paid, linked in the background
    await until(() => on.ledger.mintOf('pay_nft_1'));
    assert.deepEqual((await on.ledger.nftHoldings('p_someone')).map((h) => h.nft), [NFT_KASA]);
    const { cookie, playerId } = await signIn(on.base);
    const { body } = await restore(on.base, cookie);
    // the entitlement is skipped; the NFT it minted is what is found and held, by whoever proves its wallet
    assert.equal(body.found, 1);
    assert.deepEqual(strip(body.items), [nftGrant(NFT_KASA, 'kitsune_kasa')]);
    assert.deepEqual(await on.ledger.grantsFor(playerId), []);
    assert.deepEqual(await on.ledger.nftHoldings('p_someone'), []);
  } finally {
    await on.close();
  }

  const off = await start(fakeWorld({ byWallet: [entitlement] }), { TAMAMOGRAM_NFT_COLLECTION: '' });
  try {
    assert.equal((await deliver(off.base)).outcome, 'granted');
    assert.deepEqual((await off.ledger.grantsFor('p_someone')).map((g) => g.paymentId), ['pay_nft_1']);
  } finally {
    await off.close();
  }
});

test('with no collection, or one that is not an address, nothing is read from the chain', async () => {
  for (const collection of ['', 'not-an-address']) {
    const world = fakeWorld({ chain: { [NFT_KASA]: { owner: WALLET_1, uri: `${METADATA}prod_kasa.json` } } });
    const app = await start(world, { TAMAMOGRAM_NFT_COLLECTION: collection });
    try {
      const { cookie } = await signIn(app.base);
      const { status, body } = await restore(app.base, cookie);
      assert.equal(status, 200);
      assert.equal(body.found, 0);
      assert.equal(body.nftUnavailable, false);
      assert.equal(chainCalls(world).length, 0);
      if (collection) assert.ok(app.warnings.some((w) => w.includes('TAMAMOGRAM_NFT_COLLECTION')));
    } finally {
      await app.close();
    }
  }
});

test('TONCENTER_URL points the reads at another toncenter', async () => {
  const world = fakeWorld({ chain: { [NFT_KASA]: { owner: WALLET_1, uri: `${METADATA}prod_kasa.json` } } });
  const app = await start(world, { TONCENTER_URL: 'https://chain.test' });
  try {
    const { cookie } = await signIn(app.base);
    await restore(app.base, cookie);
    assert.deepEqual([...new Set(chainCalls(world).map((c) => c.host))], ['chain.test']);
    assert.equal(chainCalls(world)[0].headers['X-API-Key'], undefined);
  } finally {
    await app.close();
  }
});

// ---- in-game purchases of items Tamamo mints as NFTs ------------------------------------------------

const buy = async (base, cookie, body, key = 'attempt-1') => {
  const response = await fetch(`${base}/api/shop/buy`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'Idempotency-Key': key }, body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
};
const paymentCalls = (world, suffix) => world.calls.filter((c) => c.method === 'POST' && c.pathname.endsWith(suffix));

test('buying an item Tamamo mints as an NFT fixes the connected wallet as its buyer, so the payment can be signed', async () => {
  const world = fakeWorld({ minting: ['kitsune_kasa'] });
  const app = await start(world);
  try {
    const { cookie } = await signIn(app.base);
    // no wallet: refused before the player is asked anything, and the payment is not left open
    let out = await buy(app.base, cookie, { productId: 'kitsune_kasa' });
    assert.equal(out.status, 409);
    assert.equal(out.body.error, 'WALLET_REQUIRED');
    assert.equal(world.state.payments.pay_1.status, 'cancelled');
    // a wallet that is no address
    out = await buy(app.base, cookie, { productId: 'kitsune_kasa', wallet: 'not-a-wallet' }, 'attempt-2');
    assert.equal(out.status, 400);

    out = await buy(app.base, cookie, { productId: 'kitsune_kasa', wallet: WALLET_1 }, 'attempt-3');
    assert.equal(out.status, 200);
    assert.deepEqual(out.body, { id: 'pay_2', clientSecret: 'pay_2_secret_x', mintsNft: true });
    // the wallet is not part of the payment Tamamo creates; it is fixed on it afterwards
    assert.equal(world.calls.find((c) => c.method === 'POST' && c.pathname === '/api/v1/payments' && c.body.productId === 'kitsune_kasa').body.wallet, undefined);
    assert.deepEqual(paymentCalls(world, '/transaction').map((c) => [c.pathname, c.body.wallet]), [['/api/v1/payments/pay_2/transaction', WALLET_1]]);
    assert.equal(rawAddress(world.state.payments.pay_2.nft.buyer), WALLET_1);
    assert.ok(world.state.payments.pay_2.transactionRequest);

    // tapping again with the same wallet pays the same payment, without asking Tamamo again
    out = await buy(app.base, cookie, { productId: 'kitsune_kasa', wallet: friendly(WALLET_1, { bounceable: false }) }, 'attempt-4');
    assert.deepEqual(out.body, { id: 'pay_2', clientSecret: 'pay_2_secret_x', mintsNft: true });
    assert.equal(paymentCalls(world, '/transaction').length, 1);

    // another wallet: the old payment's mint is signed for wallet 1, so it is cancelled and a new one made
    out = await buy(app.base, cookie, { productId: 'kitsune_kasa', wallet: WALLET_2 }, 'attempt-5');
    assert.equal(out.status, 200);
    assert.equal(out.body.id, 'pay_3');
    assert.equal(world.state.payments.pay_2.status, 'cancelled');
    assert.equal(rawAddress(world.state.payments.pay_3.nft.buyer), WALLET_2);
  } finally {
    await app.close();
  }
});

test('an item that does not mint is bought as before, whatever wallet is sent', async () => {
  const world = fakeWorld({ minting: ['kitsune_kasa'] });
  const app = await start(world);
  try {
    const { cookie } = await signIn(app.base);
    const out = await buy(app.base, cookie, { productId: 'coral_crown', wallet: WALLET_1 });
    assert.deepEqual(out.body, { id: 'pay_1', clientSecret: 'pay_1_secret_x' });
    assert.equal(paymentCalls(world, '/transaction').length, 0);
    assert.equal(paymentCalls(world, '/cancel').length, 0);
  } finally {
    await app.close();
  }
});

test('when Tamamo will not mint (turned off since), the payment is cancelled and the player told', async () => {
  const world = fakeWorld({ minting: ['kitsune_kasa'] });
  world.state.transactionError = 'NFT_DISABLED';
  const app = await start(world);
  try {
    const { cookie } = await signIn(app.base);
    const out = await buy(app.base, cookie, { productId: 'kitsune_kasa', wallet: WALLET_1 });
    assert.equal(out.status, 409);
    assert.equal(out.body.error, 'NFT_DISABLED');
    assert.equal(world.state.payments.pay_1.status, 'cancelled');
  } finally {
    await app.close();
  }
});

/** An entitlement for a payment made in the game that minted `item` to `buyer`. */
const minted = (paymentId, item, playerId, buyer = WALLET_1) => ({
  id: `ent_${paymentId}`, paymentId, externalProductId: item, playerId, source: 'api', revokedAt: null,
  wallet: friendly(buyer, { bounceable: false }), nft: { collection: friendly(COLLECTION), buyer: friendly(buyer, { bounceable: false }) },
});

test('a lasting item bought in the game as an NFT arrives once the NFT is in the wallet that paid, held, not bought', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-13T12:00:00Z') });
  const byPlayer = {};
  const world = fakeWorld({ byPlayer });
  const app = await start(world);
  try {
    const { cookie, playerId } = await signIn(app.base);
    byPlayer[playerId] = [
      minted('pay_nft_kasa', 'kitsune_kasa', playerId),
      // an ordinary purchase beside it is delivered exactly as before
      { id: 'ent_plain', paymentId: 'pay_plain', externalProductId: 'coral_crown', playerId, source: 'api', revokedAt: null, nft: null },
    ];
    // confirmed, but the indexer has not seen the NFT yet: only the ordinary purchase
    assert.deepEqual(strip(await inventory(app.base, cookie)), [{ paymentId: 'pay_plain', item: 'coral_crown' }]);
    assert.equal(await app.ledger.mintOf('pay_nft_kasa'), null);

    world.state.chain[NFT_KASA] = { owner: WALLET_1, uri: `${METADATA}prod_kasa.json`, index: 4 };
    t.mock.timers.tick(5_001); // past the few seconds a wallet's read is reused while a mint is looked for
    const items = strip(await inventory(app.base, cookie));
    assert.deepEqual(items, [
      { paymentId: 'pay_plain', item: 'coral_crown' },
      { ...nftGrant(NFT_KASA, 'kitsune_kasa'), mintedBy: 'pay_nft_kasa' },
    ]);
    // the payment itself is never a purchase: nothing that would outlive the NFT, nothing twice
    assert.deepEqual((await app.ledger.grantsFor(playerId)).map((g) => g.paymentId), ['pay_plain']);
    assert.deepEqual(await app.ledger.mintOf('pay_nft_kasa'), { paymentId: 'pay_nft_kasa', nft: NFT_KASA, playerId, item: 'kitsune_kasa' });

    // the webhook arriving late records the event and delivers nothing more
    const event = { id: 'evt_kasa', event: 'payment.confirmed', paymentId: 'pay_nft_kasa', externalProductId: 'kitsune_kasa',
      playerId, amount: '3000000000', currency: 'GRAM', mode: 'test', nft: byPlayer[playerId][0].nft };
    const raw = JSON.stringify(event);
    const hook = await fetch(`${app.base}/api/tamamo/webhook`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Tamamo-Signature': signWebhookPayload(raw, WEBHOOK_SECRET) }, body: raw,
    });
    assert.equal((await hook.json()).outcome, 'held_as_nft');
    assert.equal((await inventory(app.base, cookie)).length, 2);
    // owned, so buying it again is refused
    assert.equal((await buy(app.base, cookie, { productId: 'kitsune_kasa', wallet: WALLET_1 })).body.error, 'ALREADY_OWNED');

    // sold on: once the wallet is read again the item goes, and the payment is not linked a second time
    world.state.chain[NFT_KASA].owner = WALLET_2;
    t.mock.timers.tick(NFT_RECHECK_MS + 1);
    assert.deepEqual(strip(await inventory(app.base, cookie)), [{ paymentId: 'pay_plain', item: 'coral_crown' }]);
    assert.equal((await app.ledger.mintsFor(playerId)).length, 1);
    // and its new owner has it by restoring the wallet it is in
    world.state.proving = WALLET_2;
    const next = await signIn(app.base);
    const { body } = await restore(app.base, next.cookie);
    assert.deepEqual(strip(body.items), [nftGrant(NFT_KASA, 'kitsune_kasa')]);
  } finally {
    await app.close();
  }
});

test('contents bought in the game as an NFT come out once, to the buyer; the NFT\'s next owner gets none', async () => {
  const byPlayer = {};
  const world = fakeWorld({ byPlayer, chain: { [NFT_SCALE]: { owner: WALLET_1, uri: `${METADATA}prod_scale.json`, index: 2 } } });
  const app = await start(world);
  try {
    const buyer = await signIn(app.base);
    byPlayer[buyer.playerId] = [minted('pay_nft_scale', 'dragon_scale', buyer.playerId)];
    const items = strip(await inventory(app.base, buyer.cookie));
    assert.deepEqual(items, [{ paymentId: `nft:${NFT_SCALE}`, item: 'dragon_scale', mintedBy: 'pay_nft_scale' }]);
    assert.deepEqual(strip(await inventory(app.base, buyer.cookie)), items); // once
    // the buyer restoring their own wallet changes nothing
    let { body } = await restore(app.base, buyer.cookie);
    assert.deepEqual(body.restored, []);
    assert.deepEqual(body.claimedBefore, []);

    world.state.chain[NFT_SCALE].owner = WALLET_2;
    world.state.proving = WALLET_2;
    const next = await signIn(app.base);
    ({ body } = await restore(app.base, next.cookie));
    assert.deepEqual(body.claimedBefore, [{ item: 'dragon_scale', nft: friendly(NFT_SCALE) }]);
    assert.deepEqual(body.items, []);
    // and the buyer keeps what came out
    assert.deepEqual((await app.ledger.grantsFor(buyer.playerId)).map((g) => g.paymentId), [`nft:${NFT_SCALE}`]);
  } finally {
    await app.close();
  }
});

test('of two NFTs of the item in the paying wallet, the newest not linked to another payment is the purchase\'s', async () => {
  const byPlayer = {};
  const older = raw('b1');
  const newer = raw('b2');
  const world = fakeWorld({ byPlayer, chain: {
    [older]: { owner: WALLET_1, uri: `${METADATA}prod_scale.json`, index: 7 },
    [newer]: { owner: WALLET_1, uri: `${METADATA}prod_scale.json`, index: 12 },
  } });
  const app = await start(world);
  try {
    const { cookie, playerId } = await signIn(app.base);
    byPlayer[playerId] = [minted('pay_a', 'dragon_scale', playerId)];
    await inventory(app.base, cookie);
    assert.equal((await app.ledger.mintOf('pay_a')).nft, newer);
    // a second purchase from the same wallet takes the other one
    byPlayer[playerId].push(minted('pay_b', 'dragon_scale', playerId));
    const items = strip(await inventory(app.base, cookie));
    assert.equal((await app.ledger.mintOf('pay_b')).nft, older);
    assert.deepEqual(items.map((g) => g.mintedBy).sort(), ['pay_a', 'pay_b']);
  } finally {
    await app.close();
  }
});

test('when the chain cannot be read, a minted purchase waits and the rest of the inventory still answers', async () => {
  const byPlayer = {};
  const world = fakeWorld({ byPlayer, chain: { [NFT_KASA]: { owner: WALLET_1, uri: `${METADATA}prod_kasa.json` } } });
  world.state.chainDown = true;
  const app = await start(world);
  try {
    const { cookie, playerId } = await signIn(app.base);
    byPlayer[playerId] = [
      minted('pay_nft_kasa', 'kitsune_kasa', playerId),
      { id: 'ent_plain', paymentId: 'pay_plain', externalProductId: 'coral_crown', playerId, source: 'api', revokedAt: null, nft: null },
    ];
    assert.deepEqual(strip(await inventory(app.base, cookie)), [{ paymentId: 'pay_plain', item: 'coral_crown' }]);
    assert.ok(app.warnings.some((w) => w.includes('Could not look for the NFT pay_nft_kasa minted')));
    world.state.chainDown = false;
    assert.equal((await inventory(app.base, cookie)).length, 2);
  } finally {
    await app.close();
  }
});

test('without TAMAMOGRAM_NFT_COLLECTION a minting item is still bought with the wallet, and delivered as a purchase', async () => {
  const world = fakeWorld({ minting: ['kitsune_kasa'] });
  const app = await start(world, { TAMAMOGRAM_NFT_COLLECTION: '' });
  try {
    const { cookie } = await signIn(app.base);
    const out = await buy(app.base, cookie, { productId: 'kitsune_kasa', wallet: WALLET_1 });
    assert.deepEqual(out.body, { id: 'pay_1', clientSecret: 'pay_1_secret_x', mintsNft: true });
    assert.equal(paymentCalls(world, '/transaction').length, 1);
    assert.equal(chainCalls(world).length, 0);
  } finally {
    await app.close();
  }
});
