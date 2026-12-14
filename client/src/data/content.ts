// Static game content. In Phase 2 this same table is mirrored server-side (the server is the
// source of truth for prices/costs); keep ids stable because saves and the DB reference them.

export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
/** What is actually on the hook — drives journal grouping and the catch card. */
export type FishKind = 'fish' | 'shell' | 'ceph' | 'shark' | 'ray' | 'odd' | 'dragon' | 'myth';

export interface Species {
  id: string;
  name: string;
  rarity: Rarity;
  kind: FishKind;
  price: number; // coins at average size
  size: [number, number]; // cm
  weight: number; // base spawn weight
  minDepth: number; // meters of water needed at the bobber
  fight: number; // how hard it pulls
  color: string;
  /** Only bites this far out from the base — the offshore gate (see Store.offshore). */
  minOff?: number;
  /** Only found over the reef shallows. */
  reef?: boolean;
  /** Your line has to be this strong before it will take the bait. */
  minRod?: number;
  /** Lure tier needed to interest it. */
  minLure?: number;
  /** Needs a Dragon Shrine on your base before it surfaces at all. */
  shrine?: boolean;
  /** Only bites out on the open ocean, fished from your own boat (or an island beach). */
  sea?: boolean;
  /** Only found in the lagoons around the islands out at sea. */
  island?: boolean;
  /** Only about after dark (see world/Glow.ts): the bioluminescent night shift. */
  night?: boolean;
  /** The colour it glows in the dark: its shadow lights up and the water around it glows. */
  glow?: string;
  pearls?: number; // rare currency dropped on landing
  scales?: number; // dragon scales dropped on landing
}

/**
 * Reward tuning. Coins only come from selling what you catch and grow, so these two knobs set how
 * fast the whole economy moves: the prices below are the "old" values, scaled once at load so
 * every sale, catch card and smokehouse payout stays consistent.
 */
export const FISH_REWARD = 2;
export const CROP_REWARD = 2.5;

