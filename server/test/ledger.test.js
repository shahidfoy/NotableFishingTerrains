// The ledger contract, run against both implementations. The Postgres half runs when
// TEST_DATABASE_URL points at a database it may freely write to (its tables are emptied first):
//   TEST_DATABASE_URL=postgres://postgres@localhost:5432/shop_test npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { FileLedger } from '../src/ledger.js';
import { PgLedger } from '../src/pg-ledger.js';

const DATABASE_URL = process.env.TEST_DATABASE_URL;

const implementations = {
  file: async () => new FileLedger(join(mkdtempSync(join(tmpdir(), 'nft-ledger-')), 'shop.json')),
  postgres: async () => {
    const ledger = new PgLedger({ connectionString: DATABASE_URL });
    await ledger.ready;
    await ledger.pool.query('truncate fishing_terrains.tamamo_events, fishing_terrains.purchases, fishing_terrains.open_payments, fishing_terrains.reward_checkins, fishing_terrains.nft_holdings, fishing_terrains.nft_mints');
    return ledger;
  },
};

const NFT_A = `0:${'a1'.repeat(32)}`;
const NFT_B = `0:${'b2'.repeat(32)}`;
const WALLET_1 = `0:${'01'.repeat(32)}`;
const WALLET_2 = `0:${'02'.repeat(32)}`;

const confirmed = (overrides = {}) => ({
  id: 'evt_1', event: 'payment.confirmed', paymentId: 'pay_1', externalProductId: 'kitsune_kasa',
  playerId: 'tg_1001', amount: '3000000000', mode: 'test', ...overrides,
});

