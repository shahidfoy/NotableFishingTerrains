import { ACHIEVEMENTS, ACHIEVEMENT_BY_ID } from './achievements.js';
import { announcementHtml, broadcastable, escapeHtml, imageUrl } from './announcements.js';
import { unreachable } from './api.js';
import { NONCE, hashNonce } from '../auth.js';

/**
 * The Notable Fishing Terrains bot (@NotableFishingTerrainsBot). It runs in this server: Telegram
 * POSTs updates to /api/telegram/webhook (src/app.js) and they land in handleUpdate.
 *
 *   /start           welcome: a banner photo, Play / How to play / Achievements / What's new buttons
 *                    (plus Community and X when configured), and a reply keyboard that stays put
 *   /play            a button that opens the Mini App
 *   /achievements    what this player has earned (the game reports it to POST /api/achievements)
 *   /news            the latest update announcement
 *   /notifications   turn achievement messages and update announcements on or off
 *   /help            how to play
 *   /start login_…   sign in to the game in a browser: asks the player to confirm (src/auth.js)
 *
 * It also messages players on its own: notifyAchievements when the game reports new ones, and
 * broadcastPending after a deploy that adds an announcement (src/bot/announcements.js).
 *
 * The reply keyboard sends plain text, never opens the Mini App itself: a Mini App opened from a
 * keyboard button gets no initData, so it could not load the player's cloud save. Play goes through
 * an inline web_app button or the menu button instead.
 */

const KEY = {
  play: '🎣 Play',
  achievements: '🏆 Achievements',
  news: "📰 What's new",
  help: '❓ How to play',
  notifications: '🔔 Notifications',
};

export const COMMANDS = [
  { command: 'play', description: 'Open the game' },
  { command: 'achievements', description: 'Your achievements' },
  { command: 'news', description: "What's new in the game" },
  { command: 'notifications', description: 'Choose what the bot messages you about' },
  { command: 'help', description: 'How to play' },
];

export const DESCRIPTION = [
  '🎣 Notable Fishing Terrains: a cozy fishing game on the open sea.',
  '',
  '🏝️ Build a home on a sea platform, hook drifting salvage and grow a sea garden.',
  '⛵ Sail out to chart islands and dig up treasure.',
  '🐉 Hunt ocean legends, glowing night creatures and sea dragons.',
  '',
  '🏆 Earn achievements and get a message for each one. Press Start to play!',
].join('\n');

export const SHORT_DESCRIPTION = 'A cozy fishing game on the open sea: fish, build, sail and hunt sea dragons. 🎣🐉';

const HELP = [
  '❓ <b>How to play</b>',
  '',
  '🎣 <b>Fish</b>: tap the water to cast. When the float dips, hold <b>Strike!</b> and reel, and keep the tension bar out of the red.',
  '🪵 <b>Collect</b>: tap drifting wood and junk to hook wood, scrap and rope.',
  '💰 <b>Sell</b>: catches go in your cooler. Open the Bag and sell them for coins.',
  '🔨 <b>Build</b>: switch to Build, add platform and dock tiles, and place buildings on them.',
  '🛠️ <b>Upgrade</b>: better rods, lures and reels reach rarer fish. Pearls and dragon scales unlock the best gear.',
  '⛵ <b>Sail</b>: build a Boathouse and take your ship out to chart islands and chase the ocean legends.',
  '🌙 <b>Night</b>: after dark the sea glows, and night legends surface far out.',
  '',
  '🏆 Achievements show in your Journal, and I message you each time you earn one.',
].join('\n');

/** How long a broadcast may run before another instance may take it over. */
const LEASE_MS = 2 * 60_000;
const BATCH = 200;