const SPECIES_BASE: Species[] = [
  // ---- inshore commons: the bread and butter
  { id: 'anchovy', name: 'Anchovy', rarity: 'common', kind: 'fish', price: 3, size: [8, 16], weight: 34, minDepth: 0.5, fight: 0.5, color: '#b8c6cc' },
  { id: 'sardine', name: 'Sardine', rarity: 'common', kind: 'fish', price: 4, size: [12, 22], weight: 40, minDepth: 0.5, fight: 0.6, color: '#8fa7b3' },
  { id: 'shrimp', name: 'Shrimp', rarity: 'common', kind: 'shell', price: 6, size: [5, 12], weight: 22, minDepth: 0.5, fight: 0.4, color: '#e29a86' },
  { id: 'jelly', name: 'Moon Jelly', rarity: 'common', kind: 'odd', price: 9, size: [15, 45], weight: 12, minDepth: 1.2, fight: 0.3, color: '#cdb0e2' },
  { id: 'mackerel', name: 'Mackerel', rarity: 'common', kind: 'fish', price: 9, size: [25, 40], weight: 28, minDepth: 1, fight: 0.8, color: '#4d7f8f' },
  { id: 'mullet', name: 'Grey Mullet', rarity: 'common', kind: 'fish', price: 12, size: [20, 40], weight: 18, minDepth: 1, fight: 0.8, color: '#a8b39a' },
  { id: 'crab', name: 'Rock Crab', rarity: 'common', kind: 'shell', price: 14, size: [10, 25], weight: 16, minDepth: 0.8, fight: 0.9, color: '#cf6a4a' },
  { id: 'bream', name: 'Sea Bream', rarity: 'common', kind: 'fish', price: 16, size: [25, 45], weight: 20, minDepth: 1.5, fight: 1.0, color: '#c7b8a3' },

  // ---- uncommons: reward the first rod and lure upgrades
  { id: 'puffer', name: 'Pufferfish', rarity: 'uncommon', kind: 'odd', price: 30, size: [15, 30], weight: 10, minDepth: 1.5, fight: 0.7, color: '#d9c56b' },
  { id: 'flounder', name: 'Flounder', rarity: 'uncommon', kind: 'fish', price: 34, size: [25, 55], weight: 9, minDepth: 2, fight: 0.9, color: '#8d7f63' },
  { id: 'snapper', name: 'Red Snapper', rarity: 'uncommon', kind: 'fish', price: 38, size: [35, 70], weight: 9, minDepth: 2.5, fight: 1.2, color: '#d9644f' },
  { id: 'squid', name: 'Squid', rarity: 'uncommon', kind: 'ceph', price: 42, size: [25, 55], weight: 8, minDepth: 2, fight: 1.0, color: '#e0a7ae' },
  { id: 'seabass', name: 'Sea Bass', rarity: 'uncommon', kind: 'fish', price: 46, size: [40, 80], weight: 8, minDepth: 2.2, fight: 1.3, color: '#7f8f9a' },
  { id: 'cuttle', name: 'Cuttlefish', rarity: 'uncommon', kind: 'ceph', price: 48, size: [20, 45], weight: 6, minDepth: 2, fight: 1.0, color: '#b0a2c8' },
  { id: 'parrot', name: 'Parrotfish', rarity: 'uncommon', kind: 'fish', price: 52, size: [25, 50], weight: 7, minDepth: 1.2, fight: 0.9, color: '#3fa0a8', reef: true },
  { id: 'moray', name: 'Moray Eel', rarity: 'uncommon', kind: 'fish', price: 58, size: [60, 140], weight: 5, minDepth: 2.4, fight: 1.5, color: '#5f7a4a' },
  { id: 'lobster', name: 'Spiny Lobster', rarity: 'uncommon', kind: 'shell', price: 70, size: [25, 50], weight: 5, minDepth: 1.4, fight: 1.1, color: '#c0442f', reef: true },

  // ---- rares: need a real rod
  { id: 'octopus', name: 'Octopus', rarity: 'rare', kind: 'ceph', price: 110, size: [40, 90], weight: 4.5, minDepth: 2.5, fight: 1.4, color: '#b0617a', minRod: 2 },
  { id: 'lionfish', name: 'Lionfish', rarity: 'rare', kind: 'odd', price: 140, size: [20, 40], weight: 3, minDepth: 1.4, fight: 1.1, color: '#e2743c', reef: true, minRod: 2 },
  { id: 'grouper', name: 'Grouper', rarity: 'rare', kind: 'fish', price: 150, size: [60, 120], weight: 4, minDepth: 3.5, fight: 1.8, color: '#7a6a4f', minRod: 2 },
  { id: 'ray', name: 'Stingray', rarity: 'rare', kind: 'ray', price: 175, size: [60, 130], weight: 3.2, minDepth: 3, fight: 1.6, color: '#6c7a80', minRod: 2 },
  { id: 'amberjack', name: 'Amberjack', rarity: 'rare', kind: 'fish', price: 190, size: [70, 140], weight: 3, minDepth: 3.4, fight: 1.9, color: '#9fb0a0', minRod: 2, minLure: 2 },
  { id: 'kingcrab', name: 'King Crab', rarity: 'rare', kind: 'shell', price: 230, size: [40, 90], weight: 2, minDepth: 1.6, fight: 1.7, color: '#a33c2c', reef: true, minRod: 3 },
  { id: 'tuna', name: 'Bluefin Tuna', rarity: 'rare', kind: 'fish', price: 300, size: [90, 180], weight: 2.4, minDepth: 4, fight: 2.2, color: '#35607f', minRod: 3, minLure: 2, minOff: 18 },

  // ---- epics: gear checks, and the first reasons to fish far from the deck
  { id: 'koi', name: 'Golden Koi', rarity: 'epic', kind: 'fish', price: 420, size: [40, 70], weight: 1.2, minDepth: 0.8, fight: 1.4, color: '#f2b43c', minLure: 3 },
  { id: 'angler', name: 'Anglerfish', rarity: 'epic', kind: 'odd', price: 560, size: [30, 70], weight: 0.9, minDepth: 5, fight: 1.9, color: '#52456b', minRod: 4, minLure: 3, minOff: 22 },
  { id: 'swordfish', name: 'Swordfish', rarity: 'epic', kind: 'fish', price: 640, size: [150, 300], weight: 1.0, minDepth: 4.4, fight: 2.6, color: '#4a6f8f', minRod: 4, minLure: 3, minOff: 18 },
  { id: 'hammerhead', name: 'Hammerhead', rarity: 'epic', kind: 'shark', price: 720, size: [180, 360], weight: 0.9, minDepth: 4.4, fight: 2.8, color: '#7d8c93', minRod: 4, minLure: 3, minOff: 20 },
  { id: 'manta', name: 'Manta Ray', rarity: 'epic', kind: 'ray', price: 800, size: [200, 420], weight: 0.8, minDepth: 4.6, fight: 2.5, color: '#4d5a63', minRod: 4, minLure: 4, minOff: 20 },
  { id: 'sunfish', name: 'Ocean Sunfish', rarity: 'epic', kind: 'odd', price: 880, size: [140, 300], weight: 0.6, minDepth: 4.2, fight: 2.4, color: '#9aa7ad', minRod: 4, minLure: 4, minOff: 22 },
  { id: 'coelacanth', name: 'Coelacanth', rarity: 'epic', kind: 'fish', price: 1500, size: [90, 180], weight: 0.35, minDepth: 5.2, fight: 2.3, color: '#4f6a5a', minRod: 5, minLure: 4, minOff: 26, pearls: 1 },

  // ---- legendaries: the pearl economy. Rare, far out, and they pull hard.
  { id: 'marlin', name: 'Blue Marlin', rarity: 'legendary', kind: 'fish', price: 2400, size: [180, 360], weight: 0.3, minDepth: 4.8, fight: 3.2, color: '#2f5f9e', minRod: 5, minLure: 4, minOff: 22, pearls: 1 },
  { id: 'oarfish', name: 'Giant Oarfish', rarity: 'legendary', kind: 'odd', price: 3400, size: [300, 700], weight: 0.2, minDepth: 5.2, fight: 3.4, color: '#b8c2cf', minRod: 5, minLure: 5, minOff: 26, pearls: 2 },
  { id: 'whiteshark', name: 'Great White', rarity: 'legendary', kind: 'shark', price: 4400, size: [320, 600], weight: 0.16, minDepth: 5.4, fight: 4.0, color: '#8d9aa0', minRod: 6, minLure: 5, minOff: 26, pearls: 2 },
  { id: 'kraken', name: 'Colossal Squid', rarity: 'legendary', kind: 'ceph', price: 6200, size: [400, 900], weight: 0.1, minDepth: 5.6, fight: 4.4, color: '#7d3f6a', minRod: 6, minLure: 6, minOff: 30, pearls: 3 },
  { id: 'megalodon', name: 'Megalodon', rarity: 'legendary', kind: 'shark', price: 9500, size: [700, 1400], weight: 0.05, minDepth: 5.8, fight: 5.0, color: '#5f6b72', minRod: 7, minLure: 6, minOff: 30, pearls: 5 },

  // ---- dragons: need the Dragon Shrine, a master lure, and some nerve
  { id: 'reefdragon', name: 'Coral Wyrm', rarity: 'mythic', kind: 'dragon', price: 16000, size: [400, 800], weight: 0.05, minDepth: 1.6, fight: 4.6, color: '#e0705a', reef: true, minRod: 7, minLure: 7, shrine: true, pearls: 4, scales: 1 },
  { id: 'stormdragon', name: 'Storm Serpent', rarity: 'mythic', kind: 'dragon', price: 28000, size: [600, 1200], weight: 0.03, minDepth: 5, fight: 5.2, color: '#6f8fd0', minRod: 7, minLure: 7, shrine: true, minOff: 26, pearls: 6, scales: 2 },
  { id: 'abyssdragon', name: 'Abyssal Leviathan', rarity: 'mythic', kind: 'dragon', price: 52000, size: [900, 1800], weight: 0.014, minDepth: 5.8, fight: 6.0, color: '#4a4372', minRod: 8, minLure: 8, shrine: true, minOff: 30, pearls: 10, scales: 4 },
  { id: 'tidedragon', name: 'Tide Emperor', rarity: 'mythic', kind: 'dragon', price: 95000, size: [1200, 2400], weight: 0.006, minDepth: 6, fight: 6.8, color: '#f2d27a', minRod: 8, minLure: 8, shrine: true, minOff: 34, pearls: 18, scales: 8 },

  // ---- ocean legends: only out on the open sea, from your own boat. Each one can surface as a
  // sighting (see world/SeaLife.ts); fishing near it makes that creature far likelier to bite.
  { id: 'sunkoi', name: 'Sunfire Koi', rarity: 'legendary', kind: 'myth', price: 1800, size: [50, 90], weight: 0.35, minDepth: 0.8, fight: 2.2, color: '#ff7a2a', minRod: 3, minLure: 3, sea: true, island: true, pearls: 1 },
  { id: 'sirenray', name: 'Siren Ray', rarity: 'legendary', kind: 'myth', price: 2600, size: [250, 480], weight: 0.28, minDepth: 4, fight: 2.8, color: '#3fb6c9', minRod: 4, minLure: 4, sea: true, minOff: 150, pearls: 1 },
  { id: 'ghostmarlin', name: 'Ghost Marlin', rarity: 'legendary', kind: 'myth', price: 3800, size: [220, 420], weight: 0.24, minDepth: 4.5, fight: 3.3, color: '#bfe6f2', minRod: 5, minLure: 4, sea: true, minOff: 220, pearls: 1 },
  { id: 'narwhal', name: 'Narwhal', rarity: 'legendary', kind: 'myth', price: 5200, size: [400, 550], weight: 0.18, minDepth: 5, fight: 3.7, color: '#8a9aa6', minRod: 5, minLure: 5, sea: true, minOff: 320, pearls: 2 },
  { id: 'whitewhale', name: 'White Whale', rarity: 'legendary', kind: 'myth', price: 8000, size: [1400, 2000], weight: 0.12, minDepth: 5.5, fight: 4.3, color: '#eef0ea', minRod: 6, minLure: 5, sea: true, minOff: 450, pearls: 3 },
  { id: 'seakraken', name: 'Kraken', rarity: 'mythic', kind: 'myth', price: 22000, size: [900, 1600], weight: 0.035, minDepth: 5.6, fight: 5.0, color: '#9a2f45', minRod: 6, minLure: 6, sea: true, minOff: 550, pearls: 5, scales: 1 },
  { id: 'islandturtle', name: 'Island Turtle', rarity: 'mythic', kind: 'myth', price: 30000, size: [1500, 3000], weight: 0.025, minDepth: 5, fight: 5.4, color: '#5f8a5a', minRod: 7, minLure: 6, sea: true, minOff: 400, pearls: 6, scales: 2 },
  { id: 'worldserpent', name: 'World Serpent', rarity: 'mythic', kind: 'myth', price: 70000, size: [2500, 5000], weight: 0.012, minDepth: 5.8, fight: 6.2, color: '#2f6b5a', minRod: 8, minLure: 7, sea: true, minOff: 750, pearls: 12, scales: 5 },

  // ---- the night shift: only about after dark, and every one of them glows. Shoals of lanternfish
  // and drifting jellies light the water up around the base; far out, the night legends surface.
  { id: 'lanternfish', name: 'Lanternfish', rarity: 'common', kind: 'fish', price: 7, size: [6, 15], weight: 36, minDepth: 0.8, fight: 0.5, color: '#3f5a86', glow: '#5fe6ff', night: true },
  { id: 'combjelly', name: 'Comb Jelly', rarity: 'common', kind: 'odd', price: 10, size: [6, 18], weight: 20, minDepth: 1, fight: 0.3, color: '#bfe9ff', glow: '#7ffcff', night: true },
  { id: 'hatchetfish', name: 'Hatchetfish', rarity: 'uncommon', kind: 'fish', price: 36, size: [6, 14], weight: 9, minDepth: 1.8, fight: 0.7, color: '#c9d6e6', glow: '#9fd0ff', night: true },
  { id: 'crystaljelly', name: 'Crystal Jelly', rarity: 'uncommon', kind: 'odd', price: 40, size: [10, 28], weight: 10, minDepth: 1.2, fight: 0.4, color: '#c8ffe8', glow: '#5dffb0', night: true },
  { id: 'fireflysquid', name: 'Firefly Squid', rarity: 'uncommon', kind: 'ceph', price: 54, size: [8, 16], weight: 8, minDepth: 1.5, fight: 0.9, color: '#5a7ad0', glow: '#3fa8ff', night: true },
  { id: 'lionsmane', name: "Lion's Mane Jelly", rarity: 'rare', kind: 'odd', price: 160, size: [60, 200], weight: 3, minDepth: 2.5, fight: 1.1, color: '#e8a05a', glow: '#ffb05a', minRod: 2, minOff: 14, night: true },
  { id: 'viperfish', name: 'Viperfish', rarity: 'rare', kind: 'fish', price: 180, size: [20, 35], weight: 2.6, minDepth: 3.5, fight: 1.5, color: '#2c3d52', glow: '#7ff7e8', minRod: 2, minOff: 16, night: true },
  { id: 'moonkoi', name: 'Moonlit Koi', rarity: 'epic', kind: 'fish', price: 520, size: [40, 70], weight: 1, minDepth: 0.8, fight: 1.5, color: '#dfe8ff', glow: '#cfe0ff', minLure: 3, night: true },
  { id: 'crownjelly', name: 'Abyssal Crown Jelly', rarity: 'epic', kind: 'odd', price: 760, size: [40, 120], weight: 0.8, minDepth: 4.5, fight: 1.7, color: '#a03a5a', glow: '#ff4f8a', minRod: 4, minLure: 3, minOff: 22, night: true },
  // night legends: sightings out at sea that light up the water for metres around them
  { id: 'auroraray', name: 'Aurora Ray', rarity: 'legendary', kind: 'myth', price: 3000, size: [260, 500], weight: 0.26, minDepth: 4, fight: 2.9, color: '#2f4f86', glow: '#6dffc4', minRod: 4, minLure: 4, sea: true, minOff: 150, night: true, pearls: 1 },
  { id: 'starwhale', name: 'Starlight Whale', rarity: 'mythic', kind: 'myth', price: 26000, size: [1200, 1800], weight: 0.03, minDepth: 5.5, fight: 5.0, color: '#1f3a6a', glow: '#9fe8ff', minRod: 6, minLure: 6, sea: true, minOff: 320, night: true, pearls: 5, scales: 1 },
  { id: 'phantommedusa', name: 'Phantom Medusa', rarity: 'mythic', kind: 'myth', price: 40000, size: [800, 1600], weight: 0.02, minDepth: 5.5, fight: 5.6, color: '#5a2f8a', glow: '#d79bff', minRod: 7, minLure: 7, sea: true, minOff: 500, night: true, pearls: 8, scales: 3 },
];

