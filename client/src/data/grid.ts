// The sea base is a grid of platform tiles. Territory is capped so bases stay phone-sized
// (and easy to share later), but big enough that every base ends up looking different.

export const TILE = 2.4; // meters per platform tile
export const DECK_Y = 4.2; // deck height above the water (tall stilts, like the reference pier)
export const BOUND = 5; // tiles may exist for i, j in [-BOUND, BOUND] (11 × 11 max)

export const key = (i: number, j: number) => `${i},${j}`;
export const parseKey = (k: string): [number, number] => k.split(',').map(Number) as [number, number];
export const tileCenter = (i: number, j: number) => ({ x: i * TILE, z: j * TILE });
export const tileAt = (x: number, z: number): [number, number] => [Math.round(x / TILE), Math.round(z / TILE)];
export const inBounds = (i: number, j: number) => Math.abs(i) <= BOUND && Math.abs(j) <= BOUND;

/** Cost of the n-th extra platform tile (n = tiles owned beyond the starting 9). */
export const tileCost = (n: number) => ({ wood: 4 + Math.floor(n / 5), rope: 1 + Math.floor(n / 8), coins: 5 * n });
