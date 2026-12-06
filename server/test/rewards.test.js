import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { FileLedger } from '../src/ledger.js';
import { signSession } from '../src/auth.js';
import { dailyAmount, parseSchedule, toUnits } from '../src/rewards.js';

const BOT_TOKEN = '123456:test-bot-token';
const quiet = { info() {}, warn() {}, error() {} };
const TOKEN = { master: 'EQ_tonfish', symbol: 'TONFISH', decimals: 9 };
const amount = (units) => ({ units: String(units), display: (Number(BigInt(units)) / 1e9).toString() });

/** A fake Tamamo rewards API with a real little ledger: credits are idempotent on reference. */
function fakeTamamo({ priceUnits = 150_000_000_000n, refuse = null } = {}) {
  const entries = new Map(); // reference -> { playerId, units }
  const topups = new Map(); // reference -> top-up
  const calls = [];
  const balance = (p) => [...entries.values()].filter((e) => e.playerId === p).reduce((a, e) => a + e.units, 0n);
  const ok = (body) => new Response(JSON.stringify(body), { status: 200 });
  const fail = (status, code, message) => new Response(JSON.stringify({ error: { code, message } }), { status });
  const fetch = async (url, init = {}) => {
    const { pathname } = new URL(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method ?? 'GET', pathname, body, auth: init.headers?.Authorization });
    if (pathname === '/api/v1/entitlements') return ok({ object: 'list', data: [] });
    if (refuse && pathname === refuse.path) return fail(409, refuse.code, refuse.message);
    if (pathname.startsWith('/api/v1/rewards/players/')) {
      const p = decodeURIComponent(pathname.split('/').pop());
      return ok({ object: 'reward_player', playerId: p, token: TOKEN, balance: amount(balance(p)), earnedToday: amount(0),
        dailyCap: null, minWithdrawal: amount(0), withdrawalDelaySeconds: 86400, recent: [], withdrawals: [], topups: true });
    }
    if (pathname === '/api/v1/rewards/topups') {
      const t = topups.get(body.reference) ?? { id: `rtu_${topups.size + 1}`, playerId: body.playerId, status: 'pending', amount: amount(body.amount), credited: amount(0) };
      topups.set(body.reference, t);
      return ok({ object: 'reward_topup_result', topup: t, transactionRequest: { validUntil: 1, messages: [{ address: 'EQ_jw', amount: '50000000', payload: 'te6' }] }, replayed: false });
    }
    if (pathname.startsWith('/api/v1/rewards/topups/')) {
      const t = [...topups.values()].find((x) => x.id === decodeURIComponent(pathname.split('/').pop()));
      return t ? ok(t) : fail(404, 'TOPUP_NOT_FOUND', 'no');
    }
    const replay = entries.get(body?.reference);
    if (pathname === '/api/v1/rewards/credits') {
      if (!replay) entries.set(body.reference, { playerId: body.playerId, units: BigInt(body.amount) });
      return ok({ entry: { kind: 'credit', amount: amount(body.amount) }, balance: amount(balance(body.playerId)), replayed: !!replay });
    }
    if (pathname === '/api/v1/rewards/spends') {
      if (!replay) {
        if (balance(body.playerId) < priceUnits) return fail(409, 'REWARD_BALANCE_TOO_LOW', 'not enough');
        entries.set(body.reference, { playerId: body.playerId, units: -priceUnits });
      }
      return ok({ entry: { kind: 'spend', amount: amount(-priceUnits) }, balance: amount(balance(body.playerId)), replayed: !!replay });
    }
    if (pathname === '/api/v1/rewards/withdrawals') {
      const all = balance(body.playerId);
      entries.set(body.reference, { playerId: body.playerId, units: -all });
      return ok({ withdrawal: { id: 'rwd_1', status: 'requested', amount: amount(all) }, balance: amount(0) });
    }
    return fail(404, 'NOT_FOUND', 'no');
  };
  /** The chain delivering a top-up: Tamamo credits what arrived. */
  const arrive = (id) => {
    const t = [...topups.values()].find((x) => x.id === id);
    t.status = 'credited';
    t.credited = t.amount;
    entries.set(`tamamo:topup:${id}`, { playerId: t.playerId, units: BigInt(t.amount.units) });
  };
  return { fetch, calls, arrive };
}

