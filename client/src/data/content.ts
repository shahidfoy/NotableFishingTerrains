// Static game content. In Phase 2 this same table is mirrored server-side (the server is the
// source of truth for prices/costs); keep ids stable because saves and the DB reference them.

export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

export interface Species {
  id: string;
  name: string;
  rarity: Rarity;
  price: number; // coins at average size
  size: [number, number]; // cm
  weight: number; // base spawn weight
  minDepth: number; // meters of water needed at the bobber
  fight: number; // how hard it pulls
  color: string;
}

export const SPECIES: Species[] = [
  { id: 'sardine', name: 'Sardine', rarity: 'common', price: 4, size: [12, 22], weight: 40, minDepth: 0.5, fight: 0.6, color: '#8fa7b3' },
  { id: 'mackerel', name: 'Mackerel', rarity: 'common', price: 9, size: [25, 40], weight: 28, minDepth: 1, fight: 0.8, color: '#4d7f8f' },
  { id: 'bream', name: 'Sea Bream', rarity: 'common', price: 16, size: [25, 45], weight: 20, minDepth: 1.5, fight: 1.0, color: '#c7b8a3' },
  { id: 'puffer', name: 'Pufferfish', rarity: 'uncommon', price: 30, size: [15, 30], weight: 10, minDepth: 1.5, fight: 0.7, color: '#d9c56b' },
  { id: 'snapper', name: 'Red Snapper', rarity: 'uncommon', price: 38, size: [35, 70], weight: 9, minDepth: 2.5, fight: 1.2, color: '#d9644f' },
  { id: 'octopus', name: 'Octopus', rarity: 'rare', price: 70, size: [40, 90], weight: 5, minDepth: 2.5, fight: 1.3, color: '#b0617a' },
  { id: 'grouper', name: 'Grouper', rarity: 'rare', price: 110, size: [60, 120], weight: 4, minDepth: 3.5, fight: 1.6, color: '#7a6a4f' },
  { id: 'ray', name: 'Stingray', rarity: 'rare', price: 140, size: [60, 130], weight: 3, minDepth: 3, fight: 1.5, color: '#6c7a80' },
  { id: 'koi', name: 'Golden Koi', rarity: 'epic', price: 320, size: [40, 70], weight: 1.2, minDepth: 0.8, fight: 1.4, color: '#f2b43c' },
  { id: 'marlin', name: 'Blue Marlin', rarity: 'legendary', price: 900, size: [180, 300], weight: 0.35, minDepth: 4.2, fight: 2.2, color: '#2f5f9e' },
];

export const SPECIES_BY_ID: Record<string, Species> = Object.fromEntries(SPECIES.map((s) => [s.id, s]));

export const RARITY_COLOR: Record<Rarity, string> = {
  common: '#7d8b86',
  uncommon: '#3f9d6a',
  rare: '#3b7fc4',
  epic: '#9b59c9',
  legendary: '#e0922f',
};

/** How much each point of luck multiplies the spawn weight, per rarity. */
export const RARITY_LUCK: Record<Rarity, number> = { common: 0, uncommon: 0.25, rare: 0.45, epic: 0.7, legendary: 1 };

// Raw materials come from debris (wood, fiber, scrap); rope is crafted at a Workbench and
// metal is smelted in a Smelter. Each tier unlocks the next set of structures and tools.
export type Mat = 'wood' | 'fiber' | 'scrap' | 'rope' | 'metal';
export type Cost = Partial<Record<Mat | 'coins', number>>;
export const MATS: Mat[] = ['wood', 'fiber', 'scrap', 'rope', 'metal'];
export const MAT_NAME: Record<Mat | 'coins', string> = { wood: 'wood', fiber: 'fiber', scrap: 'scrap', rope: 'rope', metal: 'metal', coins: 'coins' };

export type StructType =
  | 'house' | 'bed' | 'collector' | 'net' | 'lantern' | 'workbench' | 'smelter' | 'sprinkler'
  | 'market' | 'bait' | 'smoke' | 'boathouse' | 'lighthouse' | 'garden';

export interface StructDef {
  name: string;
  blurb: string;
  size: 1 | 2; // footprint in tiles (square)
  cost: Cost;
  maxLevel: number;
  requires?: StructType; // crafting station needed before this can be built
  effect: (level: number) => string;
}

