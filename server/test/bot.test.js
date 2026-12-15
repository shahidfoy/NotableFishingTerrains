import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { FileLedger } from '../src/ledger.js';
import { signInitData, telegramUser } from '../src/telegram.js';
import { ACHIEVEMENTS } from '../src/bot/achievements.js';
import { loadAnnouncements, validateAnnouncements } from '../src/bot/announcements.js';
import { FileBotStore } from '../src/bot/store.js';

const BOT_TOKEN = '123456:test-bot-token';
const WEBHOOK_SECRET = 'tg_hook_secret_for_tests';
const quiet = { info() {}, warn() {}, error() {} };
const today = new Date().toISOString().slice(0, 10);

/** A fake Bot API: records every call, answers from `routes` (method -> fn(params) -> answer). */
function fakeTelegram(routes = {}) {
  const calls = [];
  let messageId = 1;
  const fetch = async (url, init) => {
    const method = new URL(url).pathname.split('/').pop();
    const params = JSON.parse(init.body);
    calls.push({ method, params });
    const answer = routes[method]?.(params)
      ?? { ok: true, result: method === 'sendPhoto' ? { message_id: messageId++, photo: [{ file_id: 'small' }, { file_id: 'photo_file_id' }] } : true };
    return new Response(JSON.stringify(answer), { status: answer.ok ? 200 : answer.error_code });
  };
  return { fetch, calls, sent: () => calls.filter((c) => c.method === 'sendMessage' || c.method === 'sendPhoto') };
}

async function start({ routes, announcements = [], env = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'nft-bot-'));
  const botStore = new FileBotStore(join(dir, 'bot.json'));
  const telegram = fakeTelegram(routes);
  const server = createApp({
    PUBLIC_URL: 'https://fish.example',
    TELEGRAM_BOT_TOKEN: BOT_TOKEN,
    TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
    TELEGRAM_COMMUNITY_URL: 'https://t.me/fish_community',
    ...env,
  }, { ledger: new FileLedger(join(dir, 'shop.json')), botStore, telegramFetch: telegram.fetch, announcements, log: quiet, sleep: async () => {} });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, telegram, botStore, bot: server.bot, close: () => new Promise((r) => server.close(r)) };
}

const update = (base, body, secret = WEBHOOK_SECRET) => fetch(`${base}/api/telegram/webhook`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(secret ? { 'X-Telegram-Bot-Api-Secret-Token': secret } : {}) },
  body: JSON.stringify(body),
});

const message = (text, from = { id: 42, first_name: 'Ada', language_code: 'en' }) =>
  ({ update_id: 1, message: { message_id: 1, from, chat: { id: from.id, type: 'private' }, date: 0, text } });

function initData(user = { id: 42, first_name: 'Ada', allows_write_to_pm: true }) {
  return signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user) }, BOT_TOKEN);
}

const report = (base, earned, init = initData(), extra = {}) => fetch(`${base}/api/achievements`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(init ? { 'X-Telegram-Init-Data': init } : {}) },
  body: JSON.stringify({ earned, ...extra }),
});

const buttons = (call) => (call.params.reply_markup?.inline_keyboard ?? []).flat();

// ---- the catalog and the announcements file ------------------------------------------------------