async function start(tamamo, env = {}) {
  const ledger = new FileLedger(join(mkdtempSync(join(tmpdir(), 'nft-rewards-')), 'shop.json'));
  const server = createApp({
    TAMAMO_SECRET_KEY: 'tm_test_sk_' + 'a'.repeat(43),
    TAMAMO_API_URL: 'https://tamamo.test',
    PUBLIC_URL: 'https://fish.example',
    TELEGRAM_BOT_TOKEN: BOT_TOKEN,
    REWARDS: 'true',
    REWARD_DAILY: '10,15,20.5',
    ...env,
  }, { ledger, fetch: tamamo.fetch, log: quiet });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, ledger, close: () => new Promise((r) => server.close(r)) };
}

const as42 = { 'X-Player-Session': signSession(42, BOT_TOKEN) };
const post = (base, path, body = {}, headers = as42) =>
  fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('the streak schedule and decimal amounts', () => {
  const schedule = parseSchedule('10, 15, 20.5');
  assert.deepEqual([1, 2, 3, 9].map((d) => dailyAmount(schedule, d)), ['10', '15', '20.5', '20.5']);
  assert.equal(toUnits('20.5', 9), '20500000000');
  assert.equal(toUnits('7', 0), '7');
  assert.equal(toUnits('0.0000000001', 9), null);
  assert.equal(parseSchedule('ten'), null);
});

test('only Telegram players earn: an anonymous browser player is asked to sign in', async () => {
  const app = await start(fakeTamamo());
  try {
    const status = await (await fetch(`${app.base}/api/rewards`, { headers: { 'X-Player-Id': 'p_' + 'a'.repeat(22) } })).json();
    assert.deepEqual(status, { enabled: true, eligible: false, signIn: false });
    const res = await post(app.base, '/api/rewards/checkin', {}, { 'X-Player-Id': 'p_' + 'a'.repeat(22) });
    assert.equal(res.status, 403);
  } finally {
    await app.close();
  }
});

test('a daily check-in pays the streak day once, and spending delivers the item', async () => {
  const tamamo = fakeTamamo({ priceUnits: 20_000_000_000n });
  const app = await start(tamamo);
  try {
    let status = await (await fetch(`${app.base}/api/rewards`, { headers: as42 })).json();
    assert.equal(status.eligible, true);
    assert.equal(status.checkedInToday, false);
    assert.equal(status.nextReward, '10');

    // Yesterday was day 1 of a streak, so today is day 2.
    await app.ledger.recordCheckin({ playerId: 'tg_42', day: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), streak: 1, amount: '1' });
    const first = await (await post(app.base, '/api/rewards/checkin')).json();
    assert.equal(first.streak, 2);
    assert.equal(first.credited.units, '15000000000');
    const credit = tamamo.calls.find((c) => c.pathname === '/api/v1/rewards/credits');
    assert.match(credit.body.reference, /^checkin:tg_42:\d{4}-\d{2}-\d{2}$/);
    assert.equal(credit.auth, 'Bearer tm_test_sk_' + 'a'.repeat(43));
    assert.equal((await post(app.base, '/api/rewards/checkin')).status, 409, 'once a day');
    status = await (await fetch(`${app.base}/api/rewards`, { headers: as42 })).json();
    assert.equal(status.checkedInToday, true);
    assert.equal(status.streak, 2);
    assert.equal(status.nextReward, '20.5');

    // 15 earned (plus nothing else) is not enough for a 20-token item.
    assert.equal((await post(app.base, '/api/rewards/spend', { productId: 'kitsune_kasa' })).status, 409);
    await app.ledger.recordCheckin({ playerId: 'tg_99', day: '2000-01-01', streak: 1, amount: '1' }); // unrelated
    // Top up through Tamamo directly (as another check-in would), then buy.
    await tamamo.fetch('https://tamamo.test/api/v1/rewards/credits', { method: 'POST', body: JSON.stringify({ playerId: 'tg_42', amount: '10000000000', reference: 'extra' }) });
    const bought = await (await post(app.base, '/api/rewards/spend', { productId: 'kitsune_kasa' })).json();
    assert.deepEqual(bought.items.map((g) => g.item), ['kitsune_kasa']);
    assert.equal(bought.balance.units, '5000000000');
    assert.equal((await post(app.base, '/api/rewards/spend', { productId: 'kitsune_kasa' })).status, 409, 'owned once');
    const inv = await (await fetch(`${app.base}/api/shop/inventory`, { headers: as42 })).json();
    assert.deepEqual(inv.items.map((g) => [g.item, g.paymentId]), [['kitsune_kasa', 'reward:spend:tg_42:kitsune_kasa']]);

    const out = await (await post(app.base, '/api/rewards/withdraw', { address: 'UQ_player' })).json();
    assert.equal(out.withdrawal.amount.units, '5000000000');
    assert.equal(out.balance.units, '0');
  } finally {
    await app.close();
  }
});