export const STRUCTS: Record<StructType, StructDef> = {
  house: { name: 'Stilt House', blurb: 'Your home. Upgrades stack new floors on top.', size: 2, cost: { coins: 60, wood: 10, rope: 4 }, maxLevel: 5, effect: (l) => `Cooler +${4 * l} · rent +${(0.25 * l).toFixed(2)}/s` },
  bed: { name: 'Garden Bed', blurb: 'Soil box for growing vegetables.', size: 1, cost: { coins: 15, wood: 3 }, maxLevel: 1, effect: () => 'Plant seeds, water, harvest' },
  collector: { name: 'Rain Collector', blurb: 'Fresh water for your crops.', size: 1, cost: { wood: 2, scrap: 2, rope: 1 }, maxLevel: 3, effect: (l) => `Water tank +${8 * l} · refills faster` },
  net: { name: 'Debris Net', blurb: 'Catches drifting debris for you.', size: 1, cost: { wood: 2, fiber: 6 }, maxLevel: 3, effect: (l) => `Grabs debris within ${2 + l} m` },
  lantern: { name: 'Lantern Post', blurb: 'A warm light for the evenings.', size: 1, cost: { wood: 1, scrap: 1 }, maxLevel: 1, effect: () => 'Cozy' },
  workbench: { name: 'Workbench', blurb: 'Tier 1 · craft rope, tools and rod upgrades.', size: 1, cost: { wood: 6, fiber: 4 }, maxLevel: 1, effect: () => 'Unlocks the Craft menu' },
  smelter: { name: 'Smelter', blurb: 'Tier 2 · melts scrap into metal (burns wood).', size: 1, cost: { wood: 4, scrap: 6, rope: 2 }, maxLevel: 2, requires: 'workbench', effect: (l) => `2 scrap + 1 wood → 1 metal · ${l === 1 ? 15 : 8}s each` },
  sprinkler: { name: 'Sprinkler', blurb: 'Tier 3 · waters nearby garden beds for you.', size: 1, cost: { metal: 2, scrap: 2, rope: 1 }, maxLevel: 2, requires: 'smelter', effect: (l) => `Auto-waters beds within ${l} tile${l > 1 ? 's' : ''}` },
  garden: { name: 'Flower Garden', blurb: 'Palms, planters and charm.', size: 2, cost: { coins: 40, wood: 6, fiber: 4 }, maxLevel: 5, effect: (l) => `All income +${3 * l}%` },
  market: { name: 'Fish Market', blurb: 'Better buyers for fish and crops.', size: 2, cost: { coins: 150, wood: 8, rope: 2 }, maxLevel: 5, requires: 'workbench', effect: (l) => `Sell price +${8 * l}%` },
  bait: { name: 'Bait Shop', blurb: 'Fancy bait attracts rarer fish.', size: 2, cost: { coins: 200, wood: 8, scrap: 4 }, maxLevel: 5, requires: 'workbench', effect: (l) => `Luck +${(0.5 * l).toFixed(1)}` },
  smoke: { name: 'Smokehouse', blurb: 'Smoked fish sells while you sleep.', size: 2, cost: { coins: 300, wood: 12, metal: 3 }, maxLevel: 5, requires: 'smelter', effect: (l) => `+${(0.8 * l).toFixed(1)} coins/s` },
  boathouse: { name: 'Boathouse', blurb: 'Room for fishing boats.', size: 2, cost: { coins: 250, wood: 16, rope: 6, metal: 4 }, maxLevel: 5, requires: 'smelter', effect: (l) => `+${l} boat slot · boats +${5 * l}%` },
  lighthouse: { name: 'Radio Tower', blurb: 'Guides your boats home.', size: 2, cost: { coins: 500, wood: 10, scrap: 10, metal: 8 }, maxLevel: 5, requires: 'smelter', effect: (l) => `Boat income +${15 * l}%` },
};

export const STRUCT_ORDER: StructType[] = ['bed', 'collector', 'net', 'lantern', 'workbench', 'smelter', 'sprinkler', 'house', 'garden', 'market', 'bait', 'boathouse', 'smoke', 'lighthouse'];

