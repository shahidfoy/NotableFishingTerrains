// Bioluminescence. After dark the night-shift species (content.ts `night`/`glow`) come out, and
// anything that glows lights the water around it: each frame the lanternfish, jellies, night
// legends, your ship's wake and the bobber drop a glow here, and the water shader (Water.ts) picks
// up the ones nearest the camera and paints them into the surface, with sparks of plankton that
// wink brighter wherever something is glowing. By day none of it shows.

import * as THREE from 'three';

/** 0 by day, 1 at full night (set by DayNight.ts about once a second). */
export const NIGHT = { value: 0 };
/** Is it dark enough for the night shift to be out? */
export const isNight = () => NIGHT.value > 0.5;

export interface GlowSpot { x: number; z: number; r: number; i: number; c: THREE.Color }

const MAX = 256;
const pool: GlowSpot[] = Array.from({ length: MAX }, () => ({ x: 0, z: 0, r: 0, i: 0, c: new THREE.Color() }));
let n = 0;

/** Something glowing at (x, z): radius of the light on the water, its strength, its colour. */
export function glowAt(x: number, z: number, r: number, i: number, color: THREE.ColorRepresentation) {
  if (n >= MAX || i <= 0 || NIGHT.value <= 0.01) return;
  const g = pool[n++];
  g.x = x;
  g.z = z;
  g.r = r;
  g.i = i;
  g.c.set(color);
}

const sorted: GlowSpot[] = [];
/** The `max` glows nearest (cx, cz) for this frame; clears the list for the next one. */
export function takeGlows(cx: number, cz: number, max: number): GlowSpot[] {
  sorted.length = 0;
  for (let k = 0; k < n; k++) sorted.push(pool[k]);
  n = 0;
  if (sorted.length > max) {
    const d = (g: GlowSpot) => (g.x - cx) ** 2 + (g.z - cz) ** 2;
    sorted.sort((a, b) => d(a) - d(b));
    sorted.length = max;
  }
  return sorted;
}
