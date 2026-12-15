import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * What the bot remembers: who it may message, which achievements each player has been told about,
 * and how far each announcement broadcast got. Two implementations with the same async interface,
 * like the purchase ledger (src/ledger.js):
 *
 *   PgBotStore   - Postgres (the bot_* and achievements tables in db/schema.sql), sharing the
 *                  ledger's pool. Production.
 *   FileBotStore - a JSON file, for local development on one instance.
 *
 * Interface:
 *   upsertUser({ id, firstName, languageCode, started?, canWrite? })
 *   getUser(id)                          -> { id, firstName, started, canWrite, news, achievementAlerts, blockedAt } | null
 *   setPrefs(id, { news?, achievementAlerts? })
 *   markBlocked(id)                      the bot got a 403: skip them until they come back
 *   recordAchievements(playerId, ids)    -> the ids that were not recorded before
 *   achievementsFor(playerId)            -> [{ id, earnedAt }] oldest first
 *   claimBroadcast(announcementId, leaseMs) -> { cursor, sent, failed } to carry on from, or null
 *                                        when it is finished or another instance holds the lease
 *   recipients(afterId, limit)           -> [{ id, firstName }] who want news, in id order
 *   saveBroadcast(announcementId, progress, leaseMs)   record progress and renew the lease
 *   finishBroadcast(announcementId, progress)
 *
 * and web sign-in with Telegram (src/auth.js):
 *   createLogin({ nonceHash, code, webPlayer, expiresAt })
 *   getLogin(nonceHash)                  -> { code, webPlayer, telegramId, expiresAt, claimedAt } | null
 *   approveLogin(nonceHash, telegramId)  -> true when this Telegram user now owns the sign-in
 *   claimLogin(nonceHash, webPlayer)     -> the approved Telegram id, once, for the browser that started it
 *   linkPlayer(alias, playerId)          the browser's old anonymous id now belongs to this player
 *   aliasesOf(playerId)                  -> [alias] linked to it
 *
 * "May message" means they pressed /start, or the Mini App said they allow the bot to write
 * (allows_write_to_pm), and the bot has not been blocked since.
 */

const reachable = (u) => (u.started || u.canWrite) && !u.blockedAt;

/**
 * A lookup table keyed by ids that come from outside (Telegram ids, player ids, announcement ids):
 * no prototype, so a key such as "__proto__" or "constructor" is only ever an ordinary entry and
 * can never reach Object.prototype.
 */
const dict = (entries = {}) => Object.assign(Object.create(null), entries);

export class FileBotStore {
  constructor(file) {
    this.file = file;
    let saved = {};
    try {
      saved = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      // no file yet: start empty
    }
    // logins and links were added with web sign-in; a file from before it has neither
    this.state = {
      users: dict(saved.users),
      achievements: dict(),
      broadcasts: dict(saved.broadcasts),
      logins: dict(saved.logins),
      links: dict(saved.links),
    };
    for (const [playerId, earned] of Object.entries(saved.achievements ?? {})) this.state.achievements[playerId] = dict(earned);
  }

  async upsertUser({ id, firstName = '', languageCode = null, started, canWrite }) {
    const now = new Date().toISOString();
    const user = this.state.users[id] ??= {
      id, firstName, languageCode, started: false, canWrite: false, news: true, achievementAlerts: true, blockedAt: null, createdAt: now,
    };
    if (firstName) user.firstName = firstName;
    if (languageCode) user.languageCode = languageCode;
    if (started) user.started = true;
    if (canWrite !== undefined) user.canWrite = canWrite;
    if (started || canWrite) user.blockedAt = null; // they are back
    this.save();
  }

  async getUser(id) {
    const u = this.state.users[id];
    return u ? { ...u } : null;
  }

  async setPrefs(id, prefs) {
    const u = this.state.users[id];
    if (!u) return;
    if (prefs.news !== undefined) u.news = prefs.news;
    if (prefs.achievementAlerts !== undefined) u.achievementAlerts = prefs.achievementAlerts;
    this.save();
  }

  async markBlocked(id) {
    const u = this.state.users[id];
    if (!u) return;
    u.blockedAt = new Date().toISOString();
    this.save();
  }

  async recordAchievements(playerId, ids) {
    const mine = this.state.achievements[playerId] ??= dict();
    const fresh = [...new Set(ids)].filter((id) => !mine[id]);
    const now = new Date().toISOString();
    for (const id of fresh) mine[id] = now;
    if (fresh.length) this.save();
    return fresh;
  }

  async achievementsFor(playerId) {
    return Object.entries(this.state.achievements[playerId] ?? {})
      .map(([id, earnedAt]) => ({ id, earnedAt }))
      .sort((a, b) => a.earnedAt.localeCompare(b.earnedAt));
  }

