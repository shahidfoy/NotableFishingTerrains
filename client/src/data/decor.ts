// Aquarium tank decorations: the sand on the bottom, one centrepiece, and the light over the water.
// Each is bought once and can then be used in any number of tanks. Most are sold for coins; the two
// premium sets are sold in the GRAM shop (data/gram.ts), like the GRAM hats, and never for coins.
// Ids are saved, so keep them stable. The models are built in city/AquariumHall.ts.

import type { Cost, Rarity } from './content';

export type DecorSlot = 'sand' | 'prop' | 'light';

export interface DecorDef {
  id: string;
  slot: DecorSlot;
  name: string;
  info: string;
  /** Swatch in the list; for sand the sand colour, for light the light colour. */
  color: string;
  /** Bought with coins (absent: free, or sold in the GRAM shop). */
  cost?: Cost;
  /** Sold in the GRAM shop under this externalProductId (data/gram.ts), never for coins. */
  gram?: string;
  /** Light only: the tint of the water, and how strongly the water glows. */
  water?: string;
  glow?: number;
}

export const DECOR: DecorDef[] = [
  // ---- sand
  { id: 'sand', slot: 'sand', name: 'Golden Sand', info: 'Soft sand, the way every tank starts', color: '#d9c79a' },
  { id: 'pebbles', slot: 'sand', name: 'River Pebbles', info: 'Smooth grey stones', color: '#9a9a92', cost: { coins: 800 } },
  { id: 'volcanic', slot: 'sand', name: 'Volcanic Black', info: 'Glittering black grit from a sea vent', color: '#3a3433', cost: { coins: 2500 } },
  { id: 'coralsand', slot: 'sand', name: 'Coral Pink', info: 'Crushed pink coral from the reef', color: '#eaa79c', cost: { coins: 6000 } },
  { id: 'abysssand', slot: 'sand', name: 'Abyss Sand', info: 'Deep-sea sand that glows faintly', color: '#2b2646', gram: 'tank_abyss_set' },
  { id: 'pearlsand', slot: 'sand', name: 'Pearl Sand', info: 'White sand with a pearly shine', color: '#f3eee4', gram: 'tank_royal_set' },
  // ---- centrepiece
  { id: 'castle', slot: 'prop', name: 'Little Castle', info: 'A classic, towers and all', color: '#c9b48a', cost: { coins: 3000 } },
  { id: 'coral', slot: 'prop', name: 'Coral Garden', info: 'Branching coral in reef colours', color: '#f0705a', cost: { coins: 6000 } },
  { id: 'chest', slot: 'prop', name: 'Treasure Chest', info: 'Lid ajar, gold spilling out', color: '#b07a3a', cost: { coins: 12000 } },
  { id: 'wreck', slot: 'prop', name: 'Sunken Ship', info: 'A little wreck, mast and all', color: '#7a5a3e', cost: { coins: 25000 } },
  { id: 'vent', slot: 'prop', name: 'Abyss Vent', info: 'A glowing chimney from the deep', color: '#5be0c8', gram: 'tank_abyss_set' },
  { id: 'palace', slot: 'prop', name: 'Pearl Palace', info: 'Domes of mother-of-pearl, a pearl on top', color: '#f2e6ff', gram: 'tank_royal_set' },
  // ---- light
  { id: 'day', slot: 'light', name: 'Daylight', info: 'Clear, bright water', color: '#fff2c8', water: '#5fc0cf', glow: 0.5 },
  { id: 'sunset', slot: 'light', name: 'Sunset', info: 'Warm orange evening light', color: '#ffb36b', water: '#e7a06a', glow: 0.55, cost: { coins: 1500 } },
  { id: 'moon', slot: 'light', name: 'Moonlight', info: 'Cool, quiet blue', color: '#9fc4ff', water: '#4a6fb0', glow: 0.6, cost: { coins: 4000 } },
  { id: 'neon', slot: 'light', name: 'Neon', info: 'Pink and purple, like a night market', color: '#ff6fd8', water: '#a85fd0', glow: 0.75, cost: { coins: 10000 } },
  { id: 'abyssglow', slot: 'light', name: 'Abyss Glow', info: 'Dark water lit by sea-green glow', color: '#6fffd8', water: '#0f4a52', glow: 1.0, gram: 'tank_abyss_set' },
  { id: 'golden', slot: 'light', name: 'Golden Hour', info: 'Rich gold light through the water', color: '#ffd86b', water: '#e0c070', glow: 0.7, gram: 'tank_royal_set' },
];

export const DECOR_BY_ID: Record<string, DecorDef> = Object.fromEntries(DECOR.map((d) => [d.id, d]));
/** What a tank has before it is decorated (free, owned by everyone). */
export const DECOR_DEFAULT: Record<DecorSlot, string | null> = { sand: 'sand', prop: null, light: 'day' };
export const DECOR_SLOT_NAME: Record<DecorSlot, string> = { sand: 'Sand', prop: 'Centrepiece', light: 'Light' };

/** A tank's chosen look: one decoration per slot (missing = the default). */
export type TankLook = Partial<Record<DecorSlot, string>>;

/** Tank size by rarity: rarer fish and creatures need more room. */
export type TankSize = 'small' | 'wide' | 'showcase' | 'grand';
export const TANK_SIZE: Record<Rarity, TankSize> = {
  common: 'small', uncommon: 'small', rare: 'wide', epic: 'wide', legendary: 'showcase', mythic: 'showcase',
};
export const TANK_SIZE_NAME: Record<TankSize, string> = { small: 'Small tank', wide: 'Wide tank', showcase: 'Showcase tank', grand: 'Grand tank' };

/**
 * Shared tanks: several creatures in one tank. Each takes room by rarity (the bigger and rarer,
 * the more), and the shared tank is the smallest size that holds them all, up to a grand tank.
 */
export const SPACE: Record<Rarity, number> = { common: 1, uncommon: 1, rare: 2, epic: 2, legendary: 4, mythic: 4 };
const SHARED: [TankSize, number][] = [['wide', 4], ['showcase', 8], ['grand', 12]];
export const SHARED_MAX = SHARED[SHARED.length - 1][1];
/** The size a shared tank needs for this much room (null: too much for even a grand tank). */
export function sharedSize(space: number): TankSize | null {
  return SHARED.find(([, cap]) => space <= cap)?.[0] ?? null;
}