test('the server knows exactly the achievements the game awards, with the same icons and names', () => {
  const client = readFileSync(new URL('../../client/src/data/achievements.ts', import.meta.url), 'utf8');
  const fromClient = [...client.matchAll(/\{ id: '([a-z0-9_]+)', icon: '([^']+)', name: '([^']+)'/g)].map((m) => m.slice(1));
  assert.ok(fromClient.length > 10, 'parsed the client list');
  assert.deepEqual(fromClient, ACHIEVEMENTS.map((a) => [a.id, a.icon, a.name]));
});

test('announcements.json is valid: ids, dates, Telegram HTML and length', () => {
  const list = loadAnnouncements();
  assert.ok(list.length >= 1);
  for (const a of list) assert.match(a.date, /^\d{4}-\d{2}-\d{2}$/);
});

test('the validator catches what Telegram would refuse', () => {
  const ok = { id: 'ok-one', date: '2026-10-11', title: 'T', text: 'Fine <b>bold</b> & <a href="https://x.y">link</a>' };
  assert.deepEqual(validateAnnouncements([ok]), []);
  assert.match(validateAnnouncements([{ ...ok, text: '<div>no</div>' }])[0], /does not allow <div>/);
  assert.match(validateAnnouncements([{ ...ok, image: 'a.jpg', text: 'x'.repeat(1100) }])[0], /photo caption/);
  assert.match(validateAnnouncements([ok, ok])[0], /duplicate id/);
  assert.match(validateAnnouncements([{ ...ok, date: 'soon' }])[0], /date/);
  assert.match(validateAnnouncements([{ ...ok, image: 'http://insecure/a.jpg' }])[0], /https/);
});

test('the length limit counts what Telegram shows: tags are free, an entity is one character', () => {
  // "📰 T\n\n" before the text is 6 UTF-16 units; the &amp; inside the href goes with its tag
  const text = (n) => `<a href="https://x.y/?a=1&amp;b=2">${'x'.repeat(n)}</a>&amp;`;
  const at = (n) => ({ id: 'long-one', date: '2026-10-11', title: 'T', text: text(n) });
  assert.deepEqual(validateAnnouncements([at(4096 - 6 - 1)]), []);
  assert.match(validateAnnouncements([at(4096 - 6)])[0], /4097 characters, over Telegram's 4096/);
});

test('telegramUser reads the name and whether the bot may write', () => {
  const user = telegramUser(initData({ id: 7, first_name: 'Bo', language_code: 'de', allows_write_to_pm: true }), BOT_TOKEN);
  assert.deepEqual(user, { id: 7, firstName: 'Bo', languageCode: 'de', allowsWriteToPm: true });
  assert.equal(telegramUser(initData({ id: 7, first_name: 'Bo' }), BOT_TOKEN).allowsWriteToPm, false);
  assert.equal(telegramUser(initData(), 'other:token'), null);
});

// ---- the webhook ---------------------------------------------------------------------------------

test('updates without the secret token are refused and never handled', async () => {
  const app = await start();
  try {
    assert.equal((await update(app.base, message('/start'), null)).status, 401);
    assert.equal((await update(app.base, message('/start'), 'wrong-secret-of-same-len!')).status, 401);
    assert.equal(app.telegram.sent().length, 0);
  } finally {
    await app.close();
  }
});

test('/start greets with the reply keyboard, then the banner with Play, help and community buttons', async () => {
  const app = await start();
  try {
    assert.equal((await update(app.base, message('/start'))).status, 200);
    const [greeting, banner] = app.telegram.sent();
    assert.equal(greeting.method, 'sendMessage');
    assert.match(greeting.params.text, /Welcome aboard, Ada/);
    assert.ok(greeting.params.reply_markup.keyboard.flat().some((b) => b.text === '🎣 Play'));
    // keyboard buttons are text only: a Mini App opened from one gets no initData (no cloud save)
    assert.ok(greeting.params.reply_markup.keyboard.flat().every((b) => !b.web_app));
    assert.equal(banner.method, 'sendPhoto');
    assert.equal(banner.params.photo, 'https://fish.example/bot/welcome.jpg');
    assert.deepEqual(buttons(banner)[0], { text: '🎣 Play now', web_app: { url: 'https://fish.example' } });
    assert.ok(buttons(banner).some((b) => b.callback_data === 'help'));
    assert.ok(buttons(banner).some((b) => b.url === 'https://t.me/fish_community'));
    assert.ok(!buttons(banner).some((b) => /Follow on X/.test(b.text)), 'no X button unless X_URL is set');
    assert.equal((await app.botStore.getUser(42)).started, true);

    // the second welcome reuses the uploaded photo instead of making Telegram fetch it again
    await update(app.base, message('/start'));
    assert.equal(app.telegram.sent().at(-1).params.photo, 'photo_file_id');
  } finally {
    await app.close();
  }
});

test('the welcome falls back to text if the photo cannot be sent', async () => {
  const app = await start({ routes: { sendPhoto: () => ({ ok: false, error_code: 400, description: 'Bad Request: wrong file' }) } });
  try {
    await update(app.base, message('/start'));
    const last = app.telegram.sent().at(-1);
    assert.equal(last.method, 'sendMessage');
    assert.match(last.params.text, /Notable Fishing Terrains/);
  } finally {
    await app.close();
  }
});

test('the reply keyboard buttons and commands answer', async () => {
  const app = await start({ announcements: [{ id: 'a1', date: today, title: 'Night shift', text: 'Glowing fish!' }] });
  try {
    await update(app.base, message('🎣 Play'));
    assert.deepEqual(buttons(app.telegram.sent().at(-1))[0].web_app, { url: 'https://fish.example' });
    await update(app.base, message('❓ How to play'));
    assert.match(app.telegram.sent().at(-1).params.text, /How to play/);
    await update(app.base, message("📰 What's new"));
    assert.match(app.telegram.sent().at(-1).params.text, /Night shift/);
    await update(app.base, message('/achievements'));
    assert.match(app.telegram.sent().at(-1).params.text, new RegExp(`0/${ACHIEVEMENTS.length}`));
    await update(app.base, message('hello?'));
    assert.match(app.telegram.sent().at(-1).params.text, /fishing bot/);
  } finally {
    await app.close();
  }
});

test('a button Telegram refuses is dropped and the message still goes out', async () => {
  const refuse = (p) => (p.reply_markup?.inline_keyboard ? { ok: false, error_code: 400, description: 'Bad Request: BUTTON_URL_INVALID' } : null);
  const app = await start({ routes: { sendMessage: refuse, sendPhoto: refuse } });
  try {
    await update(app.base, message('/help'));
    const [refused, retried] = app.telegram.sent();
    assert.ok(refused.params.reply_markup.inline_keyboard);
    assert.equal(retried.params.reply_markup, undefined);
    assert.match(retried.params.text, /How to play/);
  } finally {
    await app.close();
  }
});

test('a t.me TELEGRAM_GAME_URL is ignored: Play buttons open the game itself', async () => {
  const app = await start({ env: { TELEGRAM_GAME_URL: 'https://t.me/NotableFishingTerrainsBot/app' } });
  try {
    await update(app.base, message('/play'));
    assert.deepEqual(buttons(app.telegram.sent().at(-1))[0].web_app, { url: 'https://fish.example' });
  } finally {
    await app.close();
  }
});

test('the bot still answers when the database is down', async () => {
  const app = await start();
  try {
    app.botStore.upsertUser = async () => { throw new Error('remaining connection slots are reserved'); };
    app.botStore.achievementsFor = async () => { throw new Error('remaining connection slots are reserved'); };
    await update(app.base, message('/start'));
    assert.match(app.telegram.sent()[0].params.text, /Welcome aboard/);
    await update(app.base, message('/achievements'));
    assert.match(app.telegram.sent().at(-1).params.text, /could not look up/);
  } finally {
    await app.close();
  }
});

test('group chats are ignored', async () => {
  const app = await start();
  try {
    const group = message('/start');
    group.message.chat = { id: -100, type: 'supergroup' };
    await update(app.base, group);
    assert.equal(app.telegram.sent().length, 0);
  } finally {
    await app.close();
  }
});

// ---- achievements --------------------------------------------------------------------------------

test('a new achievement is recorded once and messaged once', async () => {
  const app = await start();
  try {
    const first = await report(app.base, ['first_catch']);
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { recorded: ['first_catch'], notified: true });
    const sent = app.telegram.sent();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].params.chat_id, 42);
    assert.match(sent[0].params.text, /Achievement unlocked![\s\S]*First Bite/);

    // the game sends its whole list every time: nothing new, nothing said
    assert.deepEqual(await (await report(app.base, ['first_catch'])).json(), { recorded: [], notified: false });
    assert.equal(app.telegram.sent().length, 1);
    assert.deepEqual((await app.botStore.achievementsFor('tg_42')).map((a) => a.id), ['first_catch']);
  } finally {
    await app.close();
  }
});

