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
  /** Hills (positions in units of `r` from the centre, radius in units of `r`, height in metres). */
  peaks: { x: number; z: number; r: number; h: number; flat?: boolean }[];
  /** How rugged the uplands are. */
  rough: number;
  /** Phases of the four coastline harmonics (bays and headlands). */
  ph: [number, number, number, number];
  kind: IslandKind;
  name: string;
  seed: number;
  /** Distance from home. */
  off: number;
}

/** Island grid cell. Islands sit well inside their cell, so a point only ever needs its 3×3. */
export const CELL = 220;
/** The coastline swings at most this far beyond the mean radius (sum of the harmonic amplitudes). */
export const COAST_MAX = 1.42;
/** How far out an island's influence reaches beyond its mean radius. */
export const reach = (isl: IslandDef) => isl.r * COAST_MAX + isl.skirt;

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
      if (rng() > 0.74) continue;
      const x = ci * CELL + (rng() - 0.5) * 40;
      const z = cj * CELL + (rng() - 0.5) * 40;
      const off = Math.hypot(x, z);
      const k = rng();
      const kind: IslandKind = k < 0.45 ? 'palm' : k < 0.67 ? 'rock' : k < 0.84 ? 'wreck' : 'ruins';
      // bigger the further out you sail
      const r = 15 + rng() * 18 + Math.min(12, off / 80);
      const skirt = 16 + r * 0.12;
      if (off - (r * COAST_MAX + skirt) < 55 || off + r > SEA_BOUND - 10) continue;
      // a few hills each: rolling on palm isles, tall crags on rocks, low dunes on wrecks, a flat-topped temple mound on ruins
      const peaks: IslandDef['peaks'] = [];
      const n = kind === 'wreck' ? 1 + Math.floor(rng() * 2) : 2 + Math.floor(rng() * 3);
      for (let i = 0; i < n; i++) {
        const a = rng() * Math.PI * 2, d = i === 0 ? rng() * 0.2 : 0.2 + rng() * 0.35;
        const [h0, h1, r0, r1] = kind === 'rock' ? [9, 16, 0.22, 0.38] : kind === 'wreck' ? [1.2, 2.6, 0.25, 0.45] : kind === 'ruins' ? [2.5, 5, 0.2, 0.35] : [3, 7.5, 0.25, 0.45];
        // hills grow with the island, so a big one has real high ground
        const grow = Math.max(0.8, r / 28);
        peaks.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: r0 + rng() * (r1 - r0), h: (h0 + rng() * (h1 - h0)) * (i === 0 ? 1 : 0.7) * grow, flat: kind === 'ruins' && i === 0 });
      }
      if (kind === 'ruins') (peaks[0].h = (4.5 + rng() * 2) * Math.max(0.8, r / 28)), (peaks[0].r = 0.32);
      const isl: IslandDef = {
        key: `${ci},${cj}`, x, z, r, skirt, peaks,
        rough: kind === 'rock' ? 1.6 : kind === 'wreck' ? 0.35 : 0.8,
        ph: [rng() * 6.283, rng() * 6.283, rng() * 6.283, rng() * 6.283],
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
  return isl.r * (1 + 0.15 * Math.sin(th + isl.ph[0]) + 0.13 * Math.sin(2 * th + isl.ph[1]) + 0.08 * Math.sin(3 * th + isl.ph[2]) + 0.06 * Math.sin(5 * th + isl.ph[3]));
}

/** Ground height around one island: a few metres of beach, then uplands of several hills with
 *  rugged noise on top (ridged crags on rock islands), and a sandy shelf dropping to -6 m. */
export function islandHeight(isl: IslandDef, x: number, z: number): number {
  const dx = x - isl.x, dz = z - isl.z;
  const dist = Math.hypot(dx, dz);
  if (dist > reach(isl)) return -Infinity;
  const R = islandR(isl, Math.atan2(dz, dx));
  if (dist > R) return -6 * Math.pow(Math.min(1, (dist - R) / isl.skirt), 0.8);
  const e = R - dist; // metres in from the waterline
  const beach = 0.6 * smoothstep(0, 4.5, e);
  const inland = smoothstep(2.5, 10, e);
  if (inland <= 0) return beach;
  let hills = 0;
  for (const p of isl.peaks) {
    const t = Math.hypot(dx - p.x * isl.r, dz - p.z * isl.r) / (p.r * isl.r);
    if (t >= 1) continue;
    hills += p.flat ? p.h * smoothstep(1, 0.62, t) : p.h * (1 - t * t) * (1 - t * t);
  }
  let rough = fbm(x * 0.05, z * 0.05, 3) * isl.rough + fbm(x * 0.17, z * 0.17, 2) * 0.22;
  if (isl.kind === 'rock') rough += Math.pow(1 - Math.abs(fbm(x * 0.07 + 3, z * 0.07, 2)), 3) * 2.2 * Math.min(1, hills / 3);
  return beach + inland * Math.max(0.05, hills + rough);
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
