import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signWebhookPayload } from '@tamamo/sdk/server';
import { createApp } from '../src/app.js';
import { FileLedger } from '../src/ledger.js';
import { FileBotStore } from '../src/bot/store.js';
import { sessionTelegramId, signSession } from '../src/auth.js';

const BOT_TOKEN = '123456:test-bot-token';
const HOOK = 'tg_hook_secret_for_tests';
const WEBHOOK_SECRET = 'whsec_shop_test_secret';
const quiet = { info() {}, warn() {}, error() {} };

async function start() {
  const dir = mkdtempSync(join(tmpdir(), 'nft-auth-'));
  const ledger = new FileLedger(join(dir, 'shop.json'));
  const botStore = new FileBotStore(join(dir, 'bot.json'));
  const calls = [];
  const telegramFetch = async (url, init) => {
    calls.push({ method: new URL(url).pathname.split('/').pop(), params: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }), { status: 200 });
  };
  const tamamoFetch = async () => new Response(JSON.stringify({ object: 'list', data: [], hasMore: false, total: 0 }), { status: 200 });
  const server = createApp({
    PUBLIC_URL: 'https://fish.example',
    TELEGRAM_BOT_TOKEN: BOT_TOKEN,
    TELEGRAM_WEBHOOK_SECRET: HOOK,
    TELEGRAM_BOT_USERNAME: '@FishBot',
    TAMAMO_SECRET_KEY: 'tm_test_sk_' + 'a'.repeat(43),
    TAMAMO_WEBHOOK_SECRET: WEBHOOK_SECRET,
    TAMAMO_API_URL: 'https://tamamo.test',
  }, { ledger, botStore, telegramFetch, fetch: tamamoFetch, log: quiet, announcements: [], sleep: async () => {} });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, ledger, botStore, calls, close: () => new Promise((r) => server.close(r)) };
}

const post = (base, path, body, headers = {}) => fetch(`${base}${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});
const tgUpdate = (base, body) => post(base, '/api/telegram/webhook', body, { 'X-Telegram-Bot-Api-Secret-Token': HOOK });
const from = (id, name) => ({ id, first_name: name, language_code: 'en' });
const startMessage = (text, user) => ({ update_id: 1, message: { message_id: 1, from: user, chat: { id: user.id, type: 'private' }, date: 0, text } });
const tap = (data, user) => ({ update_id: 2, callback_query: { id: 'q1', from: user, data, message: { message_id: 7, chat: { id: user.id } } } });

test('a browser player signs in with Telegram through the bot and keeps what they bought', async () => {
  const app = await start();
  try {
    // An anonymous browser player who bought a hat.
    const first = await fetch(`${app.base}/api/shop/inventory`);
    const webPlayer = (await first.json()).playerId;
    const asWeb = { 'X-Player-Id': webPlayer };
    const event = { id: 'evt_1', event: 'payment.confirmed', paymentId: 'pay_1', externalProductId: 'kitsune_kasa', playerId: webPlayer, amount: '1', currency: 'GRAM', mode: 'test' };
    const raw = JSON.stringify(event);
    await fetch(`${app.base}/api/tamamo/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Tamamo-Signature': signWebhookPayload(raw, WEBHOOK_SECRET) }, body: raw });

    const config = await (await fetch(`${app.base}/api/shop/config`)).json();
    assert.equal(config.telegramLogin, true);

    const login = await (await post(app.base, '/api/auth/telegram/start', {}, asWeb)).json();
    assert.match(login.url, /^https:\/\/t\.me\/FishBot\?start=login_[A-Za-z0-9_-]{32}$/);
    assert.match(login.code, /^\d{4}$/);
    const nonce = login.nonce;
    assert.equal((await (await post(app.base, '/api/auth/telegram/poll', { nonce }, asWeb)).json()).status, 'pending');

    // The bot asks to confirm, showing the code; nothing is approved by opening the link alone.
    await tgUpdate(app.base, startMessage(`/start login_${nonce}`, from(42, 'Ada')));
    const prompt = app.calls.find((c) => c.method === 'sendMessage');
    assert.match(prompt.params.text, new RegExp(`Code: <b>${login.code}</b>`));
    assert.equal(prompt.params.reply_markup.inline_keyboard[0][0].callback_data, `login:${nonce}`);
    assert.equal((await (await post(app.base, '/api/auth/telegram/poll', { nonce }, asWeb)).json()).status, 'pending');

    await tgUpdate(app.base, tap(`login:${nonce}`, from(42, 'Ada')));
    // Another browser holding the nonce cannot collect it.
    assert.equal((await (await post(app.base, '/api/auth/telegram/poll', { nonce }, { 'X-Player-Id': 'p_' + 'x'.repeat(22) })).json()).status, 'expired');
    const done = await (await post(app.base, '/api/auth/telegram/poll', { nonce }, asWeb)).json();
    assert.equal(done.status, 'signed_in');
    assert.equal(done.playerId, 'tg_42');
    assert.equal(done.firstName, 'Ada');
    assert.equal(sessionTelegramId(done.session, BOT_TOKEN), 42);
    // Once only.
    assert.equal((await (await post(app.base, '/api/auth/telegram/poll', { nonce }, asWeb)).json()).status, 'expired');

    // Signed in, the browser is tg_42 and still owns the hat it bought anonymously.
    const inv = await (await fetch(`${app.base}/api/shop/inventory`, { headers: { 'X-Player-Session': done.session } })).json();
    assert.equal(inv.playerId, 'tg_42');
    assert.deepEqual(inv.items.map((g) => g.item), ['kitsune_kasa']);
    // A forged or expired session is refused, so the game drops it.
    const forged = done.session.replace(/\.s1|s1\.42/, 's1.43');
    assert.equal((await fetch(`${app.base}/api/shop/inventory`, { headers: { 'X-Player-Session': forged } })).status, 401);
    const old = signSession(42, BOT_TOKEN, Date.now() - 100 * 24 * 3600 * 1000);
    assert.equal((await fetch(`${app.base}/api/shop/inventory`, { headers: { 'X-Player-Session': old } })).status, 401);
  } finally {
    await app.close();
  }
});

test('a second Telegram account cannot take over a sign-in, and cancel approves nothing', async () => {
  const app = await start();
  try {
    const webPlayer = (await (await fetch(`${app.base}/api/shop/inventory`)).json()).playerId;
    const asWeb = { 'X-Player-Id': webPlayer };
    const { nonce } = await (await post(app.base, '/api/auth/telegram/start', {}, asWeb)).json();
    await tgUpdate(app.base, tap(`login-no:${nonce}`, from(42, 'Ada')));
    assert.equal((await (await post(app.base, '/api/auth/telegram/poll', { nonce }, asWeb)).json()).status, 'pending');
    await tgUpdate(app.base, tap(`login:${nonce}`, from(42, 'Ada')));
    await tgUpdate(app.base, tap(`login:${nonce}`, from(66, 'Mallory')));
    const edits = app.calls.filter((c) => c.method === 'editMessageText').map((c) => c.params.text);
    assert.match(edits.at(-1), /expired or was already used/);
    const done = await (await post(app.base, '/api/auth/telegram/poll', { nonce }, asWeb)).json();
    assert.equal(done.playerId, 'tg_42');
  } finally {
    await app.close();
  }
});
