// Your own ship: the boat you sail and walk around yourself, separate from the salvage fleet.
// It grows through five hulls (a 6.5 m sloop up to a 15 m galleon), takes engine, sonar and hold
// upgrades, and can be dressed up: hull paint, trim, sail design, flag and figurehead. Some of the
// finery is bought; the best of it is only unlocked by landing the ocean legends and dragons.
// Ids are saved, so keep them stable.

import type { Cost } from './content';

export interface HullDef {
  name: string;
  info: string;
  length: number;
  width: number;
  /** Hull depth, keel to deck. */
  depth: number;
  /** Top speed under sail, m/s (engines add to it). */
  speed: number;
  cost?: Cost;
  /** Total boathouse levels needed to build it (a slipway big enough). */
  boathouse: number;
}

export const HULLS: HullDef[] = [
  { name: 'Sloop', info: 'A single-masted day sailer with room to cast', length: 6.5, width: 2.5, depth: 1.0, speed: 9, boathouse: 1 },
  { name: 'Fishing Cutter', info: 'A wheelhouse, a foremast, and a working deck', length: 8.6, width: 3.0, depth: 1.15, speed: 10.5, boathouse: 2, cost: { coins: 6000, wood: 80, rope: 30, metal: 20 } },
  { name: 'Schooner', info: 'Two tall masts and a long, open deck', length: 10.6, width: 3.4, depth: 1.3, speed: 12, boathouse: 3, cost: { coins: 30000, wood: 160, rope: 60, metal: 50 } },
  { name: 'Expedition Trawler', info: 'Two-storey bridge, crow’s nest and a deck crane', length: 12.6, width: 3.9, depth: 1.45, speed: 13.5, boathouse: 4, cost: { coins: 120000, wood: 260, rope: 90, metal: 120, pearl: 6 } },
  { name: 'Leviathan Galleon', info: 'Three masts and a sterncastle. Built to chase legends', length: 15, width: 4.5, depth: 1.6, speed: 15, boathouse: 6, cost: { coins: 450000, wood: 400, rope: 150, metal: 220, pearl: 20, scale: 4 } },
];

export type ShipPart = 'hull' | 'engine' | 'sonar' | 'hold';
export interface ModuleDef { name: string; info: string; cost?: Cost }

/** Index = level. Level 0 is what every ship starts with. */
export const ENGINES: ModuleDef[] = [
  { name: 'Sails only', info: 'Wind and patience' },
  { name: 'Outboard Motor', info: '+12% speed', cost: { coins: 2500, metal: 12, scrap: 20 } },
  { name: 'Diesel Engine', info: '+24% speed · a smoking funnel', cost: { coins: 12000, metal: 40, scrap: 40 } },
  { name: 'Twin Screws', info: '+36% speed', cost: { coins: 50000, metal: 90, rope: 20 } },
  { name: 'Storm Turbine', info: '+48% speed · twin funnels', cost: { coins: 180000, metal: 160, pearl: 8 } },
];
export const SONARS: ModuleDef[] = [
  { name: 'Spyglass', info: 'The map shows 220 m around you' },
  { name: 'Fish Finder', info: 'Map 300 m · legends surface 30% more often', cost: { coins: 4000, metal: 15, scrap: 15 } },
  { name: 'Deep Sonar', info: 'Map 380 m · legends 65% more often · wider hotspots', cost: { coins: 25000, metal: 50 } },
  { name: 'Leviathan Sonar', info: 'Map 460 m · legends twice as often · widest hotspots', cost: { coins: 120000, metal: 100, pearl: 6 } },
];
export const HOLDS: ModuleDef[] = [
  { name: 'Deck box', info: 'No extra room' },
  { name: 'Ice Hold', info: '+4 cooler slots', cost: { coins: 3000, wood: 40, metal: 8 } },
  { name: 'Cold Store', info: '+8 cooler slots', cost: { coins: 15000, wood: 80, metal: 30 } },
  { name: 'Refrigerated Hold', info: '+12 cooler slots', cost: { coins: 60000, metal: 70, rope: 30 } },
  { name: 'Leviathan Hold', info: '+16 cooler slots', cost: { coins: 200000, metal: 120, pearl: 5 } },
];
export const MODULES: Record<Exclude<ShipPart, 'hull'>, ModuleDef[]> = { engine: ENGINES, sonar: SONARS, hold: HOLDS };