for (const [name, open] of Object.entries(implementations)) {
  const skip = name === 'postgres' && !DATABASE_URL ? 'set TEST_DATABASE_URL to run against Postgres' : false;

  test(`${name} ledger: remembers the latest payment per player and item, for retries`, { skip }, async () => {
    const ledger = await open();
    try {
      assert.equal(await ledger.latestPayment('tg_1001', 'dragon_scale'), null);
      const expiresAt = '2026-10-15T20:00:00.000Z';
      await ledger.rememberPayment({ playerId: 'tg_1001', item: 'dragon_scale', paymentId: 'pay_1', idempotencyKey: 'k1', expiresAt });
      await ledger.rememberPayment({ playerId: 'tg_1001', item: 'dragon_scale', paymentId: 'pay_2', idempotencyKey: 'k2', expiresAt });
      assert.deepEqual(await ledger.latestPayment('tg_1001', 'dragon_scale'), { paymentId: 'pay_2', idempotencyKey: 'k2', expiresAt });
      assert.equal(await ledger.latestPayment('tg_1001', 'kitsune_kasa'), null);
      assert.equal(await ledger.latestPayment('tg_2002', 'dragon_scale'), null);
    } finally {
      await ledger.close();
    }
  });

  test(`${name} ledger: records a confirmed payment once, by event id and by payment id`, { skip }, async () => {
    const ledger = await open();
    try {
      assert.equal(await ledger.applyEvent(confirmed()), 'granted');
      assert.equal(await ledger.applyEvent(confirmed()), 'duplicate_event');
      assert.equal(await ledger.applyEvent(confirmed({ id: 'evt_2' })), 'duplicate_payment');
      assert.deepEqual((await ledger.grantsFor('tg_1001')).map((g) => [g.paymentId, g.item]), [['pay_1', 'kitsune_kasa']]);
      assert.equal(await ledger.owns('tg_1001', 'kitsune_kasa'), true);
      assert.equal(await ledger.owns('tg_1001', 'starter_kit'), false);
      assert.equal(await ledger.owns('tg_2002', 'kitsune_kasa'), false);
    } finally {
      await ledger.close();
    }
  });

  test(`${name} ledger: failed, expired and undeliverable events record nothing`, { skip }, async () => {
    const ledger = await open();
    try {
      assert.equal(await ledger.applyEvent(confirmed({ id: 'evt_f', event: 'payment.failed' })), 'ignored');
      assert.equal(await ledger.applyEvent(confirmed({ id: 'evt_e', event: 'payment.expired' })), 'ignored');
      assert.equal(await ledger.applyEvent(confirmed({ id: 'evt_u', externalProductId: 'golden_rod' })), 'unknown_product');
      assert.equal(await ledger.applyEvent(confirmed({ id: 'evt_n', playerId: null })), 'no_player');
      assert.deepEqual(await ledger.grantsFor('tg_1001'), []);
      // an event id seen once stays seen, whatever it did
      assert.equal(await ledger.applyEvent(confirmed({ id: 'evt_f' })), 'duplicate_event');
    } finally {
      await ledger.close();
    }
  });

  test(`${name} ledger: restores from entitlements, skipping revoked ones and ones already recorded`, { skip }, async () => {
    const ledger = await open();
    try {
      const entitlement = { id: 'ent_1', paymentId: 'pay_7', externalProductId: 'tidecaller_rod', playerId: 'tg_1001', revokedAt: null };
      assert.equal(await ledger.restore(entitlement), true);
      assert.equal(await ledger.restore(entitlement), false);
      assert.equal(await ledger.restore({ ...entitlement, id: 'ent_2', paymentId: 'pay_8', revokedAt: '2026-10-01T00:00:00Z' }), false);
      // the webhook arriving afterwards does not deliver it a second time
      assert.equal(await ledger.applyEvent(confirmed({ id: 'evt_7', paymentId: 'pay_7', externalProductId: 'tidecaller_rod' })), 'duplicate_payment');
      assert.deepEqual((await ledger.grantsFor('tg_1001')).map((g) => g.paymentId), ['pay_7']);
    } finally {
      await ledger.close();
    }
  });

  test(`${name} ledger: a wallet restore delivers to the given player, once for anyone`, { skip }, async () => {
    const ledger = await open();
    try {
      // bought on Tamamogram with no player id: the player who proved the wallet receives it
      const site = { id: 'ent_3', paymentId: 'pay_9', externalProductId: 'kitsune_kasa', playerId: null, revokedAt: null };
      assert.equal(await ledger.restore(site, 'p_restorer'), true);
      assert.equal(await ledger.restore(site, 'tg_2002'), false);
      assert.deepEqual((await ledger.grantsFor('p_restorer')).map((g) => g.paymentId), ['pay_9']);
      assert.deepEqual(await ledger.grantsFor('tg_2002'), []);
      // already delivered to the player Tamamogram named: nobody else gets it again
      const named = { ...site, id: 'ent_4', paymentId: 'pay_10', playerId: 'tg_1001' };
      assert.equal(await ledger.restore(named), true);
      assert.equal(await ledger.restore(named, 'p_restorer'), false);
      assert.deepEqual((await ledger.grantsFor('p_restorer')).map((g) => g.paymentId), ['pay_9']);
    } finally {
      await ledger.close();
    }
  });

  test(`${name} ledger: an item bought with earned tokens is granted once, by its reference`, { skip }, async () => {
    const ledger = await open();
    try {
      const reward = { playerId: 'tg_1001', item: 'kitsune_kasa', reference: 'spend:tg_1001:kitsune_kasa', amount: '20000000000', mode: 'live' };
      assert.equal(await ledger.grantReward(reward), 'granted');
      assert.equal(await ledger.grantReward(reward), 'duplicate_payment');
      assert.deepEqual((await ledger.grantsFor('tg_1001')).map((g) => [g.paymentId, g.item]), [['reward:spend:tg_1001:kitsune_kasa', 'kitsune_kasa']]);
      assert.equal(await ledger.grantReward({ ...reward, reference: 'spend:tg_1001:golden_rod', item: 'golden_rod' }), 'unknown_product');
    } finally {
      await ledger.close();
    }
  });

  test(`${name} ledger: an NFT's contents are handed out once per NFT, ever, whoever holds it next`, { skip }, async () => {
    const ledger = await open();
    try {
      assert.equal(await ledger.claimNft({ nft: NFT_A, playerId: 'tg_1001', item: 'dragon_scale' }), 'granted');
      assert.equal(await ledger.claimNft({ nft: NFT_A, playerId: 'tg_1001', item: 'dragon_scale' }), 'duplicate_payment');
      // sold on: the next holder restores it and gets nothing
      assert.equal(await ledger.claimNft({ nft: NFT_A, playerId: 'tg_2002', item: 'dragon_scale' }), 'duplicate_payment');
      assert.equal(await ledger.claimNft({ nft: NFT_B, playerId: 'tg_2002', item: 'dragon_scale' }), 'granted');
      assert.equal(await ledger.claimNft({ nft: `0:${'c3'.repeat(32)}`, playerId: 'tg_2002', item: 'golden_rod' }), 'unknown_product');
      assert.deepEqual((await ledger.grantsFor('tg_1001')).map((g) => [g.paymentId, g.item]), [[`nft:${NFT_A}`, 'dragon_scale']]);
      assert.deepEqual((await ledger.grantsFor('tg_2002')).map((g) => g.paymentId), [`nft:${NFT_B}`]);
    } finally {
      await ledger.close();
    }
  });

  test(`${name} ledger: a lasting item is held through its NFT by one player at a time`, { skip }, async () => {
    const ledger = await open();
    try {
      assert.equal(await ledger.holdNft({ nft: NFT_A, playerId: 'tg_1001', item: 'kitsune_kasa', wallet: WALLET_1 }), 'held');
      assert.equal(await ledger.holdNft({ nft: NFT_A, playerId: 'tg_1001', item: 'kitsune_kasa', wallet: WALLET_1 }), 'kept');
      assert.equal(await ledger.holdNft({ nft: NFT_B, playerId: 'tg_1001', item: 'tidecaller_rod', wallet: WALLET_1 }), 'held');
      const mine = await ledger.nftHoldings('tg_1001');
      assert.deepEqual(mine.map((h) => [h.nft, h.item, h.wallet]).sort(),
        [[NFT_A, 'kitsune_kasa', WALLET_1], [NFT_B, 'tidecaller_rod', WALLET_1]]);
      assert.ok(mine.every((h) => !Number.isNaN(Date.parse(h.heldSince))));
      // not a purchase: nothing in grantsFor, and owns() stays about purchases
      assert.deepEqual(await ledger.grantsFor('tg_1001'), []);
      assert.equal(await ledger.owns('tg_1001', 'kitsune_kasa'), false);
      // NFT_A sold to a wallet tg_2002 proves: it moves, and only its holder can release it
      assert.equal(await ledger.holdNft({ nft: NFT_A, playerId: 'tg_2002', item: 'kitsune_kasa', wallet: WALLET_2 }), 'moved');
      assert.deepEqual((await ledger.nftHoldings('tg_1001')).map((h) => h.nft), [NFT_B]);
      assert.equal(await ledger.releaseNft({ nft: NFT_A, playerId: 'tg_1001' }), false);
      assert.deepEqual((await ledger.nftHoldings('tg_2002')).map((h) => [h.nft, h.wallet]), [[NFT_A, WALLET_2]]);
      assert.equal(await ledger.releaseNft({ nft: NFT_A, playerId: 'tg_2002' }), true);
      assert.equal(await ledger.releaseNft({ nft: NFT_A, playerId: 'tg_2002' }), false);
      assert.deepEqual(await ledger.nftHoldings('tg_2002'), []);
    } finally {
      await ledger.close();
    }
  });

  test(`${name} ledger: a payment that minted an NFT records its event, not a purchase`, { skip }, async () => {
    const ledger = await open();
    try {
      assert.equal(await ledger.applyEvent(confirmed({ nft: { collection: 'EQ_x' } }), { heldAsNft: true }), 'held_as_nft');
      assert.equal(await ledger.applyEvent(confirmed(), { heldAsNft: true }), 'duplicate_event');
      assert.deepEqual(await ledger.grantsFor('tg_1001'), []);
      // failures stay failures
      assert.equal(await ledger.applyEvent(confirmed({ id: 'evt_f', event: 'payment.failed' }), { heldAsNft: true }), 'ignored');
    } finally {
      await ledger.close();
    }
  });

  test(`${name} ledger: a payment is linked to the NFT it minted once, and an NFT to one payment`, { skip }, async () => {
    const ledger = await open();
    try {
      assert.equal(await ledger.mintOf('pay_1'), null);
      assert.equal(await ledger.mintOfNft(NFT_A), null);
      assert.equal(await ledger.linkMint({ paymentId: 'pay_1', nft: NFT_A, playerId: 'tg_1001', item: 'kitsune_kasa' }), true);
      // the same payment again, or the same NFT for another payment: refused
      assert.equal(await ledger.linkMint({ paymentId: 'pay_1', nft: NFT_B, playerId: 'tg_1001', item: 'kitsune_kasa' }), false);
      assert.equal(await ledger.linkMint({ paymentId: 'pay_2', nft: NFT_A, playerId: 'tg_2002', item: 'kitsune_kasa' }), false);
      const link = { paymentId: 'pay_1', nft: NFT_A, playerId: 'tg_1001', item: 'kitsune_kasa' };
      assert.deepEqual(await ledger.mintOf('pay_1'), link);
      assert.deepEqual(await ledger.mintOfNft(NFT_A), link);
      assert.equal(await ledger.linkMint({ paymentId: 'pay_3', nft: NFT_B, playerId: 'tg_1001', item: 'dragon_scale' }), true);
      assert.deepEqual((await ledger.mintsFor('tg_1001')).sort((a, b) => a.paymentId.localeCompare(b.paymentId)), [
        { paymentId: 'pay_1', nft: NFT_A, item: 'kitsune_kasa' },
        { paymentId: 'pay_3', nft: NFT_B, item: 'dragon_scale' },
      ]);
      assert.deepEqual(await ledger.mintsFor('tg_2002'), []);
      // a link is not a purchase
      assert.deepEqual(await ledger.grantsFor('tg_1001'), []);
    } finally {
      await ledger.close();
    }
  });

  test(`${name} ledger: one check-in per player per day, and the latest one is remembered`, { skip }, async () => {
    const ledger = await open();
    try {
      assert.equal(await ledger.lastCheckin('tg_1001'), null);
      assert.equal(await ledger.recordCheckin({ playerId: 'tg_1001', day: '2026-12-01', streak: 1, amount: '10' }), true);
      assert.equal(await ledger.recordCheckin({ playerId: 'tg_1001', day: '2026-12-02', streak: 2, amount: '10' }), true);
      assert.equal(await ledger.recordCheckin({ playerId: 'tg_1001', day: '2026-12-02', streak: 9, amount: '99' }), false);
      assert.deepEqual(await ledger.lastCheckin('tg_1001'), { day: '2026-12-02', streak: 2 });
      assert.equal(await ledger.lastCheckin('tg_2002'), null);
    } finally {
      await ledger.close();
    }
  });
}