export class Bot {
  /**
   * config: { gameUrl, webhookUrl, webhookSecret, welcomeImage, communityUrl, xUrl }
   * announcements: the parsed announcements.json (newest first)
   */
  constructor({ api, store, config, announcements = [], log = console, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    this.api = api;
    this.store = store;
    this.config = config;
    this.announcements = announcements;
    this.log = log;
    this.sleep = sleep;
    /** Telegram's file_id for the welcome photo once uploaded, so it is not fetched again. */
    this.welcomePhoto = null;
  }

  // ---- setup ------------------------------------------------------------------------------------

  /** Point Telegram at this server and set the bot's profile. Idempotent: runs on every start. */
  async setup() {
    const { gameUrl, webhookUrl, webhookSecret } = this.config;
    const steps = [
      ['setWebhook', { url: webhookUrl, secret_token: webhookSecret, allowed_updates: ['message', 'callback_query'], max_connections: 20 }],
      ['setMyCommands', { commands: COMMANDS }],
      ['setMyDescription', { description: DESCRIPTION }],
      ['setMyShortDescription', { short_description: SHORT_DESCRIPTION }],
      ['setChatMenuButton', { menu_button: { type: 'web_app', text: 'Play', web_app: { url: gameUrl } } }],
    ];
    for (const [method, params] of steps) {
      try {
        const answer = await this.api.call(method, params);
        if (!answer.ok) this.log.error(`Telegram ${method} failed: ${answer.description}`);
      } catch (error) {
        this.log.error(`Telegram ${method} failed: ${error.message}`);
      }
    }
    this.log.info(`Telegram bot ready: updates go to ${webhookUrl}`);
  }

  // ---- incoming updates -------------------------------------------------------------------------

  async handleUpdate(update) {
    if (update.callback_query) return this.onCallback(update.callback_query);
    const message = update.message;
    // Private chats only: web_app buttons do not work in groups, and the bot has nothing to say there.
    if (!message?.from || message.chat?.type !== 'private' || typeof message.text !== 'string') return;
    const from = message.from;
    const chatId = message.chat.id;
    const text = message.text.trim();
    const command = /^\/([a-z_]+)(?:@\w+)?/i.exec(text)?.[1]?.toLowerCase();

    this.log.info(`Telegram update ${update.update_id} from ${from.id}: ${command ? `/${command}` : 'text'}`);
    // Anyone writing to the bot has a chat with it; remember them so they get achievements and news.
    // If the database is having a bad moment, still answer: the next message remembers them.
    try {
      await this.store.upsertUser({ id: from.id, firstName: from.first_name ?? '', languageCode: from.language_code ?? null, started: true });
    } catch (error) {
      this.log.error(`Could not save Telegram user ${from.id}, answering anyway: ${error.message}`);
    }
    if (command === 'start') {
      const param = /^\/start(?:@\w+)?\s+(\S+)/i.exec(text)?.[1] ?? '';
      if (param.startsWith('login_')) return this.loginPrompt(chatId, param.slice('login_'.length));
      return this.welcome(chatId, from);
    }
    if (command === 'play' || text === KEY.play) return this.play(chatId);
    if (command === 'achievements' || text === KEY.achievements) return this.achievements(chatId, from.id);
    if (command === 'news' || text === KEY.news) return this.news(chatId);
    if (command === 'help' || text === KEY.help) return this.help(chatId);
    if (command === 'notifications' || command === 'settings' || text === KEY.notifications) return this.notifications(chatId, from.id);
    return this.send(chatId, 'I am just a fishing bot! 🎣 Use the buttons below, or tap <b>Play</b> to open the game.', { reply_markup: replyKeyboard() });
  }

  async onCallback(query) {
    const chatId = query.message?.chat?.id;
    const userId = query.from.id;
    const data = String(query.data ?? '');
    // Always answer, or the button keeps spinning in the player's app.
    const answer = (text) => this.api.call('answerCallbackQuery', { callback_query_id: query.id, ...(text ? { text } : {}) }).catch(() => {});
    if (!chatId) return answer();

    if (data.startsWith('login:') || data.startsWith('login-no:')) {
      const yes = data.startsWith('login:');
      const nonce = data.slice(data.indexOf(':') + 1);
      const ok = yes && NONCE.test(nonce) && await this.store.approveLogin(hashNonce(nonce), userId);
      await answer(yes && !ok ? 'That sign-in has expired' : undefined);
      const text = !yes ? 'Sign-in cancelled. Nothing changed.'
        : ok ? '✅ <b>Signed in.</b> Go back to the game in your browser - it will pick it up in a moment.'
        : 'That sign-in link has expired or was already used. Press <b>Sign in with Telegram</b> in the game again.';
      return this.api.call('editMessageText', { chat_id: chatId, message_id: query.message.message_id, parse_mode: 'HTML', text })
        .catch(() => {});
    }
    if (data === 'help') { await answer(); return this.help(chatId); }
    if (data === 'achievements') { await answer(); return this.achievements(chatId, userId); }
    if (data === 'news') { await answer(); return this.news(chatId); }
    if (data === 'notifications') { await answer(); return this.notifications(chatId, userId); }
    if (data === 'toggle:achievements' || data === 'toggle:news') {
      const user = await this.store.getUser(userId);
      if (!user) return answer('Press /start first');
      const prefs = data === 'toggle:news' ? { news: !user.news } : { achievementAlerts: !user.achievementAlerts };
      await this.store.setPrefs(userId, prefs);
      const updated = { ...user, ...prefs };
      await answer(data === 'toggle:news'
        ? `Update announcements ${updated.news ? 'on' : 'off'}`
        : `Achievement messages ${updated.achievementAlerts ? 'on' : 'off'}`);
      return this.api.call('editMessageText', {
        chat_id: chatId, message_id: query.message.message_id, parse_mode: 'HTML', ...notificationsView(updated),
      }).catch(() => {});
    }
    return answer();
  }

  // ---- screens ----------------------------------------------------------------------------------

  /**
   * Somebody opened a sign-in link. Nothing is approved until they tap Yes, and the message shows
   * the code the browser shows: a link someone else sent them would otherwise sign that person's
   * browser in as them.
   */
  async loginPrompt(chatId, nonce) {
    const login = NONCE.test(nonce) ? await this.store.getLogin(hashNonce(nonce)) : null;
    if (!login || login.claimedAt || Date.parse(login.expiresAt) < Date.now()) {
      return this.send(chatId, 'That sign-in link has expired. Press <b>Sign in with Telegram</b> in the game to get a new one.');
    }
    return this.send(chatId, [
      '🔑 <b>Sign in to Notable Fishing Terrains in your browser?</b>',
      '',
      `Code: <b>${escapeHtml(login.code)}</b>`,
      '',
      'Check this matches the code your browser shows. Only tap Yes if you pressed <b>Sign in with Telegram</b> yourself just now - your purchases and rewards will be shared with that browser.',
    ].join('\n'), {
      reply_markup: { inline_keyboard: [[
        { text: '✅ Yes, sign me in', callback_data: `login:${nonce}` },
        { text: 'Cancel', callback_data: `login-no:${nonce}` },
      ]] },
    });
  }

  async welcome(chatId, from) {
    const name = escapeHtml(from.first_name || 'sailor');
    // First a short greeting that brings up the reply keyboard (a photo message cannot carry both
    // keyboards), then the banner with the inline buttons, like the big Telegram game bots do.
    await this.send(chatId, `👋 Welcome aboard, ${name}!`, { reply_markup: replyKeyboard() });
    const caption = [
      '🎣 <b>Notable Fishing Terrains</b>',
      '',
      'Build a home on the open sea, hook drifting salvage, grow a sea garden, then sail out after <b>ocean legends</b> and <b>sea dragons</b>.',
      '',
      '🏆 Earn <b>achievements</b> as you play, and I will message you every time you unlock one.',
      '📰 I will also tell you when big updates land.',
      '',
      '🌊 Good luck, and tight lines!',
    ].join('\n');
    const markup = { inline_keyboard: this.welcomeButtons() };
    const photo = this.welcomePhoto ?? this.config.welcomeImage;
    if (photo) {
      const answer = await this.deliver('sendPhoto', { chat_id: chatId, photo, caption, parse_mode: 'HTML', reply_markup: markup });
      if (answer.ok) {
        this.welcomePhoto ??= answer.result.photo?.at(-1)?.file_id ?? null;
        return answer;
      }
      this.log.warn(`Welcome photo failed (${answer.description}); sending the welcome as text`);
    }
    return this.send(chatId, caption, { reply_markup: markup });
  }

  welcomeButtons() {
    const rows = [
      [this.playButton('🎣 Play now')],
      [{ text: '❓ How to play', callback_data: 'help' }, { text: '🏆 Achievements', callback_data: 'achievements' }],
      [{ text: "📰 What's new", callback_data: 'news' }],
    ];
    const links = [];
    if (this.config.communityUrl) links.push({ text: '💬 Join the community', url: this.config.communityUrl });
    if (this.config.xUrl) links.push({ text: '𝕏 Follow on X', url: this.config.xUrl });
    for (const link of links) rows.push([link]);
    return rows;
  }

  playButton(text) {
    return { text, web_app: { url: this.config.gameUrl } };
  }

  play(chatId) {
    return this.send(chatId, '🎣 Your base is waiting. Tap below to open the game.', { reply_markup: { inline_keyboard: [[this.playButton('🎣 Play now')]] } });
  }

  help(chatId) {
    return this.send(chatId, HELP, { reply_markup: { inline_keyboard: [[this.playButton('🎣 Play now')]] } });
  }

  async achievements(chatId, userId) {
    let list;
    try {
      list = await this.store.achievementsFor(`tg_${userId}`);
    } catch (error) {
      this.log.error(`Could not read achievements for ${userId}: ${error.message}`);
      return this.send(chatId, '🏆 I could not look up your achievements just now. Try again in a minute!');
    }
    const earned = new Set(list.map((a) => a.id));
    const lines = ACHIEVEMENTS.map((a) => (earned.has(a.id) ? `${a.icon} <b>${a.name}</b>` : `🔒 <i>${a.name}</i>`));
    const count = ACHIEVEMENTS.filter((a) => earned.has(a.id)).length;
    const text = [
      `🏆 <b>Your achievements</b> · ${count}/${ACHIEVEMENTS.length}`,
      '',
      ...lines,
      '',
      count ? 'Keep going, there is more out there! 🌊' : 'Nothing yet: open the game and land your first fish! (Achievements sync each time you play.)',
    ].join('\n');
    return this.send(chatId, text, { reply_markup: { inline_keyboard: [[this.playButton('🎣 Play')]] } });
  }

  async news(chatId) {
    const [latest, ...older] = this.announcements;
    if (!latest) return this.send(chatId, '📰 No news yet. Check back after the next update!');
    const earlier = older.slice(0, 4).map((a) => `• ${escapeHtml(a.title)} <i>(${a.date})</i>`);
    const answer = await this.sendAnnouncement(chatId, latest);
    if (earlier.length && answer.ok) await this.send(chatId, ['<b>Earlier updates</b>', ...earlier].join('\n'));
    return answer;
  }

  async notifications(chatId, userId) {
    const user = await this.store.getUser(userId);
    if (!user) return this.send(chatId, 'Press /start first.');
    return this.send(chatId, notificationsView(user).text, { reply_markup: notificationsView(user).reply_markup });
  }

  // ---- messages the bot starts ------------------------------------------------------------------

  /**
   * Tell a player about achievements they just earned (already recorded, so each is told once).
   * Quietly does nothing when the bot may not message them or they turned it off. One message
   * however many there are: a returning player can bring a dozen at once.
   */
  async notifyAchievements(userId, ids) {
    const list = ids.map((id) => ACHIEVEMENT_BY_ID[id]).filter(Boolean);
    if (!list.length) return false;
    const user = await this.store.getUser(userId);
    if (!user || !(user.started || user.canWrite) || user.blockedAt || !user.achievementAlerts) return false;
    const name = escapeHtml(user.firstName || 'sailor');
    let text;
    if (list.length === 1) {
      const [a] = list;
      text = `🏆 <b>Achievement unlocked!</b>\n\n${a.icon} <b>${a.name}</b>\n${a.cheer}\n\nNice one, ${name}!`;
    } else {
      const shown = list.slice(0, 12).map((a) => `${a.icon} <b>${a.name}</b>`);
      if (list.length > shown.length) shown.push(`…and ${list.length - shown.length} more`);
      text = `🏆 <b>${list.length} achievements unlocked!</b>\n\n${shown.join('\n')}\n\nNice one, ${name}!`;
    }
    const answer = await this.send(userId, text, {
      reply_markup: { inline_keyboard: [[this.playButton('🎣 Keep playing'), { text: '🏆 All achievements', callback_data: 'achievements' }]] },
    });
    if (unreachable(answer)) await this.store.markBlocked(userId);
    return answer.ok;
  }

  /**
   * Send every announcement marked for broadcast that has not gone out yet, to everyone who wants
   * news. Called a few minutes after start (src/index.js), so only a deploy that came up healthy
   * announces. Safe on several instances: one holds the lease, and progress is saved per batch so a
   * restart carries on instead of starting over.
   */
  async broadcastPending(now = Date.now()) {
    for (const a of [...this.announcements].reverse()) { // oldest first
      if (!a.broadcast) continue;
      const claim = await this.store.claimBroadcast(a.id, LEASE_MS);
      if (!claim) continue; // already sent, or another instance is on it
      let { cursor, sent, failed } = claim;
      if (!broadcastable(a, now)) {
        // too old to be news: mark it done without sending (e.g. the bot was switched on late)
        await this.store.finishBroadcast(a.id, { cursor, sent, failed });
        continue;
      }
      this.log.info(`Broadcasting "${a.id}" to players${cursor ? ` (resuming after user ${cursor})` : ''}`);
      for (;;) {
        const batch = await this.store.recipients(cursor, BATCH);
        if (!batch.length) break;
        for (const user of batch) {
          let answer;
          try {
            answer = await this.sendAnnouncement(user.id, a);
          } catch (error) {
            answer = { ok: false, description: error.message };
          }
          if (answer.ok) sent++;
          else {
            failed++;
            if (unreachable(answer)) await this.store.markBlocked(user.id);
          }
          cursor = user.id;
          await this.sleep(40); // ~25 messages a second, under Telegram's broadcast limit of 30
        }
        await this.store.saveBroadcast(a.id, { cursor, sent, failed }, LEASE_MS);
      }
      await this.store.finishBroadcast(a.id, { cursor, sent, failed });
      this.log.info(`Broadcast "${a.id}" done: ${sent} sent, ${failed} failed`);
    }
  }

  sendAnnouncement(chatId, a) {
    const html = announcementHtml(a);
    const reply_markup = { inline_keyboard: [[this.playButton('🎣 Play now')]] };
    const photo = imageUrl(a, this.config.gameUrl);
    return photo
      ? this.deliver('sendPhoto', { chat_id: chatId, photo, caption: html, parse_mode: 'HTML', reply_markup })
      : this.deliver('sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML', reply_markup, link_preview_options: { is_disabled: true } });
  }