export const shipSpeed = (hull: number, engine: number) => HULLS[hull - 1].speed * (1 + 0.12 * engine);
export const sonarRange = (sonar: number) => 220 + 80 * sonar;
/** How much more often ocean legends surface. */
export const sonarSightings = (sonar: number) => 1 + [0, 0.3, 0.65, 1][sonar];
export const holdSlots = (hold: number) => 4 * hold;

// ---------- looks
export type StyleSlot = 'paint' | 'trim' | 'sail' | 'flag' | 'figure';
export interface ShipStyle {
  id: string;
  slot: StyleSlot;
  name: string;
  /** Main colour (paint, trim) or swatch colour for the list. */
  color: string;
  cost?: Cost;
  /** Unlocked free the first time you land any of these species. */
  unlock?: string[];
  hint?: string;
}

const DRAGONS = ['reefdragon', 'stormdragon', 'abyssdragon', 'tidedragon'];
export const SHIP_STYLES: ShipStyle[] = [
  // hull paint
  { id: 'paint:harbor', slot: 'paint', name: 'Harbor Blue', color: '#3f7fbf' },
  { id: 'paint:coral', slot: 'paint', name: 'Coral Red', color: '#d9534f' },
  { id: 'paint:seafoam', slot: 'paint', name: 'Seafoam', color: '#2f9e8f' },
  { id: 'paint:sunflower', slot: 'paint', name: 'Sunflower', color: '#e8b84a' },
  { id: 'paint:ivory', slot: 'paint', name: 'Ivory', color: '#f2efe6', cost: { coins: 600 } },
  { id: 'paint:midnight', slot: 'paint', name: 'Midnight', color: '#2a3550', cost: { coins: 1500 } },
  { id: 'paint:mahogany', slot: 'paint', name: 'Mahogany', color: '#7a3f2a', cost: { coins: 3000 } },
  { id: 'paint:royal', slot: 'paint', name: 'Royal Purple', color: '#6b4fa0', cost: { coins: 5000 } },
  { id: 'paint:gold', slot: 'paint', name: 'Gilded', color: '#d9a92a', cost: { coins: 60000, pearl: 4 } },
  // trim (rails, gunwale, cabin roofs)
  { id: 'trim:white', slot: 'trim', name: 'White', color: '#f2efe6' },
  { id: 'trim:red', slot: 'trim', name: 'Red', color: '#c0442f' },
  { id: 'trim:black', slot: 'trim', name: 'Tar Black', color: '#2b3033' },
  { id: 'trim:teal', slot: 'trim', name: 'Teal', color: '#3fb6c9', cost: { coins: 1000 } },
  { id: 'trim:gold', slot: 'trim', name: 'Gold Leaf', color: '#e8c04a', cost: { coins: 8000 } },
  // sails
  { id: 'sail:canvas', slot: 'sail', name: 'Canvas', color: '#f1e9d4' },
  { id: 'sail:stripes', slot: 'sail', name: 'Candy Stripes', color: '#e4574b', cost: { coins: 1500 } },
  { id: 'sail:sun', slot: 'sail', name: 'Rising Sun', color: '#f2994a', cost: { coins: 4000 } },
  { id: 'sail:fish', slot: 'sail', name: 'Lucky Fish', color: '#2f9e8f', cost: { coins: 4000 } },
  { id: 'sail:wave', slot: 'sail', name: 'Great Wave', color: '#2f5f9e', cost: { coins: 9000 } },
  { id: 'sail:skull', slot: 'sail', name: 'Jolly Roger', color: '#2a2a33', cost: { coins: 20000 } },
  { id: 'sail:whale', slot: 'sail', name: 'White Whale', color: '#1f3550', unlock: ['whitewhale'], hint: 'Catch the White Whale' },
  { id: 'sail:kraken', slot: 'sail', name: 'Kraken', color: '#5a1f35', unlock: ['seakraken'], hint: 'Catch the Kraken' },
  { id: 'sail:dragon', slot: 'sail', name: 'Dragon', color: '#a8302a', unlock: DRAGONS, hint: 'Catch a sea dragon' },
  { id: 'sail:serpent', slot: 'sail', name: 'World Serpent', color: '#1d4a3d', unlock: ['worldserpent'], hint: 'Catch the World Serpent' },
  // flags
  { id: 'flag:pennant', slot: 'flag', name: 'Red Pennant', color: '#e4574b' },
  { id: 'flag:anchor', slot: 'flag', name: 'Anchor', color: '#2a3550', cost: { coins: 800 } },
  { id: 'flag:fish', slot: 'flag', name: 'Fishmonger', color: '#3fb6c9', cost: { coins: 800 } },
  { id: 'flag:rainbow', slot: 'flag', name: 'Rainbow', color: '#f2c14e', cost: { coins: 3000 } },
  { id: 'flag:jolly', slot: 'flag', name: 'Jolly Roger', color: '#2a2a33', cost: { coins: 6000 } },
  { id: 'flag:crown', slot: 'flag', name: 'Royal Crown', color: '#6b4fa0', cost: { coins: 40000, pearl: 2 } },
  { id: 'flag:pearl', slot: 'flag', name: 'Pearl Diver', color: '#9fd8e8', unlock: ['sirenray', 'ghostmarlin'], hint: 'Catch a Siren Ray or Ghost Marlin' },
  // figureheads
  { id: 'figure:none', slot: 'figure', name: 'Plain bow', color: '#c89f70' },
  { id: 'figure:gull', slot: 'figure', name: 'Seagull', color: '#f4f2ec', cost: { coins: 2500 } },
  { id: 'figure:swan', slot: 'figure', name: 'Swan', color: '#f6f3ea', cost: { coins: 7000 } },
  { id: 'figure:mermaid', slot: 'figure', name: 'Mermaid', color: '#3fb6a9', cost: { coins: 15000 } },
  { id: 'figure:narwhal', slot: 'figure', name: 'Narwhal', color: '#8a9aa6', unlock: ['narwhal'], hint: 'Catch a Narwhal' },
  { id: 'figure:turtle', slot: 'figure', name: 'Island Turtle', color: '#5f8a5a', unlock: ['islandturtle'], hint: 'Catch the Island Turtle' },
  { id: 'figure:kraken', slot: 'figure', name: 'Kraken', color: '#9a2f45', unlock: ['seakraken'], hint: 'Catch the Kraken' },
  { id: 'figure:dragon', slot: 'figure', name: 'Dragon', color: '#c0442f', unlock: DRAGONS, hint: 'Catch a sea dragon' },
  { id: 'figure:serpent', slot: 'figure', name: 'World Serpent', color: '#2f6b5a', unlock: ['worldserpent'], hint: 'Catch the World Serpent' },
];
export const STYLE_BY_ID: Record<string, ShipStyle> = Object.fromEntries(SHIP_STYLES.map((s) => [s.id, s]));
export const STYLE_SLOTS: { slot: StyleSlot; name: string }[] = [
  { slot: 'paint', name: 'Hull paint' },
  { slot: 'trim', name: 'Trim' },
  { slot: 'sail', name: 'Sails' },
  { slot: 'flag', name: 'Flag' },
  { slot: 'figure', name: 'Figurehead' },
];
/** Free to use from the start: no price and nothing to catch. */
export const isFreeStyle = (s: ShipStyle) => !s.cost && !s.unlock;
