// The sea base is a grid of platform tiles. Territory is capped so bases stay phone-sized
// (and easy to share later), but big enough that every base ends up looking different.

import type { Cost } from './content';

export const TILE = 2.4; // meters per platform tile
export const DECK_Y = 4.2; // deck height above the water (tall stilts, like the reference pier)
export const BOUND = 5; // tiles may exist for i, j in [-BOUND, BOUND] (11 × 11 max)

export const key = (i: number, j: number) => `${i},${j}`;
export const parseKey = (k: string): [number, number] => k.split(',').map(Number) as [number, number];
export const tileCenter = (i: number, j: number) => ({ x: i * TILE, z: j * TILE });
export const tileAt = (x: number, z: number): [number, number] => [Math.round(x / TILE), Math.round(z / TILE)];
export const inBounds = (i: number, j: number) => Math.abs(i) <= BOUND && Math.abs(j) <= BOUND;

/** Cost of the n-th extra platform tile (n = tiles owned beyond the starting 9). Concrete gets
 *  steeply more expensive so a big base stays a long-term goal rather than an afternoon. */
export const tileCost = (n: number): Cost => ({
  wood: 4 + Math.floor(n / 3),
  rope: 1 + Math.floor(n / 5),
  coins: Math.round(25 * Math.pow(n + 1, 1.5)),
});

// ---------- the wooden dock
/** Each section is one plank bay pushed further out over deeper water. */
export const DOCK_SECTION = 2.2;
export const MAX_DOCKS = 6;
export const dockCost = (owned: number): Cost => ({
  coins: Math.round(120 * Math.pow(2.05, owned)),
  wood: 8 + 5 * owned,
  rope: 3 + 2 * owned,
});
/** Small bonus for a long dock: bait tables, rod holders, a crane at the far end. */
export const dockLuck = (owned: number) => 0.12 * owned;
export const dockBoatBonus = (owned: number) => 0.04 * owned;
