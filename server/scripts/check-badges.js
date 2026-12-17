// Shows which catch badges (src/catch-badges.js) are made on Tamamogram and which are still to
// make. Read only: badges are made in the dashboard (Payments > Badges), because Tamamo has no
// secret-key API for making them. Run with the key of the mode you set up (test or live).
//
//   npm run check-badges            the table: key, name, art file, and its state on Tamamogram
//   npm run check-badges -- --todo  only the ones still to make, with their description to paste
import { TamamoServer, TamamoError } from '@tamamo/sdk/server';
import { CATCH_BADGES } from '../src/catch-badges.js';

if (!process.env.TAMAMO_SECRET_KEY) {
  console.error('Set TAMAMO_SECRET_KEY (the tm_test_sk_... or tm_live_sk_... key) in server/.env first.');
  process.exit(1);
}
const tamamo = new TamamoServer({
  secretKey: process.env.TAMAMO_SECRET_KEY,
  apiBaseUrl: process.env.TAMAMO_API_URL || undefined,
});
if (!tamamo.badges) {
  console.error('@tamamo/sdk is older than 1.9.0 (no badges): run npm install.');
  process.exit(1);
}

let made;
try {
  made = new Map((await tamamo.badges.list()).map((b) => [b.key, b]));
} catch (error) {
  if (error instanceof TamamoError && error.code === 'BADGES_DISABLED') {
    console.error('Badges are off on this Tamamo (TAMAMO_BADGES_ENABLED is not true there).');
    process.exit(1);
  }
  throw error;
}

const state = (b) => {
  const found = made.get(b.key);
  if (!found) return 'to make';
  if (found.archivedAt) return 'archived';
  if (found.hidden) return 'hidden by Tamamo';
  if (!found.awardable) return 'not awardable';
  return found.imageUrl ? 'ready' : 'ready, no picture';
};

const todo = process.argv.includes('--todo');
let left = 0;
for (const b of CATCH_BADGES) {
  const s = state(b);
  if (s !== 'ready') left++;
  if (todo && s === 'ready') continue;
  console.log(todo
    ? `${b.key}\n  name: ${b.name}\n  description: ${b.description}\n  picture: ${b.art}\n  (${s})\n`
    : `${s.padEnd(18)} ${b.key.padEnd(24)} ${b.name}`);
}
console.log(`\n${CATCH_BADGES.length - left} of ${CATCH_BADGES.length} catch badges ready on Tamamogram.`);