export const SPECIES: Species[] = SPECIES_BASE.map((s) => ({ ...s, price: Math.round(s.price * FISH_REWARD) }));
export const SPECIES_BY_ID: Record<string, Species> = Object.fromEntries(SPECIES.map((s) => [s.id, s]));

export const RARITY_COLOR: Record<Rarity, string> = {
  common: '#7d8b86',
  uncommon: '#3f9d6a',
  rare: '#3b7fc4',
  epic: '#9b59c9',
  legendary: '#e0922f',
  mythic: '#e0455f',
};

/** How much each point of luck multiplies the spawn weight, per rarity. */
export const RARITY_LUCK: Record<Rarity, number> = { common: 0, uncommon: 0.25, rare: 0.45, epic: 0.7, legendary: 1, mythic: 1.3 };

export const KIND_NAME: Record<FishKind, string> = { fish: 'Fish', shell: 'Shellfish', ceph: 'Cephalopods', shark: 'Sharks', ray: 'Rays', odd: 'Oddities', dragon: 'Dragons', myth: 'Ocean Legends' };
export const KIND_ORDER: FishKind[] = ['fish', 'shell', 'ceph', 'shark', 'ray', 'odd', 'dragon', 'myth'];

// Raw materials come from debris and boat trips; rope is crafted at a Workbench, metal is smelted,
// and pearls + dragon scales only drop off rare catches — no pile of coins will buy them.
export type Mat = 'wood' | 'fiber' | 'scrap' | 'rope' | 'metal' | 'pearl' | 'scale';
export type Cost = Partial<Record<Mat | 'coins', number>>;
export const MATS: Mat[] = ['wood', 'fiber', 'scrap', 'rope', 'metal', 'pearl', 'scale'];
export const MAT_NAME: Record<Mat | 'coins', string> = {
  wood: 'wood', fiber: 'fiber', scrap: 'scrap', rope: 'rope', metal: 'metal', pearl: 'pearls', scale: 'dragon scales', coins: 'coins',
};