test('several at once (a returning player) make one summary message', async () => {
  const app = await start();
  try {
    await report(app.base, ['first_catch', 'species_10', 'coins_10k', 'not_a_real_one']);
    const sent = app.telegram.sent();
    assert.equal(sent.length, 1);
    assert.match(sent[0].params.text, /3 achievements unlocked!/);
    assert.doesNotMatch(sent[0].params.text, /not_a_real_one/);
  } finally {
    await app.close();
  }
});

test('achievements need a genuine Telegram player', async () => {
  const app = await start();
  try {
    assert.equal((await report(app.base, ['first_catch'], null)).status, 401);
    const forged = initData().replace(/hash=[0-9a-f]+/, `hash=${'0'.repeat(64)}`);
    assert.equal((await report(app.base, ['first_catch'], forged)).status, 401);
    assert.equal(app.telegram.sent().length, 0);
  } finally {
    await app.close();
  }
});

test('no message to a player who has not allowed the bot to write, until they do', async () => {
  const app = await start();
  try {
    const stranger = initData({ id: 77, first_name: 'Cy', allows_write_to_pm: false });
    assert.deepEqual(await (await report(app.base, ['first_catch'], stranger)).json(), { recorded: ['first_catch'], notified: false });
    assert.equal(app.telegram.sent().length, 0);
    // they granted it from the game (requestWriteAccess): the next one is messaged
    assert.deepEqual(await (await report(app.base, ['first_catch', 'species_10'], stranger, { writeAccess: true })).json(),
      { recorded: ['species_10'], notified: true });
  } finally {
    await app.close();
  }
});

