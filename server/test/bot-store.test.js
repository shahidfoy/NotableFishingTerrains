// The bot store contract, run against both implementations. The Postgres half runs when
// TEST_DATABASE_URL points at a database it may freely write to (its tables are emptied first):
//   TEST_DATABASE_URL=postgres://postgres@localhost:5432/shop_test npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PgLedger } from '../src/pg-ledger.js';
import { FileBotStore, PgBotStore } from '../src/bot/store.js';

const DATABASE_URL = process.env.TEST_DATABASE_URL;

const implementations = {
  file: async () => ({ store: new FileBotStore(join(mkdtempSync(join(tmpdir(), 'nft-botstore-')), 'bot.json')), close: async () => {} }),
  postgres: async () => {
    const ledger = new PgLedger({ connectionString: DATABASE_URL });
    await ledger.ready;
    await ledger.pool.query('truncate fishing_terrains.bot_users, fishing_terrains.achievements, fishing_terrains.bot_broadcasts');
    return { store: new PgBotStore(ledger), close: () => ledger.close() };
  },
};

for (const [name, open] of Object.entries(implementations)) {
  const skip = name === 'postgres' && !DATABASE_URL ? 'set TEST_DATABASE_URL to run against Postgres' : false;

  test(`${name} bot store: users, preferences and blocking`, { skip }, async () => {
    const { store, close } = await open();
    try {
      assert.equal(await store.getUser(1), null);
      await store.upsertUser({ id: 1, firstName: 'Ada', languageCode: 'en', canWrite: false });
      assert.deepEqual(pick(await store.getUser(1)), { id: 1, firstName: 'Ada', started: false, canWrite: false, news: true, achievementAlerts: true, blockedAt: null });
      // a later report without a name or an opinion on write access keeps what was known
      await store.upsertUser({ id: 1, started: true });
      assert.deepEqual(pick(await store.getUser(1)), { id: 1, firstName: 'Ada', started: true, canWrite: false, news: true, achievementAlerts: true, blockedAt: null });

      await store.setPrefs(1, { news: false });
      await store.setPrefs(1, { achievementAlerts: false });
      const prefs = await store.getUser(1);
      assert.equal(prefs.news, false);
      assert.equal(prefs.achievementAlerts, false);

      await store.markBlocked(1);
      assert.ok((await store.getUser(1)).blockedAt);
      await store.upsertUser({ id: 1, started: true }); // pressed /start again: unblocked
      assert.equal((await store.getUser(1)).blockedAt, null);
    } finally {
      await close();
    }
  });

  test(`${name} bot store: achievements are recorded once and returned in order`, { skip }, async () => {
    const { store, close } = await open();
    try {
      assert.deepEqual(await store.recordAchievements('tg_1', ['first_catch', 'species_10', 'first_catch']), ['first_catch', 'species_10']);
      assert.deepEqual(await store.recordAchievements('tg_1', ['species_10', 'coins_10k']), ['coins_10k']);
      assert.deepEqual(await store.recordAchievements('tg_1', []), []);
      assert.deepEqual(await store.recordAchievements('tg_2', ['first_catch']), ['first_catch']);
      assert.deepEqual((await store.achievementsFor('tg_1')).map((a) => a.id).sort(), ['coins_10k', 'first_catch', 'species_10']);
    } finally {
      await close();
    }
  });

  test(`${name} bot store: recipients are reachable users who want news, in id order`, { skip }, async () => {
    const { store, close } = await open();
    try {
      await store.upsertUser({ id: 30, started: true });
      await store.upsertUser({ id: 10, canWrite: true });
      await store.upsertUser({ id: 20, started: true });
      await store.upsertUser({ id: 40, canWrite: false }); // never allowed
      await store.upsertUser({ id: 50, started: true });
      await store.markBlocked(50);
      await store.upsertUser({ id: 60, started: true });
      await store.setPrefs(60, { news: false });
      assert.deepEqual((await store.recipients(0, 10)).map((u) => u.id), [10, 20, 30]);
      assert.deepEqual((await store.recipients(10, 1)).map((u) => u.id), [20]);
    } finally {
      await close();
    }
  });

  test(`${name} bot store: a broadcast is claimed by one, resumes after its lease, and finishes for good`, { skip }, async () => {
    const { store, close } = await open();
    try {
      assert.deepEqual(await store.claimBroadcast('news-1', 60_000), { cursor: 0, sent: 0, failed: 0 });
      assert.equal(await store.claimBroadcast('news-1', 60_000), null, 'held by the first claimant');
      await store.saveBroadcast('news-1', { cursor: 20, sent: 2, failed: 1 }, -1_000); // lease already over
      assert.deepEqual(await store.claimBroadcast('news-1', 60_000), { cursor: 20, sent: 2, failed: 1 });
      await store.finishBroadcast('news-1', { cursor: 30, sent: 3, failed: 1 });
      assert.equal(await store.claimBroadcast('news-1', 60_000), null, 'finished');
    } finally {
      await close();
    }
  });
}

const pick = ({ id, firstName, started, canWrite, news, achievementAlerts, blockedAt }) =>
  ({ id, firstName, started, canWrite, news, achievementAlerts, blockedAt });