test('postgres ledger: the same event delivered concurrently is recorded exactly once', {
  skip: DATABASE_URL ? false : 'set TEST_DATABASE_URL to run against Postgres',
}, async () => {
  const ledger = await implementations.postgres();
  try {
    const outcomes = await Promise.all(Array.from({ length: 8 }, () => ledger.applyEvent(confirmed())));
    assert.equal(outcomes.filter((o) => o === 'granted').length, 1);
    assert.equal(outcomes.filter((o) => o === 'duplicate_event').length, 7);
    const client = new pg.Client({ connectionString: DATABASE_URL });
    await client.connect();
    const { rows } = await client.query('select player_id, item, amount::text, mode, source from fishing_terrains.purchases');
    await client.end();
    assert.deepEqual(rows, [{ player_id: 'tg_1001', item: 'kitsune_kasa', amount: '3000000000', mode: 'test', source: 'webhook' }]);
  } finally {
    await ledger.close();
  }
});

test('postgres ledger: two restores of one NFT at once leave one holder', {
  skip: DATABASE_URL ? false : 'set TEST_DATABASE_URL to run against Postgres',
}, async () => {
  const ledger = await implementations.postgres();
  try {
    const outcomes = await Promise.all(['tg_1', 'tg_2', 'tg_3', 'tg_4'].map((playerId) =>
      ledger.holdNft({ nft: NFT_A, playerId, item: 'kitsune_kasa', wallet: WALLET_1 })));
    assert.equal(outcomes.filter((o) => o === 'held').length, 1);
    const { rows } = await ledger.pool.query('select count(*)::int as n from fishing_terrains.nft_holdings');
    assert.equal(rows[0].n, 1);
  } finally {
    await ledger.close();
  }
});

