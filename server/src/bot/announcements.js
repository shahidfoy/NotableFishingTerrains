import { readFileSync } from 'node:fs';

/**
 * Game update announcements, from server/announcements.json (newest first). Each entry is shown
 * under "What's new" in the bot, and an entry with "broadcast": true is also sent once to every
 * player the bot may message, a few minutes after the deploy that adds it has come up healthy
 * (see Bot.broadcastPending). To announce a big feature: add an entry in the same pull request
 * as the feature. The id must be new; changing an entry after it went out does not resend it.
 *
 *   {
 *     "id": "2026-10-achievements",       unique, never reused: it is how a broadcast is sent once
 *     "date": "2026-10-11",               the day it ships; entries older than BROADCAST_MAX_AGE_DAYS
 *                                         are never broadcast (a bot switched on late stays quiet)
 *     "title": "Achievements are here",
 *     "text": "Telegram HTML: <b>, <i>, <u>, <s>, <a href=\"...\">, <code>, <tg-spoiler>",
 *     "image": "bot/achievements.jpg",    optional: a path on the game's site (client/public/...)
 *                                         or a full https URL
 *     "broadcast": true
 *   }
 */
export const BROADCAST_MAX_AGE_DAYS = 14;

const ALLOWED_TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 'ins', 's', 'strike', 'del', 'a', 'code', 'pre', 'tg-spoiler', 'blockquote']);
const CAPTION_LIMIT = 1024; // a photo caption
const MESSAGE_LIMIT = 4096; // a text message

export function loadAnnouncements(file = new URL('../../announcements.json', import.meta.url)) {
  const list = JSON.parse(readFileSync(file, 'utf8'));
  const problems = validateAnnouncements(list);
  if (problems.length) throw new Error(`announcements.json: ${problems.join('; ')}`);
  return list;
}

/** Everything wrong with the list, so a broken entry fails the tests, not a broadcast. */
export function validateAnnouncements(list) {
  if (!Array.isArray(list)) return ['must be a JSON array'];
  const problems = [];
  const seen = new Set();
  for (const [i, a] of list.entries()) {
    const at = `entry ${i} (${a?.id ?? 'no id'})`;
    if (!a || typeof a !== 'object') { problems.push(`${at} is not an object`); continue; }
    if (typeof a.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{2,63}$/.test(a.id)) problems.push(`${at}: id must be 3-64 of a-z 0-9 _ -`);
    else if (seen.has(a.id)) problems.push(`${at}: duplicate id`);
    seen.add(a.id);
    if (typeof a.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(a.date) || Number.isNaN(Date.parse(a.date))) problems.push(`${at}: date must be YYYY-MM-DD`);
    if (typeof a.title !== 'string' || !a.title.trim()) problems.push(`${at}: title is required`);
    if (typeof a.text !== 'string' || !a.text.trim()) problems.push(`${at}: text is required`);
    if (a.image !== undefined && (typeof a.image !== 'string' || /^http:/i.test(a.image))) problems.push(`${at}: image must be a site path or an https URL`);
    if (a.broadcast !== undefined && typeof a.broadcast !== 'boolean') problems.push(`${at}: broadcast must be true or false`);
    if (typeof a.title === 'string' && typeof a.text === 'string') {
      const html = announcementHtml(a);
      const bad = badTags(html);
      if (bad.length) problems.push(`${at}: Telegram does not allow <${bad.join('>, <')}>`);
      const limit = a.image ? CAPTION_LIMIT : MESSAGE_LIMIT;
      if (visibleLength(html) > limit) problems.push(`${at}: ${visibleLength(html)} characters, over Telegram's ${limit}${a.image ? ' for a photo caption' : ''}`);
    }
  }
  return problems;
}

/** The message body: bold title, a blank line, the text. */
export const announcementHtml = (a) => `📰 <b>${escapeHtml(a.title)}</b>\n\n${a.text}`;

/** Whether it is still fresh enough to send to everyone. */
export const broadcastable = (a, now = Date.now()) =>
  a.broadcast === true && now - Date.parse(a.date) <= BROADCAST_MAX_AGE_DAYS * 86_400_000;

/** Full URL of the image, or null. */
export const imageUrl = (a, publicUrl) =>
  !a.image ? null : /^https:\/\//i.test(a.image) ? a.image : `${publicUrl}/${a.image.replace(/^\//, '')}`;

export const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function badTags(html) {
  const bad = new Set();
  for (const [, name] of html.matchAll(/<\/?([a-z][a-z0-9-]*)/gi)) if (!ALLOWED_TAGS.has(name.toLowerCase())) bad.add(name);
  return [...bad];
}

/**
 * Telegram counts the text after entities are parsed: tags do not count, &amp; is one character.
 * Counted, not stripped: this only measures the text, it never cleans HTML for sending.
 */
function visibleLength(html) {
  let length = html.length;
  // one pass, left to right, so an entity inside a tag (an href's &amp;) goes with its tag
  for (const [token] of html.matchAll(/<[^>]+>|&(?:amp|lt|gt|quot);/g)) length -= token.startsWith('<') ? token.length : token.length - 1;
  return length;
}