// ---------- crafting (at the Workbench)
export const ROPE_RECIPE: Cost = { fiber: 3 };
export const SMELT_SECONDS = [15, 8];
export const SMELT_COST: Cost = { scrap: 2, wood: 1 };
export const HOOK_NAMES = ['Plastic Hook', 'Metal Hook', 'Grappling Hook'];
export const HOOK_COST: Cost[] = [{ metal: 3, rope: 2 }, { metal: 8, rope: 4, scrap: 4 }];
export const HOOK_INFO = ['Hauls debris slowly', '2× faster hauling · longer reach', '3× hauling · +1 bonus loot per haul'];
export const HOOK_SPEED = [1, 2, 3];
/** Rod upgrades are crafted: price of rod level (index + 2). */
export const ROD_CRAFT: Cost[] = [
  { coins: 60, wood: 4, rope: 2 },
  { coins: 180, metal: 3, rope: 2 },
  { coins: 450, metal: 6, rope: 3 },
  { coins: 1100, metal: 12, rope: 4 },
];

export const scaleCost = (c: Cost, k: number): Cost =>
  Object.fromEntries(Object.entries(c).map(([m, v]) => [m, Math.round((v ?? 0) * k)])) as Cost;
export const upgradeCost = (t: StructType, level: number) => scaleCost(STRUCTS[t].cost, Math.pow(1.9, level));

// ---------- farming
export interface Crop { id: string; name: string; seed: number; grow: number; price: number; color: string; leaf: string; shape: 'root' | 'round' | 'long' | 'leafy' | 'big' }
export const CROPS: Crop[] = [
  { id: 'radish', name: 'Radish', seed: 5, grow: 120, price: 14, color: '#e0506a', leaf: '#6fb34f', shape: 'root' },
  { id: 'carrot', name: 'Carrot', seed: 10, grow: 300, price: 30, color: '#f08a2c', leaf: '#6fb34f', shape: 'root' },
  { id: 'tomato', name: 'Tomato', seed: 20, grow: 600, price: 60, color: '#e2432f', leaf: '#4f9a3f', shape: 'round' },
  { id: 'cabbage', name: 'Cabbage', seed: 25, grow: 900, price: 75, color: '#a5d36b', leaf: '#86c35a', shape: 'leafy' },
  { id: 'eggplant', name: 'Eggplant', seed: 40, grow: 1500, price: 120, color: '#6b3a86', leaf: '#4f9a3f', shape: 'long' },
  { id: 'pumpkin', name: 'Pumpkin', seed: 80, grow: 3000, price: 260, color: '#f09a2a', leaf: '#5e9f4c', shape: 'big' },
];
export const CROP_BY_ID: Record<string, Crop> = Object.fromEntries(CROPS.map((c) => [c.id, c]));
/** One watering keeps soil wet for a third of the grow time (min 60 s). */
export const wetSeconds = (c: Crop) => Math.max(60, c.grow / 3);

// ---------- drifting debris (Raft-style)
export interface DebrisDef { id: string; name: string; loot: Cost; weight: number; seedChance?: number }
export const DEBRIS: DebrisDef[] = [
  { id: 'plank', name: 'Planks', loot: { wood: 2 }, weight: 40 },
  { id: 'logs', name: 'Driftwood', loot: { wood: 4 }, weight: 16 },
  { id: 'fronds', name: 'Palm fronds', loot: { fiber: 3 }, weight: 24 },
  { id: 'barrel', name: 'Barrel', loot: { scrap: 3 }, weight: 16 },
  { id: 'crate', name: 'Crate', loot: { wood: 1, scrap: 1, rope: 1 }, weight: 9, seedChance: 0.6 },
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

// Costs are indexed by current level (level 1 -> index 0 is the price of level 2).
export const BAIT_COST = [40, 130, 380, 950];
export const ROD_RANGE = [11, 14, 17, 20, 23];
export const BAIT_NAMES = ['Bread', 'Corn', 'Worms', 'Shrimp', 'Squid'];
export const ROD_NAMES = ['Bamboo Rod', 'Fiberglass Rod', 'Carbon Rod', 'Pro Rod', 'Master Rod'];

export const boatCost = (owned: number) => Math.round(250 * Math.pow(2.4, owned));
export const boatUpgradeCost = (level: number) => Math.round(180 * Math.pow(2, level));
export const boatIncome = (level: number) => 0.4 * Math.pow(1.8, level - 1);
export const BOAT_NAMES = ['Dinghy', 'Skiff', 'Cabin Boat', 'Longliner', 'Trawler'];
export const MAX_BOATS = 4;