test('turning achievement messages off in /notifications keeps them quiet', async () => {
  const app = await start();
  try {
    await update(app.base, message('/start'));
    await update(app.base, { update_id: 2, callback_query: { id: 'cb1', from: { id: 42 }, data: 'toggle:achievements', message: { message_id: 9, chat: { id: 42 } } } });
    assert.equal((await app.botStore.getUser(42)).achievementAlerts, false);
    const edit = app.telegram.calls.find((c) => c.method === 'editMessageText');
    assert.match(edit.params.text, /Achievement messages: <b>Off/);
    assert.ok(app.telegram.calls.some((c) => c.method === 'answerCallbackQuery'));

    const before = app.telegram.sent().length;
    assert.deepEqual(await (await report(app.base, ['first_catch'])).json(), { recorded: ['first_catch'], notified: false });
    assert.equal(app.telegram.sent().length, before);
  } finally {
    await app.close();
  }
});

test('a player who blocked the bot is marked and skipped', async () => {
  const app = await start({ routes: { sendMessage: () => ({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }) } });
  try {
    await report(app.base, ['first_catch']);
    assert.ok((await app.botStore.getUser(42)).blockedAt);
  } finally {
    await app.close();
  }
});

test('without a webhook secret the bot is off, but achievements are still recorded', async () => {
  const app = await start({ env: { TELEGRAM_WEBHOOK_SECRET: '' } });
  try {
    assert.equal(app.bot, null);
    assert.equal((await update(app.base, message('/start'))).status, 404);
    assert.deepEqual(await (await report(app.base, ['first_catch'])).json(), { recorded: ['first_catch'], notified: false });
  } finally {
    await app.close();
  }
});