export type StructType =
  | 'house' | 'bed' | 'collector' | 'net' | 'lantern' | 'workbench' | 'smelter' | 'sprinkler'
  | 'market' | 'bait' | 'smoke' | 'boathouse' | 'lighthouse' | 'garden' | 'tackle' | 'aquarium' | 'shrine' | 'nursery'
  | 'feeder' | 'harvester';

export interface StructDef {
  name: string;
  blurb: string;
  size: 1 | 2; // footprint in tiles (square)
  cost: Cost;
  maxLevel: number;
  requires?: StructType; // station or building needed before this can be built
  deckOnly?: boolean; // too heavy for a floating dock: platforms only
  effect: (level: number) => string;
}

// ---------- smelter / smokehouse timings (declared before STRUCTS, which quotes them)
export const SMELT_SECONDS = [15, 10, 7, 5];
export const SMELT_COST: Cost = { scrap: 2, wood: 1 };
export const smokeBatch = (level: number) => 2 + 2 * level;
export const smokeSeconds = (level: number) => Math.round(300 / (0.6 + 0.4 * level));
export const smokeMult = (level: number) => 1.5 + 0.12 * level;

/**
 * The Coral Nursery grows a reef under the base. Within NURSERY_RANGE of home, rare-and-up fish
 * are likelier (shadows and bites alike), and offshore species venture closer in. Both effects
 * hang off total nursery levels and are capped, like every other building stat.
 */
export const NURSERY_RANGE = 48;
export const nurseryRare = (levels: number) => Math.min(1.5, 0.3 * levels);
export const nurseryReach = (levels: number) => Math.min(12, 2.5 * levels);

/**
 * Aquarium care. Every species you have caught lives in its own tank in the Aquarium, and each tank
 * needs feeding: one portion of fish food keeps it fed for FEED_SECONDS. A hungry tank still shows
 * its fish (sluggish and pale), but only fed tanks count toward the Aquarium's luck. Fish food is
 * ground from garden crops, worth more the longer the crop takes to grow. A Fish Feeder grinds
 * crops and tops up tanks by itself; a Harvester picks ripe beds and replants them, so a farm with
 * sprinklers, a harvester and a feeder keeps the tanks fed with no tapping at all.
 */
