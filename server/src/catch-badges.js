/**
 * Catch badges: a Tamamogram badge for every fish and creature in the game, awarded the first
 * time a player lands one. They show on the player's Tamamo profile and on the game's Tamamogram
 * page. Off unless CATCH_BADGES=true (see docs/BADGES.md).
 *
 * The species, their names and their order mirror client/src/data/content.ts; test/catch-badges.test.js
 * checks that, so a species added to the game without a badge fails the tests. Each badge's key is
 * `catch-<species id>`: Tamamo keys are fixed once made, so never rename one.
 *
 * Who caught what lives in the player's save, on their device: the server never sees a catch. So
 * a badge is awarded on the game's report (the journal's species), from a Telegram account the
 * server has verified, the same trust as achievements. Keep GRAM rewards off these badges: a
 * modified client could report every species.
 */

/** [species id, name, rarity, kind, night] in the game's order. */
const SPECIES = [
  ['anchovy', "Anchovy", 'common', 'fish'],
  ['sardine', "Sardine", 'common', 'fish'],
  ['shrimp', "Shrimp", 'common', 'shell'],
  ['jelly', "Moon Jelly", 'common', 'odd'],
  ['mackerel', "Mackerel", 'common', 'fish'],
  ['mullet', "Grey Mullet", 'common', 'fish'],
  ['crab', "Rock Crab", 'common', 'shell'],
  ['bream', "Sea Bream", 'common', 'fish'],
  ['puffer', "Pufferfish", 'uncommon', 'odd'],
  ['flounder', "Flounder", 'uncommon', 'fish'],
  ['snapper', "Red Snapper", 'uncommon', 'fish'],
  ['squid', "Squid", 'uncommon', 'ceph'],
  ['seabass', "Sea Bass", 'uncommon', 'fish'],
  ['cuttle', "Cuttlefish", 'uncommon', 'ceph'],
  ['parrot', "Parrotfish", 'uncommon', 'fish'],
  ['moray', "Moray Eel", 'uncommon', 'fish'],
  ['lobster', "Spiny Lobster", 'uncommon', 'shell'],
  ['octopus', "Octopus", 'rare', 'ceph'],
  ['lionfish', "Lionfish", 'rare', 'odd'],
  ['grouper', "Grouper", 'rare', 'fish'],
  ['ray', "Stingray", 'rare', 'ray'],
  ['amberjack', "Amberjack", 'rare', 'fish'],
  ['kingcrab', "King Crab", 'rare', 'shell'],
  ['tuna', "Bluefin Tuna", 'rare', 'fish'],
  ['koi', "Golden Koi", 'epic', 'fish'],
  ['angler', "Anglerfish", 'epic', 'odd'],
  ['swordfish', "Swordfish", 'epic', 'fish'],
  ['hammerhead', "Hammerhead", 'epic', 'shark'],
  ['manta', "Manta Ray", 'epic', 'ray'],
  ['sunfish', "Ocean Sunfish", 'epic', 'odd'],
  ['coelacanth', "Coelacanth", 'epic', 'fish'],
  ['marlin', "Blue Marlin", 'legendary', 'fish'],
  ['oarfish', "Giant Oarfish", 'legendary', 'odd'],
  ['whiteshark', "Great White", 'legendary', 'shark'],
  ['kraken', "Colossal Squid", 'legendary', 'ceph'],
  ['megalodon', "Megalodon", 'legendary', 'shark'],
  ['reefdragon', "Coral Wyrm", 'mythic', 'dragon'],
  ['stormdragon', "Storm Serpent", 'mythic', 'dragon'],
  ['abyssdragon', "Abyssal Leviathan", 'mythic', 'dragon'],
  ['tidedragon', "Tide Emperor", 'mythic', 'dragon'],
  ['sunkoi', "Sunfire Koi", 'legendary', 'myth'],
  ['sirenray', "Siren Ray", 'legendary', 'myth'],
  ['ghostmarlin', "Ghost Marlin", 'legendary', 'myth'],
  ['narwhal', "Narwhal", 'legendary', 'myth'],
  ['whitewhale', "White Whale", 'legendary', 'myth'],
  ['seakraken', "Kraken", 'mythic', 'myth'],
  ['islandturtle', "Island Turtle", 'mythic', 'myth'],
  ['worldserpent', "World Serpent", 'mythic', 'myth'],
  ['lanternfish', "Lanternfish", 'common', 'fish', true],
  ['combjelly', "Comb Jelly", 'common', 'odd', true],
  ['hatchetfish', "Hatchetfish", 'uncommon', 'fish', true],
  ['crystaljelly', "Crystal Jelly", 'uncommon', 'odd', true],
  ['fireflysquid', "Firefly Squid", 'uncommon', 'ceph', true],
  ['lionsmane', "Lion's Mane Jelly", 'rare', 'odd', true],
  ['viperfish', "Viperfish", 'rare', 'fish', true],
  ['moonkoi', "Moonlit Koi", 'epic', 'fish', true],
  ['crownjelly', "Abyssal Crown Jelly", 'epic', 'odd', true],
  ['auroraray', "Aurora Ray", 'legendary', 'myth', true],
  ['starwhale', "Starlight Whale", 'mythic', 'myth', true],
  ['phantommedusa', "Phantom Medusa", 'mythic', 'myth', true],
];

/** Tamamo's limits on a custom badge: key [a-z0-9][a-z0-9_-]{0,39}, name 40, description 140. */
export const KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;

const ARTICLE = (name) => (/^[AEIOU]/.test(name) ? 'an' : 'a');

/** A sentence for the badge, from what kind of catch it is. */
function describe(name, rarity, kind, night) {
  if (kind === 'dragon') return `Landed the ${name}, a sea dragon that only rises for a Dragon Shrine.`;
  if (kind === 'myth') return night
    ? `Landed the ${name}, a night legend of the open ocean.`
    : `Landed the ${name}, a legend of the open ocean.`;
  if (night) return `Landed ${ARTICLE(name)} ${name}, a glowing catch that only bites after dark.`;
  if (rarity === 'legendary') return `Landed ${ARTICLE(name)} ${name}, one of the legendary catches of the deep.`;
  if (rarity === 'epic') return `Landed ${ARTICLE(name)} ${name}, an epic catch few anglers ever see.`;
  if (rarity === 'rare') return `Landed ${ARTICLE(name)} ${name}, a rare catch.`;
  return `Landed ${ARTICLE(name)} ${name} in Notable Fishing Terrains.`;
}

/** Every catch badge: { key, species, name, description, rarity, art } in the game's order. */
export const CATCH_BADGES = SPECIES.map(([species, name, rarity, kind, night = false]) => ({
  key: `catch-${species}`,
  species,
  name,
  description: describe(name, rarity, kind, night),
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
