// Makes the catch badges (src/catch-badges.js) on Tamamogram with the secret key, and uploads each
// one's picture from badges/art/. Needs Tamamo 4.26 or later (badges made through the API) with
// TAMAMO_BADGES_ENABLED=true. Safe to re-run: a badge that already exists is left as it is, and only
// gets its picture if it has none.
//
//   npm run create-badges               make what is missing
//   npm run create-badges -- --dry-run  say what it would make, change nothing
//   npm run create-badges -- --update   also rewrite the name and description of badges that differ
//
// Badges belong to the game, not to a mode, so a test key and a live key make the same ones.
// Pictures share the project's hourly upload allowance (60 by default) with item pictures; if it
// runs out, run this again in an hour and it carries on.
import { readFile } from 'node:fs/promises';
import { TamamoServer, TamamoError } from '@tamamo/sdk/server';
import { CATCH_BADGES } from '../src/catch-badges.js';

if (!process.env.TAMAMO_SECRET_KEY) {
  console.error('Set TAMAMO_SECRET_KEY (the tm_test_sk_... or tm_live_sk_... key) in server/.env first.');
  process.exit(1);
}
const dryRun = process.argv.includes('--dry-run');
const rewrite = process.argv.includes('--update');
const secretKey = process.env.TAMAMO_SECRET_KEY;
const apiBaseUrl = (process.env.TAMAMO_API_URL || 'https://tamamogram.com').replace(/\/$/, '');
const tamamo = new TamamoServer({ secretKey, apiBaseUrl });

// @tamamo/sdk 1.10 has these methods; with 1.9 the same endpoints are called directly.
const post = async (path, body) => {
  const res = await fetch(apiBaseUrl + path, {
    method: 'POST',
    headers: body instanceof FormData
      ? { Authorization: `Bearer ${secretKey}` }
      : { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' },
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const code = json?.error?.code ?? `HTTP_${res.status}`;
    throw new TamamoError(code, json?.error?.message ?? `Tamamo answered ${res.status}`, res.status);
  }
  return json;
};
const badgePath = (key) => `/api/v1/badges/${encodeURIComponent(key)}`;
const api = {
  create: (input) => tamamo.badges.create ? tamamo.badges.create(input) : post('/api/v1/badges', input),
  update: (key, input) => tamamo.badges.update ? tamamo.badges.update(key, input) : post(badgePath(key), input),
  setImage: (key, bytes) => {
    if (tamamo.badges.setImage) return tamamo.badges.setImage(key, bytes, `${key}.png`);
    const form = new FormData();
    form.append('image', new Blob([bytes], { type: 'image/png' }), `${key}.png`);
    return post(`${badgePath(key)}/image`, form);
  },
};

const stop = (error) => {
  const why = {
    BADGES_DISABLED: 'Badges are off on this Tamamo (TAMAMO_BADGES_ENABLED is not true there).',
    BADGE_LIMIT_REACHED: 'The project is at its custom badge limit (TAMAMO_BADGES_CUSTOM_PER_PROJECT, archived badges included).',
    RATE_LIMITED: 'Tamamo\'s hourly picture allowance is used up. Run this again in an hour; it carries on where it stopped.',
    NOT_FOUND: 'This Tamamo cannot make badges through the API yet: it needs 4.26 or later.',
    HTTP_404: 'This Tamamo cannot make badges through the API yet: it needs 4.26 or later.',
    HTTP_405: 'This Tamamo cannot make badges through the API yet: it needs 4.26 or later.',
  }[error?.code];
  console.error(why ?? `Stopped: ${error?.code ?? ''} ${error?.message ?? error}`);
  process.exit(1);
};

let made;
try {
  made = new Map((await tamamo.badges.list()).map((b) => [b.key, b]));
} catch (error) {
  stop(error);
}

let created = 0, pictured = 0, updated = 0;
for (const b of CATCH_BADGES) {
  let badge = made.get(b.key);
  try {
    if (!badge) {
      console.log(`${dryRun ? 'would make' : 'making'} ${b.key} (${b.name})`);
      if (dryRun) continue;
      badge = await api.create({ key: b.key, name: b.name, description: b.description });
      created++;
    } else if (badge.archivedAt) {
      console.log(`skipped  ${b.key}: archived on Tamamogram`);
      continue;
    } else if (rewrite && (badge.name !== b.name || (badge.description ?? '') !== b.description)) {
      console.log(`${dryRun ? 'would update' : 'updating'} ${b.key}`);
      if (!dryRun) { badge = await api.update(b.key, { name: b.name, description: b.description }); updated++; }
    }
    if (!badge.imageUrl) {
      console.log(`${dryRun ? 'would upload' : 'uploading'} ${b.art}`);
      if (dryRun) continue;
      const bytes = await readFile(new URL(`../../${b.art}`, import.meta.url));
      await api.setImage(b.key, bytes);
      pictured++;
    }
  } catch (error) {
    if (error instanceof TamamoError && error.code === 'BADGE_KEY_TAKEN') {
      console.log(`skipped  ${b.key}: already made`);
      continue;
    }
    console.log(`Made ${created}, updated ${updated}, uploaded ${pictured} pictures before stopping.`);
    stop(error);
  }
}
console.log(dryRun
  ? '\nDry run: nothing changed.'
  : `\nMade ${created} badges, updated ${updated}, uploaded ${pictured} pictures. ${CATCH_BADGES.length} catch badges in all.`);