export const FEED_SECONDS = 2 * 3600;
/** A tank this low on time counts as wanting food: hand-feeding and feeders top it up from here. */
export const FEED_TOPUP = 0.5;
/** Portions of fish food one crop grinds into (radish 2 ... sea melon 90). */
export const foodOf = (c: { grow: number }) => Math.max(1, Math.round(c.grow / 60));
/** How much food a Fish Feeder keeps ground and ready, and how often it grinds another crop. */
export const feederReserve = (level: number) => 20 * level;
export const feederSeconds = (level: number) => [10, 6, 3][level - 1] ?? 10;

export const STRUCTS: Record<StructType, StructDef> = {
  house: { name: 'Stilt House', blurb: 'Your home. Upgrades stack new floors on top.', size: 2, cost: { coins: 60, wood: 10, rope: 4 }, maxLevel: 6, deckOnly: true, effect: (l) => `Cooler +${3 * l} slots · rent +${(0.3 * l).toFixed(1)}/s` },
  bed: { name: 'Garden Bed', blurb: 'Soil box for growing vegetables.', size: 1, cost: { coins: 15, wood: 3 }, maxLevel: 1, effect: () => 'Plant seeds, water, harvest' },
  collector: { name: 'Rain Collector', blurb: 'Fresh water for your crops.', size: 1, cost: { wood: 2, scrap: 2, rope: 1 }, maxLevel: 5, effect: (l) => `Water tank +${8 * l} · refills faster` },
  net: { name: 'Debris Net', blurb: 'Catches drifting debris for you.', size: 1, cost: { wood: 2, fiber: 6 }, maxLevel: 5, effect: (l) => `Grabs debris within ${2 + l} m` },
  lantern: { name: 'Lantern Post', blurb: 'A warm light for the evenings.', size: 1, cost: { wood: 1, scrap: 1 }, maxLevel: 1, effect: () => 'Cozy' },
  workbench: { name: 'Workbench', blurb: 'Tier 1 · craft rope, basic rods and hooks.', size: 1, cost: { wood: 6, fiber: 4 }, maxLevel: 1, effect: () => 'Unlocks the Craft menu' },
  smelter: { name: 'Smelter', blurb: 'Tier 2 · melts scrap into metal (burns wood).', size: 1, cost: { wood: 4, scrap: 6, rope: 2 }, maxLevel: 4, requires: 'workbench', effect: (l) => `2 scrap + 1 wood → 1 metal · ${SMELT_SECONDS[l - 1] ?? 15}s each` },
  sprinkler: { name: 'Sprinkler', blurb: 'Tier 3 · waters nearby garden beds for you.', size: 1, cost: { metal: 2, scrap: 2, rope: 1 }, maxLevel: 3, requires: 'smelter', effect: (l) => `Auto-waters beds within ${l} tile${l > 1 ? 's' : ''}` },
  garden: { name: 'Flower Garden', blurb: 'Palms, planters and charm. Helps the farm.', size: 2, cost: { coins: 40, wood: 6, fiber: 4 }, maxLevel: 6, effect: (l) => `Crops sell +${8 * l}% · water tank +${2 * l}` },
  market: { name: 'Fish Market', blurb: 'Better buyers for everything you land.', size: 2, cost: { coins: 150, wood: 8, rope: 2 }, maxLevel: 8, requires: 'workbench', effect: (l) => `Sell price +${6 * l}% (cap +90%)` },
  bait: { name: 'Bait Shop', blurb: 'Live bait wells. Rarer fish come looking.', size: 2, cost: { coins: 200, wood: 8, scrap: 4 }, maxLevel: 8, requires: 'workbench', effect: (l) => `Luck +${(0.35 * l).toFixed(2)} (cap +4)` },
  tackle: { name: 'Tackle Shop', blurb: 'Buy rods, reels, lures and hooks. Better levels stock better gear.', size: 2, cost: { coins: 320, wood: 12, rope: 4, scrap: 4 }, maxLevel: 6, requires: 'workbench', effect: (l) => `Stocks gear up to tier ${l + 2}` },
  smoke: { name: 'Smokehouse', blurb: 'Cures your catch into smoked fish worth far more.', size: 2, cost: { coins: 300, wood: 12, metal: 3 }, maxLevel: 6, requires: 'smelter', effect: (l) => `Cure ${smokeBatch(l)} fish → ×${smokeMult(l).toFixed(2)} value · ${smokeSeconds(l)}s · +${(0.4 * l).toFixed(1)}/s` },
  boathouse: { name: 'Boathouse', blurb: 'Berths for boats. They bring back materials. Happiest on a dock.', size: 2, cost: { coins: 250, wood: 16, rope: 6, metal: 4 }, maxLevel: 6, requires: 'smelter', effect: (l) => `+${l} berth · boat haul +${6 * l}%` },
  lighthouse: { name: 'Radio Tower', blurb: 'Guides your boats to richer salvage grounds.', size: 2, cost: { coins: 500, wood: 10, scrap: 10, metal: 8 }, maxLevel: 8, requires: 'smelter', effect: (l) => `Boat haul +${12 * l}% (cap +120%)` },
  aquarium: { name: 'Aquarium', blurb: 'Show off the species in your journal. Fish come to look.', size: 2, cost: { coins: 2800, wood: 20, metal: 14, rope: 8 }, maxLevel: 5, requires: 'market', effect: (l) => `Luck +0.06 per species found, up to +${(0.3 * l).toFixed(1)}` },
  nursery: { name: 'Coral Nursery', blurb: 'Grows a reef under the base. Rare fish move in close to feed.', size: 2, cost: { coins: 900, wood: 18, rope: 8, metal: 4, fiber: 12 }, maxLevel: 5, requires: 'bait', effect: (l) => `Rare+ fish ×${(1 + nurseryRare(l)).toFixed(1)} near the base · offshore fish swim ${nurseryReach(l).toFixed(1)} m closer` },
  feeder: { name: 'Fish Feeder', blurb: 'Grinds crops into fish food and feeds your Aquarium tanks by itself.', size: 1, cost: { coins: 600, metal: 6, scrap: 4, rope: 2 }, maxLevel: 3, requires: 'aquarium', effect: (l) => `Keeps ${feederReserve(l)} food ground · grinds a crop every ${feederSeconds(l)}s · feeds hungry tanks` },
  harvester: { name: 'Harvester', blurb: 'Picks ripe crops nearby and replants them from your seeds.', size: 1, cost: { coins: 120, metal: 3, scrap: 4, wood: 4, rope: 2 }, maxLevel: 3, requires: 'sprinkler', effect: (l) => `Harvests and replants beds within ${l} tile${l > 1 ? 's' : ''}` },
  shrine: { name: 'Dragon Shrine', blurb: 'Old rites for older things. Dragons begin to surface.', size: 2, cost: { coins: 45000, wood: 40, metal: 40, rope: 20, pearl: 12 }, maxLevel: 3, requires: 'aquarium', effect: (l) => `Dragons appear · mythic luck +${(0.5 * l).toFixed(1)}` },
};

