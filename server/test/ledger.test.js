// The ledger contract, run against both implementations. The Postgres half runs when
// TEST_DATABASE_URL points at a database it may freely write to (its tables are emptied first):
//   TEST_DATABASE_URL=postgres://postgres@localhost:5432/shop_test npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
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
    await ledger.pool.query('truncate fishing_terrains.tamamo_events, fishing_terrains.purchases, fishing_terrains.open_payments, fishing_terrains.reward_checkins');
    return ledger;
  },
};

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
