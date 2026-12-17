import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { FileLedger } from '../src/ledger.js';
import { FileBotStore } from '../src/bot/store.js';
import { signInitData } from '../src/telegram.js';
import { BADGE_RARITIES, CATCH_BADGES, CatchBadgeAwarder, KEY_PATTERN, catchBadge, keyMode } from '../src/catch-badges.js';

const SECRET_KEY = 'tm_test_sk_' + 'a'.repeat(43);
const BOT_TOKEN = '123456:test-bot-token';
const quiet = { info() {}, warn() {}, error() {} };

test('there is a badge for every legendary and mythic species, in the game\'s order, within Tamamo limits', () => {
  const content = readFileSync(new URL('../../client/src/data/content.ts', import.meta.url), 'utf8');
  const block = content.slice(content.indexOf('const SPECIES_BASE'), content.indexOf('export const SPECIES:'));
  const fromClient = [...block.matchAll(/\{ id: '([a-z0-9]+)', name: (['"])(.+?)\2, rarity: '([a-z]+)'/g)]
    .map((m) => [m[1], m[3], m[4]]);
  assert.ok(fromClient.length >= 60, 'parsed the client species');
  const rare = fromClient.filter(([, , rarity]) => BADGE_RARITIES.includes(rarity));
  assert.ok(rare.length <= 30, 'fits Tamamo\'s default of 30 custom badges');
  assert.deepEqual(CATCH_BADGES.map((b) => [b.species, b.name, b.rarity]), rare);
  assert.equal(new Set(CATCH_BADGES.map((b) => b.key)).size, CATCH_BADGES.length);
  for (const b of CATCH_BADGES) {
    assert.match(b.key, KEY_PATTERN);
    assert.ok(b.name.length <= 40, b.name);
    assert.ok(b.description.length > 0 && b.description.length <= 140, b.description);
    assert.ok(existsSync(new URL(`../../${b.art}`, import.meta.url)), `art for ${b.key}`);
  }
  assert.equal(catchBadge('megalodon').key, 'catch-megalodon');
  assert.equal(catchBadge('anchovy'), null); // common: no badge
  assert.equal(catchBadge('nope'), null);
  assert.equal(catchBadge({}), null);
});

test('the key says the mode', () => {
  assert.equal(keyMode('tm_live_sk_x'), 'live');
  assert.equal(keyMode('tm_test_sk_x'), 'test');
});

/** A fake Tamamo badges API: `made` are the badges created on Tamamogram. */
function fakeTamamo({ made = CATCH_BADGES.map((b) => b.key), fail = {} } = {}) {
  const awards = [];
  const fetch = async (url, init = {}) => {
    const { pathname } = new URL(url);
    const m = pathname.match(/^\/api\/v1\/badges\/([^/]+)\/awards$/);
    if (init.method === 'POST' && m) {
      const key = decodeURIComponent(m[1]);
      if (fail[key]) return new Response(JSON.stringify({ error: { code: fail[key], message: fail[key] } }), { status: fail[key] === 'RATE_LIMITED' ? 429 : 503 });
      if (!made.includes(key)) return new Response(JSON.stringify({ error: { code: 'BADGE_NOT_FOUND', message: 'no badge' } }), { status: 404 });
      const body = JSON.parse(init.body);
      awards.push({ key, ...body, auth: init.headers?.Authorization ?? init.headers?.authorization });
      return new Response(JSON.stringify({ object: 'badge_award', badge: key, mode: 'test', playerId: `tg_${body.telegramId}`, telegramId: String(body.telegramId), onTamamo: false, awardedAt: new Date().toISOString(), created: true }), { status: 201 });
    }
    return new Response(JSON.stringify({ error: { code: 'NOT_FOUND' } }), { status: 404 });
  };
  return { fetch, awards };
}

async function start(env = {}, tamamoOptions) {
  const dir = mkdtempSync(join(tmpdir(), 'nft-badges-'));
  const ledger = new FileLedger(join(dir, 'shop.json'));
  const tamamo = fakeTamamo(tamamoOptions);
  const server = createApp({
    TAMAMO_SECRET_KEY: SECRET_KEY,
    TAMAMO_API_URL: 'https://tamamo.test',
    PUBLIC_URL: 'https://fish.example',
    TELEGRAM_BOT_TOKEN: BOT_TOKEN,
    CATCH_BADGES: 'true',
    ...env,
  }, { ledger, botStore: new FileBotStore(join(dir, 'bot.json')), fetch: tamamo.fetch, log: quiet, announcements: [] });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { ledger, base, awards: tamamo.awards, close: () => new Promise((r) => server.close(r)) };
}

const initData = (id, token = BOT_TOKEN) =>
  signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id, first_name: 'Ann' }) }, token);

const report = (base, caught, headers) => fetch(`${base}/api/badges/catches`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ caught }),
});