export const STRUCT_ORDER: StructType[] = [
  'bed', 'collector', 'net', 'lantern', 'workbench', 'smelter', 'sprinkler', 'harvester', 'feeder',
  'house', 'garden', 'market', 'bait', 'nursery', 'tackle', 'boathouse', 'smoke', 'lighthouse', 'aquarium', 'shrine',
];

// ---------- crafting (at the Workbench)
export const ROPE_RECIPE: Cost = { fiber: 3 };

// ---------- gear ladders
/** One rung of a gear ladder. `cost` is what it takes to reach this tier; `shop` is the Tackle
 *  Shop level that stocks it (absent = craftable at a Workbench instead). */
export interface Tier { name: string; info: string; cost?: Cost; shop?: number }
export interface RodTier extends Tier { range: number; line: number }
export interface ReelTier extends Tier { speed: number; recover: number }
export interface LureTier extends Tier { luck: number; bite: number }
export interface HookTier extends Tier { haul: number; reach: number; bonus: number }

export const RODS: RodTier[] = [
  { name: 'Bamboo Rod', info: 'A stick and a prayer', range: 11, line: 1 },
  { name: 'Fiberglass Rod', info: 'Longer cast, stronger line', range: 14, line: 1.26, cost: { coins: 80, wood: 6, rope: 3 } },
  { name: 'Carbon Rod', info: 'Handles rare fish', range: 17, line: 1.52, cost: { coins: 280, metal: 3, rope: 3 }, shop: 1 },
  { name: 'Deep-sea Rod', info: 'Built for offshore water', range: 20, line: 1.78, cost: { coins: 1100, metal: 8, rope: 5 }, shop: 2 },
  { name: 'Tournament Rod', info: 'Marlin-grade backbone', range: 23, line: 2.04, cost: { coins: 4200, metal: 18, rope: 8 }, shop: 3 },
  { name: 'Abyssal Rod', info: 'Whalebone core, braided steel', range: 26, line: 2.3, cost: { coins: 15000, metal: 32, rope: 12, pearl: 2 }, shop: 4 },
  { name: 'Leviathan Rod', info: 'Holds what should not be held', range: 29, line: 2.56, cost: { coins: 52000, metal: 55, pearl: 7, scale: 1 }, shop: 5 },
  { name: 'Dragonbone Rod', info: 'Forged from a dragon that lost', range: 32, line: 2.9, cost: { coins: 160000, metal: 80, pearl: 22, scale: 6 }, shop: 6 },
];

export const REELS: ReelTier[] = [
  { name: 'Hand Reel', info: 'Wind it in yourself', speed: 1, recover: 1 },
  { name: 'Spinning Reel', info: 'Faster line pickup', speed: 1.18, recover: 1.1, cost: { coins: 180, scrap: 6, rope: 2 }, shop: 1 },
  { name: 'Baitcast Reel', info: 'Smooth drag, cooler line', speed: 1.36, recover: 1.2, cost: { coins: 800, metal: 5, scrap: 8 }, shop: 2 },
  { name: 'Lever Drag Reel', info: 'Big-game drag washers', speed: 1.54, recover: 1.32, cost: { coins: 3400, metal: 14, rope: 6 }, shop: 3 },
  { name: 'Two-speed Reel', info: 'Shift down and haul', speed: 1.74, recover: 1.46, cost: { coins: 13000, metal: 28, rope: 10 }, shop: 4 },
  { name: 'Deepwater Winch', info: 'Geared for monsters', speed: 1.96, recover: 1.62, cost: { coins: 48000, metal: 48, pearl: 5 }, shop: 5 },
];

export const LURES: LureTier[] = [
  { name: 'Bread', info: 'Anything nibbles bread', luck: 0, bite: 1 },
  { name: 'Corn', info: 'Quicker bites', luck: 0.5, bite: 0.92, cost: { coins: 70 }, shop: 1 },
  { name: 'Worms', info: 'Uncommon fish take notice', luck: 1.1, bite: 0.85, cost: { coins: 260 }, shop: 1 },
  { name: 'Live Shrimp', info: 'Rare fish take notice', luck: 1.8, bite: 0.78, cost: { coins: 950, fiber: 10 }, shop: 2 },
  { name: 'Squid Strips', info: 'Epic fish take notice', luck: 2.6, bite: 0.72, cost: { coins: 3200, rope: 8 }, shop: 3 },
  { name: 'Glow Jig', info: 'Works down where it is dark', luck: 3.5, bite: 0.66, cost: { coins: 11000, metal: 14 }, shop: 4 },
  { name: 'Silver Spoon', info: 'Legendary fish take notice', luck: 4.6, bite: 0.6, cost: { coins: 38000, metal: 30, pearl: 3 }, shop: 5 },
  { name: 'Dragon Lure', info: 'Smells like the deep itself', luck: 6, bite: 0.55, cost: { coins: 120000, pearl: 14, scale: 2 }, shop: 6 },
];

