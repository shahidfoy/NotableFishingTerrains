// The archipelago out on the open ocean: where each island is, its shape, and the ground height
// around it. Islands are seeded per save (every player gets their own sea), one chance per grid
// cell, and kept clear of the home base. This module is pure data so the seabed queries in
// Terrain.ts, the water shader and the boat's steering all agree on where the land is.

import { IslandKind, SEA_BOUND } from '../data/content';
import { fbm, hash2, mulberry32, pick, smoothstep } from '../util/math';

export interface IslandDef {
  key: string;
  x: number;
  z: number;
  /** Mean shoreline radius (the coast wobbles around it, see islandR). */
  r: number;
  /** Width of the sandy shelf that drops from the beach to the deep. */
  skirt: number;
  hill: number;
  /** Phases of the three coastline harmonics. */
  ph: [number, number, number];
  kind: IslandKind;
  name: string;
  seed: number;
  /** Distance from home. */
  off: number;
}

/** Island grid cell. Islands sit well inside their cell, so a point only ever needs its 3×3. */
export const CELL = 140;
const SKIRT = 16;
/** How far out an island's influence reaches beyond its mean radius. */
export const reach = (isl: IslandDef) => isl.r * 1.3 + isl.skirt;

const cells = new Map<string, IslandDef>();
export let ISLANDS: IslandDef[] = [];

const PREFIX = ['Coconut', 'Gull', 'Driftwood', 'Turtle', 'Shell', 'Lantern', 'Whisper', 'Coral', 'Mango', 'Pelican', 'Sunset', 'Barnacle', 'Kelp', 'Crab', 'Siren', 'Lonely', 'Pearl', 'Saltwind', 'Moonrise', 'Tern'];
const SUFFIX: Record<IslandKind, string[]> = {
  palm: ['Cay', 'Key', 'Isle', 'Atoll'],
  rock: ['Rock', 'Crag', 'Skerry', 'Stack'],
  wreck: ['Wreck', 'Shoals', 'Sandbar'],
  ruins: ['Ruins', 'Temple', 'Old Isle'],
};

/** Lay out this save's islands. Same seed, same sea. */
export function generateIslands(seed: number) {
  cells.clear();
  ISLANDS = [];
  const n = Math.ceil(SEA_BOUND / CELL);
  for (let ci = -n; ci <= n; ci++) {
    for (let cj = -n; cj <= n; cj++) {
      const s = Math.floor(hash2(ci, cj, seed) * 4294967296);
      const rng = mulberry32(s);
      if (rng() > 0.62) continue;
      const x = ci * CELL + (rng() - 0.5) * 60;
      const z = cj * CELL + (rng() - 0.5) * 60;
      const off = Math.hypot(x, z);
      if (off < 115 || off > SEA_BOUND - 30) continue;
      const k = rng();
      const kind: IslandKind = k < 0.48 ? 'palm' : k < 0.68 ? 'rock' : k < 0.85 ? 'wreck' : 'ruins';
      const r = 7 + rng() * 9 + Math.min(6, off / 160);
      const isl: IslandDef = {
        key: `${ci},${cj}`, x, z, r, skirt: SKIRT,
        hill: kind === 'rock' ? 2.5 + rng() * 3 : 0.8 + rng() * 2.4,
        ph: [rng() * 6.283, rng() * 6.283, rng() * 6.283],
        kind,
        name: `${pick(rng, PREFIX)} ${pick(rng, SUFFIX[kind])}`,
        seed: s,
        off,
      };
      cells.set(isl.key, isl);
      ISLANDS.push(isl);
    }
  }
}

/** Coastline radius in direction `th` (atan2(dz, dx)). The water shader uses the same formula. */
export function islandR(isl: IslandDef, th: number) {
  return isl.r * (1 + 0.12 * Math.sin(th + isl.ph[0]) + 0.1 * Math.sin(2 * th + isl.ph[1]) + 0.06 * Math.sin(3 * th + isl.ph[2]));
}

/** Ground height around one island: a beach, a hill in the middle, a shelf dropping to -6 m. */
export function islandHeight(isl: IslandDef, x: number, z: number): number {
  const dx = x - isl.x, dz = z - isl.z;
  const dist = Math.hypot(dx, dz);
  if (dist > reach(isl)) return -Infinity;
  const R = islandR(isl, Math.atan2(dz, dx));
  if (dist <= R) {
    const u = 1 - dist / R; // 0 on the shoreline, 1 in the middle
    return 0.55 * smoothstep(0, 0.22, u) + isl.hill * Math.pow(smoothstep(0.18, 1, u), 1.3) + 0.3 * fbm(x * 0.15, z * 0.15, 2) * smoothstep(0.15, 0.45, u);
  }
  return -6 * Math.pow(Math.min(1, (dist - R) / isl.skirt), 0.8);
}

/** The island whose shelf covers this point, if any. */
export function islandAt(x: number, z: number): IslandDef | null {
  const ci = Math.round(x / CELL), cj = Math.round(z / CELL);
  for (let a = -1; a <= 1; a++) {
    for (let b = -1; b <= 1; b++) {
      const isl = cells.get(`${ci + a},${cj + b}`);
      if (isl && Math.hypot(x - isl.x, z - isl.z) <= reach(isl)) return isl;
    }
  }
  return null;
}

/** Island ground at a point, or -Infinity in open water. */
export function islandGround(x: number, z: number) {
  const isl = islandAt(x, z);
  return isl ? islandHeight(isl, x, z) : -Infinity;
}

/** True above the waterline on an island (where you can walk). */
export const isLand = (x: number, z: number, above = 0.2) => islandGround(x, z) > above;

/** Islands within `radius` of a point, nearest first. */
export function islandsNear(x: number, z: number, radius: number) {
  return ISLANDS.map((i) => ({ i, d: Math.hypot(i.x - x, i.z - z) }))
    .filter((e) => e.d <= radius)
    .sort((a, b) => a.d - b.d)
    .map((e) => e.i);
}