test('a Telegram player earns the badge of each species in their journal, once', async () => {
  const app = await start();
  try {
    const who = { 'X-Telegram-Init-Data': initData(4242) };
    let res = await report(app.base, ['marlin', 'megalodon', 'not-a-fish', 'anchovy', 'marlin'], who);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { awarded: ['catch-marlin', 'catch-megalodon'], pending: 0, retry: false });
    assert.deepEqual(app.awards.map((a) => [a.key, a.telegramId]), [['catch-marlin', 4242], ['catch-megalodon', 4242]]);
    assert.equal(app.awards[0].auth, `Bearer ${SECRET_KEY}`);

    // the whole journal again, plus one new catch: only the new one goes to Tamamo
    res = await report(app.base, ['anchovy', 'marlin', 'megalodon', 'narwhal'], who);
    assert.deepEqual((await res.json()).awarded, ['catch-narwhal']);
    assert.equal(app.awards.length, 3);
    assert.deepEqual((await app.ledger.catchBadgesFor('tg_4242', 'test')).sort(), ['catch-marlin', 'catch-megalodon', 'catch-narwhal']);
  } finally {
    await app.close();
  }
});

test('a badge not made on Tamamogram yet is skipped, and awarded once it exists', async () => {
  const made = ['catch-marlin'];
  const app = await start({}, { made });
  try {
    const who = { 'X-Telegram-Init-Data': initData(7) };
    let body = await (await report(app.base, ['marlin', 'kraken'], who)).json();
    assert.deepEqual(body, { awarded: ['catch-marlin'], pending: 0, retry: false });
    made.push('catch-kraken'); // the developer creates it in Payments > Badges
    body = await (await report(app.base, ['marlin', 'kraken'], who)).json();
    assert.deepEqual(body.awarded, ['catch-kraken']);
  } finally {
    await app.close();
  }
});

test('only verified Telegram players, and nothing when catch badges are off', async () => {
  const app = await start();
  try {
    assert.equal((await report(app.base, ['marlin'], { 'X-Telegram-Init-Data': initData(1, '999:other-bot') })).status, 401);
    // an anonymous browser player: no Telegram account to put the badge on
    const res = await report(app.base, ['marlin'], {});
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'SIGN_IN_REQUIRED');
    assert.equal(app.awards.length, 0);
  } finally {
    await app.close();
  }
  for (const env of [{ CATCH_BADGES: '' }, { TAMAMO_SECRET_KEY: '' }, { TELEGRAM_BOT_TOKEN: '' }]) {
    const off = await start(env);
    try {
      const res = await report(off.base, ['marlin'], { 'X-Telegram-Init-Data': initData(1) });
      assert.equal(res.status, 404, JSON.stringify(env));
      assert.equal((await res.json()).error, 'CATCH_BADGES_OFF');
    } finally {
      await off.close();
    }
  }
});

test('a Tamamo error stops the report and the next one carries on', async () => {
  const awarded = [];
  let busy = true;
  const badges = {
    award: async (key, player) => {
      if (key === 'catch-narwhal' && busy) throw Object.assign(new Error('slow down'), { code: 'RATE_LIMITED' });
      awarded.push([key, player.telegramId]);
      return { mode: 'live' };
    },
  };
  const dir = mkdtempSync(join(tmpdir(), 'nft-badges-'));
  const store = new FileLedger(join(dir, 'shop.json'));
  const awarder = new CatchBadgeAwarder({ badges, store, mode: 'live', log: quiet });
  let result = await awarder.report('55', ['marlin', 'narwhal', 'starwhale']);
  assert.deepEqual(result, { awarded: ['catch-marlin'], missing: [], pending: 2, stopped: 'RATE_LIMITED' });
  busy = false;
  result = await awarder.report('55', ['marlin', 'narwhal', 'starwhale']);
  assert.deepEqual(result.awarded, ['catch-narwhal', 'catch-starwhale']);
  assert.deepEqual(awarded, [['catch-marlin', 55], ['catch-narwhal', 55], ['catch-starwhale', 55]]);
  // recorded per mode: a test key starts over
  assert.deepEqual(await store.catchBadgesFor('tg_55', 'test'), []);
});
