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
// Docks are a second tile grid at water level, built exactly like platforms: tap a "+" next to
// the dock in Build mode, pay for the tile, then put structures on it. The only way up to the
// platform is the staircase, which runs south from one platform tile (`stair` in the save) for
// STAIR_RUN tiles; the first dock tile (the landing) sits at its foot.
export const DOCK_Y = 0.2; // walking height on the floating dock
export const DOCK_BOUND = 14; // dock tiles may exist for i, j in [-DOCK_BOUND, DOCK_BOUND]
export const MAX_DOCK_TILES = 61; // the landing plus 60 more
export const STAIR_RUN = 2; // tiles the staircase covers on its way down
export const DEFAULT_STAIR: [number, number] = [1, 1];

export const inDockBounds = (i: number, j: number) => Math.abs(i) <= DOCK_BOUND && Math.abs(j) <= DOCK_BOUND;
/** The open-water cells under the staircase. Nothing may be built on them. */
export const stairCells = (si: number, sj: number): [number, number][] => Array.from({ length: STAIR_RUN }, (_, n) => [si, sj + 1 + n]);
/** The dock tile at the foot of the staircase: it can never be removed or built over. */
export const landingOf = (si: number, sj: number): [number, number] => [si, sj + STAIR_RUN + 1];

/** Cost of the n-th extra dock tile (n = dock tiles owned beyond the landing). Wood is cheaper
 *  than concrete, but it is mostly wood and rope, so a long pier is still a salvage project. */
export const dockTileCost = (n: number): Cost => ({
  coins: Math.round(30 * Math.pow(n + 1, 1.45)),
  wood: 5 + Math.floor(n / 2),
  rope: 1 + Math.floor(n / 6),
});
/** Small bonus for a big dock: bait tables, rod holders, a crane at the far end. */
export const dockLuck = (extra: number) => Math.min(0.72, 0.06 * extra);
export const dockBoatBonus = (extra: number) => Math.min(0.24, 0.02 * extra);