  async claimBroadcast(announcementId, leaseMs) {
    const now = Date.now();
    const b = this.state.broadcasts[announcementId] ??= { cursor: 0, sent: 0, failed: 0, finishedAt: null, leaseUntil: 0 };
    if (b.finishedAt || b.leaseUntil > now) return null;
    b.leaseUntil = now + leaseMs;
    this.save();
    return { cursor: b.cursor, sent: b.sent, failed: b.failed };
  }

  async recipients(afterId, limit) {
    return Object.values(this.state.users)
      .filter((u) => u.id > afterId && u.news && reachable(u))
      .sort((a, b) => a.id - b.id)
      .slice(0, limit)
      .map((u) => ({ id: u.id, firstName: u.firstName }));
  }

  async saveBroadcast(announcementId, progress, leaseMs) {
    Object.assign(this.state.broadcasts[announcementId], progress, { leaseUntil: Date.now() + leaseMs });
    this.save();
  }

  async finishBroadcast(announcementId, progress) {
    Object.assign(this.state.broadcasts[announcementId], progress, { finishedAt: new Date().toISOString(), leaseUntil: 0 });
    this.save();
  }

  async createLogin({ nonceHash, code, webPlayer, expiresAt }) {
    const now = Date.now();
    // drop expired sign-ins as new ones arrive, so the file does not grow forever
    for (const [hash, l] of Object.entries(this.state.logins)) if (Date.parse(l.expiresAt) < now) delete this.state.logins[hash];
    this.state.logins[nonceHash] = { code, webPlayer, telegramId: null, expiresAt, claimedAt: null };
    this.save();
  }

  async getLogin(nonceHash) {
    const l = this.state.logins[nonceHash];
    return l ? { ...l } : null;
  }

  async approveLogin(nonceHash, telegramId) {
    const l = this.state.logins[nonceHash];
    if (!l || Date.parse(l.expiresAt) < Date.now() || l.claimedAt) return false;
    if (l.telegramId !== null) return l.telegramId === telegramId;
    l.telegramId = telegramId;
    this.save();
    return true;
  }

  async claimLogin(nonceHash, webPlayer) {
    const l = this.state.logins[nonceHash];
    if (!l || l.telegramId === null || l.claimedAt || l.webPlayer !== webPlayer || Date.parse(l.expiresAt) < Date.now()) return null;
    l.claimedAt = new Date().toISOString();
    this.save();
    return l.telegramId;
  }

  async linkPlayer(alias, playerId) {
    if (alias === playerId || this.state.links[alias]) return;
    this.state.links[alias] = { playerId, linkedAt: new Date().toISOString() };
    this.save();
  }

  async aliasesOf(playerId) {
    return Object.entries(this.state.links).filter(([, l]) => l.playerId === playerId).map(([alias]) => alias);
  }

  async close() {}

  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, JSON.stringify(this.state, null, 2));
    renameSync(temp, this.file); // atomic replace: never a half-written file
  }
}

/** The same, in Postgres. Pass the PgLedger: the tables come from the same schema.sql and pool. */
export class PgBotStore {
  constructor({ pool, schema, ready }) {
    this.pool = pool;
    this.s = schema;
    this.ready = ready;
  }

  async query(sql, params) {
    await this.ready;
    return this.pool.query(sql, params);
  }

  async upsertUser({ id, firstName = '', languageCode = null, started = false, canWrite }) {
    await this.query(
      `insert into ${this.s}.bot_users (user_id, first_name, language_code, started, can_write)
       values ($1, $2, $3, $4, coalesce($5, false))
       on conflict (user_id) do update set
         first_name    = case when excluded.first_name <> '' then excluded.first_name else bot_users.first_name end,
         language_code = coalesce(excluded.language_code, bot_users.language_code),
         started       = bot_users.started or excluded.started,
         can_write     = coalesce($5, bot_users.can_write),
         blocked_at    = case when excluded.started or coalesce($5, false) then null else bot_users.blocked_at end,
         updated_at    = now()`,
      [id, firstName, languageCode, started, canWrite ?? null]);
  }

  async getUser(id) {
    const { rows } = await this.query(`select * from ${this.s}.bot_users where user_id = $1`, [id]);
    const r = rows[0];
    return r ? {
      id: Number(r.user_id), firstName: r.first_name, started: r.started, canWrite: r.can_write,
      news: r.news, achievementAlerts: r.achievement_alerts, blockedAt: r.blocked_at?.toISOString() ?? null,
    } : null;
  }

  async setPrefs(id, { news = null, achievementAlerts = null }) {
    await this.query(
      `update ${this.s}.bot_users set news = coalesce($2, news), achievement_alerts = coalesce($3, achievement_alerts), updated_at = now()
       where user_id = $1`, [id, news, achievementAlerts]);
  }

  async markBlocked(id) {
    await this.query(`update ${this.s}.bot_users set blocked_at = now(), updated_at = now() where user_id = $1`, [id]);
  }

