// The sea floor you can see out on the ocean (looks only; gameplay depths come from Terrain.ts and
// islandField.ts and stay as they were). Island shelves don't stop dead at -6 m any more: they
// keep sloping away into the deep. And here and there across the open ocean a shallow bank rises
// to within a few metres of the surface, a patch of reef in the middle of nowhere, each one holding
// a landmark: a sunken ship, a drowned city, a toppled giant, the bones of something enormous.
// The water shader is told about the nearest banks so it clears up over them (Water.ts).

import { fbm, hash2, mulberry32, pick, smoothstep } from '../util/math';
import { SEA_BOUND } from '../data/content';
import { IslandDef, ISLANDS, islandHeight, islandR, reach } from './islandField';
import { ABYSS, SLOPE } from './Terrain';

// ------------------------------------------------------------------ islands, continued downward
/** An island's ground as drawn: its own shelf, then on down the slope to the abyss. */
export function islandFloor(isl: IslandDef, x: number, z: number) {
  const dx = x - isl.x, dz = z - isl.z;
  const d = Math.hypot(dx, dz);
  const edge = islandR(isl, Math.atan2(dz, dx)) + isl.skirt;
  if (d <= edge) return islandHeight(isl, x, z);
  return -6 + (ABYSS + 6) * smoothstep(0, SLOPE, d - edge);
}

// ------------------------------------------------------------------ banks
export type Landmark = 'shipwreck' | 'atlantis' | 'colossus' | 'bones' | 'anchors';

export interface BankDef {
  key: string;
  x: number;
  z: number;
  /** Mean radius of the flat top. */
  r: number;
  /** Depth of the top (negative metres). */
  top: number;
  /** Phases of the two edge harmonics (the shader uses the same shape). */
  ph: [number, number];
  landmark: Landmark;
  name: string;
  seed: number;
}

const BANK_CELL = 170;
export let BANKS: BankDef[] = [];

const SHIPS = ['Gilded Gull', 'Mary Rose', 'Salt Queen', 'Wandering Star', 'Old Barnacle', 'Sea Lantern', 'Copper Kettle', 'Merry Widow'];
const NAMES: Record<Landmark, string[]> = {
  shipwreck: SHIPS.map((s) => `Wreck of the ${s}`),
  atlantis: ['Atlantis', 'Drowned Lemuria', 'Sunken Temple of Mu', 'The Lost Agora'],
  colossus: ['The Fallen Colossus', 'The Sleeping Giant', 'Drowned King'],
  bones: ['Leviathan Graveyard', 'The Old Bones', 'Serpent’s Rest'],
  anchors: ['Anchor Graveyard', 'Cannon Reef', 'The Pirates’ Drop'],
};
/** Shallowest top for a bank holding each landmark. */
const DEPTH: Record<Landmark, number> = { shipwreck: 8, atlantis: 8.6, colossus: 6, bones: 5.4, anchors: 8 };
const LANDMARKS: Landmark[] = ['shipwreck', 'atlantis', 'colossus', 'bones', 'anchors'];

/** Edge radius of a bank's top in direction `th`. Mirrored in the water shader. */
export const bankR = (b: BankDef, th: number) => b.r * (1 + 0.18 * Math.sin(2 * th + b.ph[0]) + 0.1 * Math.sin(3 * th + b.ph[1]));

/** Lay out this save's banks, clear of home and of the islands. Call after generateIslands. */
export function generateBanks(seed: number) {
  BANKS = [];
  const n = Math.ceil(SEA_BOUND / BANK_CELL);
  let count = 0;
  for (let ci = -n; ci <= n; ci++) {
    for (let cj = -n; cj <= n; cj++) {
      const s = Math.floor(hash2(ci, cj, seed ^ 0x5eaba7) * 4294967296);
      const rng = mulberry32(s);
      if (rng() > 0.7) continue;
      // offset half a cell from the island grid so banks fall between islands
      const x = (ci + 0.5) * BANK_CELL + (rng() - 0.5) * 60;
      const z = (cj + 0.5) * BANK_CELL + (rng() - 0.5) * 60;
      const off = Math.hypot(x, z);
      const r = 16 + rng() * 18;
      const outer = r * 1.28 + SLOPE;
      if (off - outer < 110 || off + outer > SEA_BOUND - 10) continue;
      // clear of the islands' shelves (their slopes may meet in the deep)
      if (ISLANDS.some((isl) => Math.hypot(isl.x - x, isl.z - z) < reach(isl) + r * 1.28 + 12)) continue;
      if (BANKS.some((o) => Math.hypot(o.x - x, o.z - z) < (o.r + r) * 1.3 + 20)) continue;
      // every kind turns up early on, then they mix freely
      const landmark = count < LANDMARKS.length ? LANDMARKS[(count + Math.floor(rng() * 5)) % 5] : pick(rng, LANDMARKS);
      count++;
      BANKS.push({
        // deep enough over the tall landmarks that they stay under the surface
        key: `b${ci},${cj}`, x, z, r, top: -(DEPTH[landmark] + rng() * 1.6), ph: [rng() * 6.283, rng() * 6.283],
        landmark, name: pick(rng, NAMES[landmark]), seed: s,
      });
    }
  }
}

/** A bank's floor as drawn: a gently rolling top, then a slope to the abyss. */
export function bankFloor(b: BankDef, x: number, z: number) {
  const dx = x - b.x, dz = z - b.z;
  const d = Math.hypot(dx, dz);
  const R = bankR(b, Math.atan2(dz, dx));
  const top = b.top + fbm(x * 0.06, z * 0.06, 2) * 0.9 - smoothstep(R * 0.55, R, d) * 1.2;
  if (d <= R) return top;
  return top + (ABYSS - top) * smoothstep(0, SLOPE, d - R);
}

/** Banks within `radius` of a point, nearest first. */
export function banksNear(x: number, z: number, radius: number) {
  return BANKS.map((b) => ({ b, d: Math.hypot(b.x - x, b.z - z) }))
    .filter((e) => e.d <= radius)
    .sort((a, c) => a.d - c.d)
    .map((e) => e.b);
}

/** The bank whose top you are over, if any (for "you spot ... below" moments). */
export function bankBelow(x: number, z: number) {
  for (const b of BANKS) {
    const d = Math.hypot(b.x - x, b.z - z);
    if (d < b.r * 1.3 && d <= bankR(b, Math.atan2(z - b.z, x - b.x))) return b;
  }
  return null;
}