export const HOOKS: HookTier[] = [
  { name: 'Plastic Hook', info: 'Hauls debris slowly', haul: 1, reach: 0, bonus: 0 },
  { name: 'Metal Hook', info: '2× hauling · longer reach', haul: 2, reach: 1.2, bonus: 0, cost: { metal: 3, rope: 2 } },
  { name: 'Grappling Hook', info: '3× hauling · +1 bonus loot', haul: 3, reach: 2.4, bonus: 1, cost: { metal: 8, rope: 4, scrap: 4 } },
  { name: 'Magnet Hook', info: '4× hauling · +2 bonus loot', haul: 4, reach: 3.6, bonus: 2, cost: { coins: 2400, metal: 18, rope: 6 }, shop: 3 },
  { name: 'Salvage Claw', info: '5× hauling · +3 bonus loot', haul: 5, reach: 5, bonus: 3, cost: { coins: 14000, metal: 36, pearl: 2 }, shop: 5 },
];

export type GearKind = 'rod' | 'reel' | 'lure' | 'hook';
export const GEAR: Record<GearKind, Tier[]> = { rod: RODS, reel: REELS, lure: LURES, hook: HOOKS };

export const scaleCost = (c: Cost, k: number): Cost =>
  Object.fromEntries(Object.entries(c).map(([m, v]) => [m, Math.round((v ?? 0) * k)])) as Cost;
export const upgradeCost = (t: StructType, level: number) => scaleCost(STRUCTS[t].cost, Math.pow(2.15, level));

// ---------- farming
export interface Crop { id: string; name: string; seed: number; grow: number; price: number; color: string; leaf: string; shape: 'root' | 'round' | 'long' | 'leafy' | 'big' }
const CROPS_BASE: Crop[] = [
  { id: 'radish', name: 'Radish', seed: 5, grow: 120, price: 14, color: '#e0506a', leaf: '#6fb34f', shape: 'root' },
  { id: 'carrot', name: 'Carrot', seed: 10, grow: 300, price: 30, color: '#f08a2c', leaf: '#6fb34f', shape: 'root' },
  { id: 'tomato', name: 'Tomato', seed: 20, grow: 600, price: 60, color: '#e2432f', leaf: '#4f9a3f', shape: 'round' },
  { id: 'cabbage', name: 'Cabbage', seed: 25, grow: 900, price: 75, color: '#a5d36b', leaf: '#86c35a', shape: 'leafy' },
  { id: 'eggplant', name: 'Eggplant', seed: 40, grow: 1500, price: 120, color: '#6b3a86', leaf: '#4f9a3f', shape: 'long' },
  { id: 'pumpkin', name: 'Pumpkin', seed: 80, grow: 3000, price: 260, color: '#f09a2a', leaf: '#5e9f4c', shape: 'big' },
  { id: 'melon', name: 'Sea Melon', seed: 180, grow: 5400, price: 620, color: '#8fd07a', leaf: '#5e9f4c', shape: 'big' },
];
export const CROPS: Crop[] = CROPS_BASE.map((c) => ({ ...c, price: Math.round(c.price * CROP_REWARD) }));
export const CROP_BY_ID: Record<string, Crop> = Object.fromEntries(CROPS.map((c) => [c.id, c]));
/** One watering keeps soil wet for a third of the grow time (min 60 s). */
export const wetSeconds = (c: Crop) => Math.max(60, c.grow / 3);

// ---------- drifting debris (Raft-style)
export interface DebrisDef { id: string; name: string; loot: Cost; weight: number; seedChance?: number; pearlChance?: number }
export const DEBRIS: DebrisDef[] = [
  { id: 'plank', name: 'Planks', loot: { wood: 2 }, weight: 36 },
  { id: 'logs', name: 'Driftwood', loot: { wood: 4 }, weight: 16 },
  { id: 'fronds', name: 'Palm fronds', loot: { fiber: 3 }, weight: 22 },
  { id: 'kelp', name: 'Kelp raft', loot: { fiber: 5 }, weight: 12 },
  { id: 'barrel', name: 'Barrel', loot: { scrap: 3 }, weight: 16 },
  { id: 'buoy', name: 'Lost buoy', loot: { scrap: 4, rope: 1 }, weight: 9 },
  { id: 'crate', name: 'Crate', loot: { wood: 1, scrap: 1, rope: 1 }, weight: 9, seedChance: 0.6 },
  { id: 'chest', name: 'Sunken chest', loot: { wood: 2, scrap: 3, rope: 2, metal: 1 }, weight: 2, seedChance: 0.8, pearlChance: 0.3 },
];

export interface Palette { name: string; wall: string; wall2: string; accent: string; trim: string }

export const PALETTES: Palette[] = [
  { name: 'Harbor', wall: '#9fb3b1', wall2: '#b9c6c0', accent: '#e6c35c', trim: '#eeeae0' },
  { name: 'Sunny', wall: '#ecc76e', wall2: '#f1d99a', accent: '#d9674f', trim: '#f6f0e2' },
  { name: 'Coral', wall: '#e8937c', wall2: '#efb49e', accent: '#3f8196', trim: '#f6eee2' },
  { name: 'Mint', wall: '#9fd4bf', wall2: '#c3e3d2', accent: '#f0a35e', trim: '#f3f1e7' },
  { name: 'Sky', wall: '#86aecb', wall2: '#a9c6d8', accent: '#f2d27a', trim: '#eef0ea' },
  { name: 'Timber', wall: '#b98b60', wall2: '#cfa77c', accent: '#5f9e6a', trim: '#efe3cc' },
];