test('without a bot token achievements answer 503 and the shop is unaffected', async () => {
  const app = await start({ env: { TELEGRAM_BOT_TOKEN: '' } });
  try {
    assert.equal((await report(app.base, ['first_catch'])).status, 503);
    assert.equal((await fetch(`${app.base}/api/health`)).status, 200);
  } finally {
    await app.close();
  }
});

// ---- announcements after a deploy ----------------------------------------------------------------

test('a new announcement goes once to everyone who wants news, skipping the muted and the blocked', async () => {
  const announcements = [
    { id: 'old-one', date: '2020-01-01', title: 'Ancient', text: 'Long ago', broadcast: true },
    { id: 'quiet', date: today, title: 'Just a fix', text: 'Shown under What\'s new only' },
    { id: 'night', date: today, title: 'Night shift', text: 'Glowing <b>fish</b>!', image: 'bot/night.jpg', broadcast: true },
  ].reverse(); // the file is newest first
  const app = await start({
    announcements,
    routes: { sendPhoto: (p) => (p.chat_id === 3 ? { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' } : null) },
  });
  try {
    for (const id of [1, 2, 3, 4]) await app.botStore.upsertUser({ id, firstName: `P${id}`, started: true });
    await app.botStore.upsertUser({ id: 5, firstName: 'Mini App only, allowed', canWrite: true });
    await app.botStore.upsertUser({ id: 6, firstName: 'Mini App only, not allowed', canWrite: false });
    await app.botStore.setPrefs(2, { news: false });

    await app.bot.broadcastPending();
    const photos = app.telegram.calls.filter((c) => c.method === 'sendPhoto');
    assert.deepEqual(photos.map((c) => c.params.chat_id), [1, 3, 4, 5]);
    assert.equal(photos[0].params.photo, 'https://fish.example/bot/night.jpg');
    assert.match(photos[0].params.caption, /Night shift[\s\S]*Glowing <b>fish<\/b>/);
    assert.equal(app.telegram.calls.filter((c) => c.method === 'sendMessage').length, 0, 'nothing for the old or the quiet entry');
    assert.ok((await app.botStore.getUser(3)).blockedAt);

    // a restart or a second instance: already done
    await app.bot.broadcastPending();
    assert.equal(app.telegram.calls.filter((c) => c.method === 'sendPhoto').length, 4);
  } finally {
    await app.close();
  }
});

test('a broadcast cut short carries on after the last player it reached', async () => {
  const announcements = [{ id: 'resume-me', date: today, title: 'Big update', text: 'Lots', broadcast: true }];
  const app = await start({ announcements });
  try {
    for (const id of [10, 20, 30]) await app.botStore.upsertUser({ id, started: true });
    // as if an instance sent to 10 and 20, then died with its lease expired
    await app.botStore.claimBroadcast('resume-me', 0);
    await app.botStore.saveBroadcast('resume-me', { cursor: 20, sent: 2, failed: 0 }, -1);
    await app.bot.broadcastPending();
    assert.deepEqual(app.telegram.sent().map((c) => c.params.chat_id), [30]);
  } finally {
    await app.close();
  }
});

test('setup registers the webhook with its secret, the commands and the Play menu button', async () => {
  const app = await start();
  try {
    await app.bot.setup();
    const by = Object.fromEntries(app.telegram.calls.map((c) => [c.method, c.params]));
    assert.equal(by.setWebhook.url, 'https://fish.example/api/telegram/webhook');
    assert.equal(by.setWebhook.secret_token, WEBHOOK_SECRET);
    assert.ok(by.setMyCommands.commands.some((c) => c.command === 'achievements'));
    assert.ok(by.setMyDescription.description.length <= 512);
    assert.ok(by.setMyShortDescription.short_description.length <= 120);
    assert.deepEqual(by.setChatMenuButton.menu_button, { type: 'web_app', text: 'Play', web_app: { url: 'https://fish.example' } });
  } finally {
    await app.close();
  }
});