test('postgres ledger: a database from before NFTs takes NFT contents after the schema runs again', {
  skip: DATABASE_URL ? false : 'set TEST_DATABASE_URL to run against Postgres',
}, async () => {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    // the purchases table as the rewards release left it: 'reward' allowed, 'nft' not, no nft_holdings
    await client.query('drop schema if exists fishing_terrains_old cascade');
    await client.query(`create schema fishing_terrains_old;
      create table fishing_terrains_old.purchases (
        payment_id text primary key, player_id text not null, item text not null,
        source text not null, event_id text, entitlement_id text, amount numeric(40, 0),
        mode text check (mode in ('test', 'live')), granted_at timestamptz not null default now(),
        constraint purchases_source_check check (source in ('webhook', 'entitlement', 'reward')));
      insert into fishing_terrains_old.purchases (payment_id, player_id, item, source) values ('pay_old', 'tg_1', 'kitsune_kasa', 'webhook')`);
    const ledger = new PgLedger({ connectionString: DATABASE_URL, schema: 'fishing_terrains_old' });
    try {
      await ledger.ready;
      assert.equal(await ledger.claimNft({ nft: NFT_A, playerId: 'tg_1', item: 'dragon_scale' }), 'granted');
      assert.equal(await ledger.holdNft({ nft: NFT_B, playerId: 'tg_1', item: 'kitsune_kasa', wallet: WALLET_1 }), 'held');
      assert.deepEqual((await ledger.grantsFor('tg_1')).map((g) => g.paymentId).sort(), ['nft:' + NFT_A, 'pay_old']);
      // and running the schema a third time changes nothing
      await ledger.pool.query(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8').replaceAll('{{schema}}', 'fishing_terrains_old'));
      assert.equal((await ledger.nftHoldings('tg_1')).length, 1);
    } finally {
      await ledger.close();
    }
    await client.query('drop schema fishing_terrains_old cascade');
  } finally {
    await client.end();
  }
});
