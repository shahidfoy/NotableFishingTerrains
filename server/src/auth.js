import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * Sign-in with Telegram for players outside the Mini App (a browser, or the game inside Tamamo's
 * player), so their purchases and rewards follow their Telegram account everywhere.
 *
 * Telegram's Login Widget is not usable here: it opens a popup, and Tamamo's player is a sandboxed
 * iframe that allows none. So the game's own bot does the proving, the way TV apps sign in:
 *
 *   1. the game asks POST /api/auth/telegram/start and gets a link t.me/<bot>?start=login_<nonce>
 *      and a 4-digit code to show;
 *   2. the player opens the link (or copies it), and the bot asks them to confirm, showing the code
 *      so they can check it is the sign-in they started;
 *   3. they tap Yes; Telegram tells the bot who tapped - the proof, since only Telegram can say it;
 *   4. the game, polling POST /api/auth/telegram/poll, gets a session token for `tg_<id>`, the
 *      same player id the Mini App uses, and the browser's old anonymous id is linked to it so what
 *      it bought comes along.
 *
 * The nonce is a bearer secret until claimed, so only its hash is stored, it expires in ten
 * minutes, it is claimed once, and only by the browser that started it.
 */

export const LOGIN_TTL_MS = 10 * 60_000;
export const SESSION_TTL_S = 90 * 24 * 3600;
export const NONCE = /^[A-Za-z0-9_-]{32}$/;

export function newLogin(now = Date.now()) {
  // 24 random bytes: 32 characters, inside Telegram's 64-character limit for a start parameter.
  const nonce = randomBytes(24).toString('base64url');
  return {
    nonce,
    nonceHash: hashNonce(nonce),
    code: String(randomInt(0, 10_000)).padStart(4, '0'),
    expiresAt: new Date(now + LOGIN_TTL_MS).toISOString(),
  };
}

export function hashNonce(nonce) {
  return createHash('sha256').update(String(nonce)).digest('hex');
}

/**
 * A session token for a Telegram player: `s1.<telegram id>.<expiry, unix seconds>.<signature>`.
 * Signed with a key derived from the bot token, so it needs no table and dies with the bot token
 * (rotating the token signs everybody out, which is what a leaked token calls for anyway).
 */
export function signSession(telegramId, botToken, now = Date.now()) {
  const payload = `s1.${telegramId}.${Math.floor(now / 1000) + SESSION_TTL_S}`;
  return `${payload}.${mac(payload, botToken)}`;
}

/** The Telegram id a genuine, unexpired session token is for, or null. */
export function sessionTelegramId(token, botToken, now = Date.now()) {
  if (typeof token !== 'string' || !botToken) return null;
  const match = /^(s1\.(\d{1,20})\.(\d{1,12}))\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return null;
  const expected = Buffer.from(mac(match[1], botToken));
  const given = Buffer.from(match[4]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (Number(match[3]) * 1000 < now) return null;
  const id = Number(match[2]);
  return Number.isSafeInteger(id) ? id : null;
}

function mac(payload, botToken) {
  const key = createHmac('sha256', 'nft-web-session').update(botToken).digest();
  return createHmac('sha256', key).update(payload).digest('base64url');
}
