import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Check a Telegram Mini App's `initData` (Telegram.WebApp.initData) and return the Telegram user id
 * it vouches for, or null if it is not genuine, too old, or has no user.
 *
 * Telegram signs initData with a key derived from the bot token, so only Telegram (and this server)
 * can produce one: a player cannot claim someone else's id. The check, from the Mini Apps docs:
 *
 *   secret = HMAC_SHA256(key = "WebAppData", message = botToken)
 *   hash   = hex(HMAC_SHA256(key = secret, message = data_check_string))
 *
 * where data_check_string is every field except `hash`, as `key=value`, sorted by key, joined by "\n".
 */
export function telegramUserId(initData, botToken, options) {
  return telegramUser(initData, botToken, options)?.id ?? null;
}

/**
 * The Telegram user a genuine initData vouches for, or null (same checks as telegramUserId):
 * { id, firstName, languageCode, allowsWriteToPm } - the last says whether the bot may message them.
 */
export function telegramUser(initData, botToken, { maxAgeSeconds = 86400, now = Date.now() / 1000 } = {}) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return null;
  params.delete('hash');
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(dataCheckString).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;

  // A signed blob is still a bearer token: refuse old ones so a leaked one stops working.
  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || now - authDate > maxAgeSeconds) return null;
  try {
    const user = JSON.parse(params.get('user') ?? 'null');
    if (!Number.isSafeInteger(user?.id)) return null;
    return {
      id: user.id,
      firstName: typeof user.first_name === 'string' ? user.first_name.slice(0, 64) : '',
      languageCode: typeof user.language_code === 'string' ? user.language_code.slice(0, 16) : null,
      allowsWriteToPm: user.allows_write_to_pm === true,
    };
  } catch {
    return null;
  }
}

/** Build a signed initData string, the way Telegram does. For tests and local development. */
export function signInitData(fields, botToken) {
  const params = new URLSearchParams(fields);
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', createHmac('sha256', secret).update(dataCheckString).digest('hex'));
  return params.toString();
}