  async recordAchievements(playerId, ids) {
    if (!ids.length) return [];
    // unnest + on conflict: one round trip, and two reports racing each other still notify once
    const { rows } = await this.query(
      `insert into ${this.s}.achievements (player_id, achievement_id)
       select $1, unnest($2::text[]) on conflict do nothing returning achievement_id`,
      [playerId, [...new Set(ids)]]);
    const fresh = new Set(rows.map((r) => r.achievement_id));
    return ids.filter((id, i) => fresh.has(id) && ids.indexOf(id) === i); // keep the reported order
  }

  async achievementsFor(playerId) {
    const { rows } = await this.query(
      `select achievement_id, earned_at from ${this.s}.achievements where player_id = $1 order by earned_at, achievement_id`, [playerId]);
    return rows.map((r) => ({ id: r.achievement_id, earnedAt: r.earned_at.toISOString() }));
  }

  async claimBroadcast(announcementId, leaseMs) {
    const lease = `now() + $2 * interval '1 millisecond'`;
    const created = await this.query(
      `insert into ${this.s}.bot_broadcasts (announcement_id, lease_until) values ($1, ${lease})
       on conflict (announcement_id) do nothing returning last_user_id, sent, failed`, [announcementId, leaseMs]);
    // an existing row: take it over only if it is unfinished and nobody holds the lease
    const { rows } = created.rowCount ? created : await this.query(
      `update ${this.s}.bot_broadcasts set lease_until = ${lease}
       where announcement_id = $1 and finished_at is null and (lease_until is null or lease_until < now())
       returning last_user_id, sent, failed`, [announcementId, leaseMs]);
    const r = rows[0];
    return r ? { cursor: Number(r.last_user_id), sent: r.sent, failed: r.failed } : null;
  }

  async recipients(afterId, limit) {
    const { rows } = await this.query(
      `select user_id, first_name from ${this.s}.bot_users
       where user_id > $1 and news and (started or can_write) and blocked_at is null
       order by user_id limit $2`, [afterId, limit]);
    return rows.map((r) => ({ id: Number(r.user_id), firstName: r.first_name }));
  }

  async saveBroadcast(announcementId, { cursor, sent, failed }, leaseMs) {
    await this.query(
      `update ${this.s}.bot_broadcasts set last_user_id = $2, sent = $3, failed = $4, lease_until = now() + $5 * interval '1 millisecond'
       where announcement_id = $1`, [announcementId, cursor, sent, failed, leaseMs]);
  }

  async finishBroadcast(announcementId, { cursor, sent, failed }) {
    await this.query(
      `update ${this.s}.bot_broadcasts set last_user_id = $2, sent = $3, failed = $4, finished_at = now(), lease_until = null
       where announcement_id = $1`, [announcementId, cursor, sent, failed]);
  }

  async createLogin({ nonceHash, code, webPlayer, expiresAt }) {
    await this.query(`delete from ${this.s}.web_logins where expires_at < now() - interval '1 day'`);
    await this.query(
      `insert into ${this.s}.web_logins (nonce_hash, code, web_player, expires_at) values ($1, $2, $3, $4)`,
      [nonceHash, code, webPlayer, expiresAt]);
  }

  async getLogin(nonceHash) {
    const { rows } = await this.query(`select * from ${this.s}.web_logins where nonce_hash = $1`, [nonceHash]);
    const r = rows[0];
    return r ? {
      code: r.code, webPlayer: r.web_player, telegramId: r.telegram_id === null ? null : Number(r.telegram_id),
      expiresAt: r.expires_at.toISOString(), claimedAt: r.claimed_at?.toISOString() ?? null,
    } : null;
  }

  async approveLogin(nonceHash, telegramId) {
    // first tap wins: a second Telegram account cannot take over a sign-in someone already approved
    const { rows } = await this.query(
      `update ${this.s}.web_logins set telegram_id = $2, approved_at = coalesce(approved_at, now())
       where nonce_hash = $1 and expires_at > now() and claimed_at is null and (telegram_id is null or telegram_id = $2)
       returning nonce_hash`, [nonceHash, telegramId]);
    return rows.length > 0;
  }

  async claimLogin(nonceHash, webPlayer) {
    const { rows } = await this.query(
      `update ${this.s}.web_logins set claimed_at = now()
       where nonce_hash = $1 and web_player = $2 and telegram_id is not null and claimed_at is null and expires_at > now()
       returning telegram_id`, [nonceHash, webPlayer]);
    return rows.length ? Number(rows[0].telegram_id) : null;
  }

  async linkPlayer(alias, playerId) {
    if (alias === playerId) return;
    await this.query(
      `insert into ${this.s}.player_links (alias, player_id) values ($1, $2) on conflict (alias) do nothing`, [alias, playerId]);
  }

  async aliasesOf(playerId) {
    const { rows } = await this.query(`select alias from ${this.s}.player_links where player_id = $1`, [playerId]);
    return rows.map((r) => r.alias);
  }

  async close() {} // the ledger owns the pool
}