export const BOAT_COLORS = ['#d9534f', '#3f7fbf', '#2f9e8f', '#e8b84a', '#f2f2ea', '#6b5b95'];

// ---------- boats: they bring back materials, never coins
export const MAX_BOATS = 6;
export const BOAT_MAX_LEVEL = 8;
export const BOAT_NAMES = ['Dinghy', 'Skiff', 'Cabin Boat', 'Longliner', 'Trawler', 'Purse Seiner', 'Deep Trawler', 'Factory Ship'];
export const boatCost = (owned: number): Cost => ({ coins: Math.round(400 * Math.pow(2.7, owned)), wood: 12 + 6 * owned, rope: 4 + 3 * owned });
export const boatUpgradeCost = (level: number): Cost => ({ coins: Math.round(300 * Math.pow(2.15, level - 1)), metal: (level - 1) * 3, wood: 6 + 3 * level });
/** Seconds per round trip, and how many units of material it comes home with. */
export const boatTripSeconds = (level: number) => Math.round(300 - 22 * level);
export const boatYield = (level: number) => 2 + level;
/**
 * Weighted material table per boat level — bigger boats reach the better salvage grounds.
 * Deliberately no pearls: those only come off rare catches and sunken chests, so a big fleet
 * can never grind its way to the top of a gear ladder.
 */
export function boatLootPool(level: number): [Mat, number][] {
  const pool: [Mat, number][] = [['wood', 4], ['fiber', 3], ['scrap', 3]];
  if (level >= 2) pool.push(['rope', 1.6]);
  if (level >= 4) pool.push(['metal', 1.2]);
  if (level >= 6) pool.push(['metal', 1.6]);
  return pool;
}

// ---------- the open ocean (Sail mode: your ship (data/ships.ts), the islands and the ocean legends)
/** How far from home the ocean goes before the storm wall turns you back. */
export const SEA_BOUND = 950;
/** Named bands of ocean by distance from home, shown while sailing. */
export const SEA_ZONES: { name: string; from: number }[] = [
  { name: 'Home Waters', from: 0 },
  { name: 'Open Sea', from: 150 },
  { name: 'Deep Blue', from: 320 },
  { name: 'Far Ocean', from: 550 },
  { name: 'The Abyss', from: 780 },
];
export const seaZone = (dist: number) => [...SEA_ZONES].reverse().find((z) => dist >= z.from)!.name;

/**
 * Things lying on island beaches. Materials go straight into your stores; treasures sit in your
 * Bag until you sell them (coins still only come from selling). `minOff` keeps the valuable ones
 * on the far islands, and wreck / ruins / palm islands lean toward their own kind of loot.
 */
export type IslandKind = 'palm' | 'rock' | 'wreck' | 'ruins';
export interface FindDef {
  id: string;
  name: string;
  info: string;
  weight: number;
  loot?: Partial<Record<Mat, number>>;
  /** Treasure: sells for this many coins (before the market bonus). */
  value?: number;
  minOff?: number;
  pearlChance?: number;
  favours?: IslandKind;
}
export const FINDS: FindDef[] = [
  { id: 'coconut', name: 'Coconuts', info: 'Husk for fiber, shell for kindling', weight: 30, loot: { fiber: 3, wood: 1 }, favours: 'palm' },
  { id: 'driftwood', name: 'Driftwood', info: 'Bleached and bone-dry', weight: 26, loot: { wood: 5 } },
  { id: 'ropecoil', name: 'Rope coil', info: 'Washed up, still sound', weight: 14, loot: { rope: 3 }, favours: 'wreck' },
  { id: 'wreckage', name: 'Ship wreckage', info: 'Brass fittings and old nails', weight: 12, loot: { scrap: 5, metal: 1 }, favours: 'wreck' },
  { id: 'shell', name: 'Spiral shell', info: 'Collectors pay well for these', weight: 22, value: 70 },
  { id: 'seaglass', name: 'Sea glass', info: 'Frosted by a hundred years of surf', weight: 16, value: 110 },
  { id: 'coral', name: 'Red coral', info: 'A branch of deep-water coral', weight: 10, value: 220, minOff: 250, favours: 'rock' },
  { id: 'bottle', name: 'Message in a bottle', info: 'Someone saw something out here…', weight: 5, value: 180 },
  { id: 'amber', name: 'Amber', info: 'Something tiny is trapped inside', weight: 6, value: 480, minOff: 320, favours: 'ruins' },
  { id: 'chest', name: 'Buried treasure', info: 'X marked the spot', weight: 3, value: 900, loot: { metal: 2 }, pearlChance: 0.35, minOff: 220, favours: 'wreck' },
  { id: 'idol', name: 'Golden idol', info: 'Older than anyone can say', weight: 1.6, value: 2400, minOff: 500, favours: 'ruins' },
  { id: 'clam', name: 'Giant clam', info: 'A pearl the size of a marble', weight: 1.2, loot: { pearl: 1 }, minOff: 420 },
];
export const FIND_BY_ID: Record<string, FindDef> = Object.fromEntries(FINDS.map((f) => [f.id, f]));
/** Island trees you can fell for wood. Palms also give a little fiber from the fronds. */
export type TreeKind = 'palm' | 'broadleaf';
export const TREE_LOOT: Record<TreeKind, { name: string; loot: Partial<Record<Mat, number>>; chops: number }> = {
  palm: { name: 'Palm', loot: { wood: 3, fiber: 2 }, chops: 3 },
  broadleaf: { name: 'Tree', loot: { wood: 6 }, chops: 4 },
};
/** Felled trees grow back this long after the first one on an island comes down. */
export const TREE_REGROW_MS = 30 * 60 * 1000;
/** Island loot comes back this long after you clear a spot. */
export const FIND_RESPAWN_MS = 25 * 60 * 1000;