test('a supply pack can be bought again and again from earned tokens, one spend per attempt', async () => {
  const tamamo = fakeTamamo({ priceUnits: 100_000_000_000n });
  const app = await start(tamamo);
  try {
    await tamamo.fetch('https://tamamo.test/api/v1/rewards/credits', { method: 'POST', body: JSON.stringify({ playerId: 'tg_42', amount: '250000000000', reference: 'extra' }) });
    const buy = (key) => post(app.base, '/api/rewards/spend', { productId: 'wood_100' }, { ...as42, 'Idempotency-Key': key });
    assert.equal((await buy('a1')).status, 200);
    const again = await (await buy('a1')).json(); // a retry of the same tap pays nothing more
    assert.equal(again.balance.units, '150000000000');
    const second = await (await buy('a2')).json();
    assert.equal(second.balance.units, '50000000000');
    assert.deepEqual(second.items.map((g) => g.paymentId), ['reward:spend:tg_42:wood_100:a1', 'reward:spend:tg_42:wood_100:a2']);
    const short = await buy('a3');
    assert.equal(short.status, 409);
    assert.equal((await short.json()).error, 'REWARD_BALANCE_TOO_LOW');
  } finally {
    await app.close();
  }
});

test('a top-up offers only the configured amounts, goes to Tamamo in base units, and reports when it arrived', async () => {
  const tamamo = fakeTamamo();
  const app = await start(tamamo, { REWARD_TOPUPS: '1000,5000,25000' });
  try {
    const status = await (await fetch(`${app.base}/api/rewards`, { headers: as42 })).json();
    assert.deepEqual(status.topups, ['1000', '5000', '25000']);
    assert.equal((await post(app.base, '/api/rewards/topup', { amount: '1', wallet: 'UQ_w' })).status, 400, 'no dust');
    const asked = await (await post(app.base, '/api/rewards/topup', { amount: '5000', wallet: 'UQ_w' }, { ...as42, 'Idempotency-Key': 'k1' })).json();
    assert.equal(asked.status, 'pending');
    assert.ok(asked.transactionRequest.messages.length);
    const call = tamamo.calls.find((c) => c.pathname === '/api/v1/rewards/topups');
    assert.deepEqual(call.body, { playerId: 'tg_42', wallet: 'UQ_w', amount: '5000000000000', reference: 'topup:tg_42:k1' });

    const poll = () => fetch(`${app.base}/api/rewards/topup?id=${asked.id}`, { headers: as42 });
    assert.equal((await (await poll()).json()).status, 'pending');
    tamamo.arrive(asked.id);
    const done = await (await poll()).json();
    assert.equal(done.status, 'credited');
    assert.equal(done.balance.units, '5000000000000');
    // someone else's top-up is not theirs to read
    const other = { 'X-Player-Session': signSession(7, BOT_TOKEN) };
    assert.equal((await fetch(`${app.base}/api/rewards/topup?id=${asked.id}`, { headers: other })).status, 404);
  } finally {
    await app.close();
  }
});

test('top-ups offer 1,000 / 5,000 / 25,000 by default, and REWARD_TOPUPS=off turns them off', async () => {
  const on = await start(fakeTamamo());
  try {
    assert.deepEqual((await (await fetch(`${on.base}/api/rewards`, { headers: as42 })).json()).topups, ['1000', '5000', '25000']);
  } finally {
    await on.close();
  }
  const app = await start(fakeTamamo(), { REWARD_TOPUPS: 'off' });
  try {
    assert.deepEqual((await (await fetch(`${app.base}/api/rewards`, { headers: as42 })).json()).topups, []);
    assert.equal((await post(app.base, '/api/rewards/topup', { amount: '1000', wallet: 'UQ_w' })).status, 400);
  } finally {
    await app.close();
  }
});

test('a refused credit leaves the check-in open, and says why', async () => {
  const app = await start(fakeTamamo({ refuse: { path: '/api/v1/rewards/credits', code: 'REWARD_POOL_EMPTY', message: 'needs funding' } }));
  try {
    const res = await post(app.base, '/api/rewards/checkin');
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error, 'REWARD_POOL_EMPTY');
    assert.equal(await app.ledger.lastCheckin('tg_42'), null);
  } finally {
    await app.close();
  }
});

test('rewards are off unless REWARDS=true', async () => {
  const app = await start(fakeTamamo(), { REWARDS: 'false' });
  try {
    assert.deepEqual(await (await fetch(`${app.base}/api/rewards`, { headers: as42 })).json(), { enabled: false });
  } finally {
    await app.close();
  }
});