  async send(chatId, text, extra = {}) {
    return this.deliver('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...extra });
  }

  /**
   * Every message goes out through here. If Telegram refuses a button (BUTTON_URL_INVALID and
   * friends), say which URL it refused and send the message again without the inline buttons: a
   * reply with no Play button beats no reply at all.
   */
  async deliver(method, params) {
    let answer = await this.api.send(method, params);
    if (!answer.ok && /BUTTON_|WEB_APP/i.test(answer.description ?? '') && params.reply_markup?.inline_keyboard) {
      const urls = params.reply_markup.inline_keyboard.flat().map((b) => b.web_app?.url ?? b.url).filter(Boolean);
      this.log.error(`${method} to ${params.chat_id}: Telegram refused a button (${answer.description}); its URLs were ${urls.join(', ')}. Sending it without buttons.`);
      const { reply_markup: _, ...bare } = params;
      answer = await this.api.send(method, bare);
    }
    if (!answer.ok) this.log.warn(`${method} to ${params.chat_id} failed: ${answer.description}`);
    return answer;
  }
}

function replyKeyboard() {
  return {
    keyboard: [
      [{ text: KEY.play }, { text: KEY.achievements }],
      [{ text: KEY.news }, { text: KEY.help }],
      [{ text: KEY.notifications }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

function notificationsView(user) {
  const onOff = (on) => (on ? 'On ✅' : 'Off 🔕');
  return {
    text: [
      '🔔 <b>Notifications</b>',
      '',
      `🏆 Achievement messages: <b>${onOff(user.achievementAlerts)}</b>`,
      `📰 Update announcements: <b>${onOff(user.news)}</b>`,
      '',
      'Tap to switch.',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [{ text: `🏆 Achievements: ${onOff(user.achievementAlerts)}`, callback_data: 'toggle:achievements' }],
        [{ text: `📰 Updates: ${onOff(user.news)}`, callback_data: 'toggle:news' }],
      ],
    },
  };
}
