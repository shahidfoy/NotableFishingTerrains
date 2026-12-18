/**
 * Catch badges: a Tamamogram badge for each of the game's rarest catches (its legendary and mythic
 * fish and creatures), awarded the first time a player lands one. They show on the player's Tamamo
 * profile and on the game's Tamamogram page. Off unless CATCH_BADGES=true (see docs/BADGES.md).
 *
 * The species, their names and their order mirror client/src/data/content.ts; test/catch-badges.test.js
 * checks that, so a legendary or mythic species added to the game without a badge fails the tests.
 * Each badge's key is `catch-<species id>`: Tamamo keys are fixed once made, so never rename one.
 *
 * Who caught what lives in the player's save, on their device: the server never sees a catch. So
 * a badge is awarded on the game's report (the journal's species), from a Telegram account the
 * server has verified, the same trust as achievements. Keep GRAM rewards off these badges: a
 * modified client could report every species.
 */

/** The rarities that earn a badge. */
export const BADGE_RARITIES = ['legendary', 'mythic'];

/** [species id, name, rarity, description] in the game's order. */
const SPECIES = [
  ['marlin', 'Blue Marlin', 'legendary', 'Landed a Blue Marlin, the open sea\'s fastest fighter.'],
  ['oarfish', 'Giant Oarfish', 'legendary', 'Landed a Giant Oarfish, the long silver ribbon of the twilight deep.'],
  ['whiteshark', 'Great White', 'legendary', 'Landed a Great White and lived to tell it.'],
  ['kraken', 'Colossal Squid', 'legendary', 'Landed a Colossal Squid up from the black abyss.'],
  ['megalodon', 'Megalodon', 'legendary', 'Landed a Megalodon, the shark too big for any boat.'],
  ['reefdragon', 'Coral Wyrm', 'mythic', 'Landed the Coral Wyrm, the reef\'s sea dragon, called up at a Dragon Shrine.'],
  ['stormdragon', 'Storm Serpent', 'mythic', 'Landed the Storm Serpent, the sea dragon that rides the thunder.'],
  ['abyssdragon', 'Abyssal Leviathan', 'mythic', 'Landed the Abyssal Leviathan, the sea dragon of the deepest dark.'],
  ['tidedragon', 'Tide Emperor', 'mythic', 'Landed the Tide Emperor, greatest of the sea dragons.'],
  ['sunkoi', 'Sunfire Koi', 'legendary', 'Landed the Sunfire Koi, the island\'s burning gold legend.'],
  ['sirenray', 'Siren Ray', 'legendary', 'Landed the Siren Ray, the lagoon legend sailors sing about.'],
  ['ghostmarlin', 'Ghost Marlin', 'legendary', 'Landed the Ghost Marlin out of the fog of the open ocean.'],
  ['narwhal', 'Narwhal', 'legendary', 'Landed a Narwhal from under the far northern ice.'],
  ['whitewhale', 'White Whale', 'legendary', 'Landed the White Whale at last.'],
  ['seakraken', 'Kraken', 'mythic', 'Landed the Kraken, sinker of ships.'],
  ['islandturtle', 'Island Turtle', 'mythic', 'Landed the Island Turtle, a whole island on its back.'],
  ['worldserpent', 'World Serpent', 'mythic', 'Landed the World Serpent, coiled around the edge of the world.'],
  ['auroraray', 'Aurora Ray', 'legendary', 'Landed the Aurora Ray, a night legend that swims under the northern lights.'],
  ['starwhale', 'Starlight Whale', 'mythic', 'Landed the Starlight Whale, a night legend made of stars.'],
  ['phantommedusa', 'Phantom Medusa', 'mythic', 'Landed the Phantom Medusa, a night legend that drifts under the full moon.'],
];

/** Tamamo's rule for badge keys. */
export const KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/** Every catch badge: { key, species, name, description, rarity, art } in the game's order. */
export const CATCH_BADGES = SPECIES.map(([species, name, rarity, description]) => ({
  key: `catch-${species}`,
  species,
  name,
  description,
  rarity,
  art: `badges/art/catch-${species}.png`,
}));

const BY_SPECIES = new Map(CATCH_BADGES.map((b) => [b.species, b]));

/** The badge for a species id the game reported, or null for anything else. */
export const catchBadge = (species) => (typeof species === 'string' ? BY_SPECIES.get(species) ?? null : null);

/** The key's mode, from its prefix (tm_live_sk_… / tm_test_sk_…): awards are recorded per mode. */
export const keyMode = (secretKey) => (/^tm_live_/.test(String(secretKey)) ? 'live' : 'test');

/**
 * Awards catch badges through Tamamo (@tamamo/sdk's `badges`, 1.9.0+) for what a player reports.
 * Only species the game has, only badges not already recorded for this player, at most one call
 * per badge. A badge the developer has not made on Tamamogram yet (BADGE_NOT_FOUND) or has archived
 * (BADGE_NOT_AWARDABLE) is skipped and asked for again on a later report, so creating it later
 * awards everyone who already caught that species. Anything else (badges switched off on Tamamo,
 * the rate limit, Tamamo unreachable) stops this report; the next one picks up where it left off.
 */
export class CatchBadgeAwarder {
  constructor({ badges, store, mode, log = console }) {
    this.badges = badges;
    this.store = store;
    this.mode = mode;
    this.log = log;
    /** Badges already logged as missing on Tamamogram, so the log says it once per badge. */
    this.warned = new Set();
  }

  /** `telegramId` is a verified Telegram user id; `caught` the species ids the game reported. */
  async report(telegramId, caught) {
    const playerId = `tg_${telegramId}`;
    const wanted = [...new Set(Array.isArray(caught) ? caught : [])].map(catchBadge).filter(Boolean);
    const have = new Set(await this.store.catchBadgesFor(playerId, this.mode));
    const todo = wanted.filter((b) => !have.has(b.key));
    const awarded = [];
    const missing = [];
    let stopped = null;
    for (const badge of todo) {
      try {
        const award = await this.badges.award(badge.key, { telegramId: Number(telegramId) });
        await this.store.recordCatchBadge({ playerId, badge: badge.key, mode: award?.mode ?? this.mode });
        awarded.push(badge.key);
      } catch (error) {
        if (error?.code === 'BADGE_NOT_FOUND' || error?.code === 'BADGE_NOT_AWARDABLE') {
          missing.push(badge.key);
          continue;
        }
        stopped = error?.code ?? 'INTERNAL_ERROR';
        this.log.warn(`Catch badges for ${playerId} stopped at ${badge.key}: ${error?.message ?? error}`);
        break;
      }
    }
    const fresh = missing.filter((k) => !this.warned.has(k));
    if (fresh.length) {
      for (const k of fresh) this.warned.add(k);
      this.log.warn(`Catch badges not on Tamamogram yet (create them, see docs/BADGES.md): ${fresh.join(', ')}`);
    }
    if (awarded.length) this.log.info(`Catch badges: ${playerId} earned ${awarded.join(', ')}`);
    return { awarded, missing, pending: todo.length - awarded.length - missing.length, stopped };
  }
}
