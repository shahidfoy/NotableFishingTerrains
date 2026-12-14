// Procedural building generators. Each type visibly grows with its level (1-5), and the palette
// + rotation are player choices, so two cities with the same buildings still look different.

import * as THREE from 'three';
import { CROP_BY_ID, PALETTES, Palette, StructType } from '../data/content';
import { CropState } from '../state/Store';
import { Kit, shade } from '../world/Kit';
import { Rng, mulberry32, hashString } from '../util/math';
import { hull } from './boatModels';
import {
  C, acUnit, antenna, barrel, block, bunting, bush, crate, dish, fishShape, foundation, ladder, lanternPost,
  brickwork, gableRoof, hipRoof, lifeRing, palm, pottedPlant, railing, rectRailing, siding, stringLights, waterTank, windowsFace,
} from './props';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
void bush;

export interface BuildOut {
  smoke: THREE.Vector3[]; // local chimney tops
  beamY?: number; // lighthouse lamp height
}

type Gen = (k: Kit, L: number, p: Palette, rng: Rng, out: BuildOut) => void;

/**
 * The stilt house. The ground floor sits at the back of the plot; the front half is an open arcade
 * you can walk through, under a terrace carried on columns. Upper floors stack over both halves.
 */
const house: Gen = (k, L, p, rng) => {
  const y0 = 0.3;
  // foundation under the back half; the arcade in front is paved at deck level
  k.with({ z: -1.2 }, () => foundation(k, 4.8, 2.4));
  k.box(4.7, 0.04, 2.35, shade(C.stone, 1.06), { y: 0.02, z: 1.2 });
  for (let i = 0; i < 3; i++) k.box(0.035, 0.045, 2.3, shade(C.stone, 0.9), { x: -1.2 + i * 1.2, y: 0.024, z: 1.2 }); // paving joints
  k.box(1.1, 0.15, 0.3, C.stoneDark, { x: -0.7, y: 0.075, z: 0.05 }); // door step
  const top1 = block(k, 0, y0, -1.2, 3.4, 2.3, 2.1, p.wall, rng, { lit: 0.25, door: -0.7, trim: p.trim, accent: p.accent });
  // the terrace over the arcade, on three columns
  k.box(4.7, 0.22, 2.5, C.concrete, { y: top1 - 0.11, z: 1.1 });
  k.box(4.8, 0.1, 0.06, p.trim, { y: top1 - 0.06, z: 2.36 });
  for (const x of [-2.2, 0, 2.2]) {
    k.box(0.36, 0.12, 0.36, C.stoneDark, { x, y: 0.1, z: 2.18 });
    k.cyl(0.12, 0.14, top1 - 0.36, p.trim, { x, y: 0.16 + (top1 - 0.36) / 2, z: 2.18 }, 12);
    k.box(0.32, 0.1, 0.32, p.trim, { x, y: top1 - 0.27, z: 2.18 });
  }
  railing(k, [[-2.3, -0.1], [-2.3, 2.3], [2.3, 2.3], [2.3, -0.1]], top1, p.trim);
  for (const x of [-1.65, 1.65]) paperLantern(k, x, top1 - 0.6, 2.05); // hung from the terrace edge
  // a bench and potted plants under the arcade, more pots up on the terrace
  k.with({ x: 0.9, z: 0.35 }, () => {
    k.box(1.1, 0.07, 0.36, C.wood, { y: 0.44 });
    for (const x of [-0.45, 0.45]) k.box(0.07, 0.42, 0.32, C.woodDark, { x, y: 0.21 });
  });
  pottedPlant(k, -0.05, 0.04, 0.25, rng, 0.9);
  pottedPlant(k, -1.1, 0.04, 2.2, rng);
  for (const x of [-2.1, 2.1]) pottedPlant(k, x, top1, 2.15, rng, 0.8);
  crate(k, 2.05, y0, -0.45, 0.45);
  crate(k, 2.05, y0, -0.98, 0.36, 0.4);
  barrel(k, -2.05, y0, -0.3, p.accent);
  acUnit(k, 1.7, y0 + 1.3, -0.9, Math.PI / 2);
  k.box(0.9, 0.5, 0.05, C.white, { x: 0.8, y: y0 + 1.75, z: -0.12 }); // little sign
  fishShape(k, 0.8, y0 + 1.75, -0.08, 0.55, p.accent);
  if (L === 1) antenna(k, 1.0, top1, -0.9, 1.4);

  let top2 = top1;
  if (L >= 2) {
    top2 = block(k, 0.35, top1, -0.2, 2.5, 2.0, 2.3, p.wall2, rng, { lit: 0.35, trim: p.trim, accent: p.accent });
    ladder(k, -1.78, y0, top1 + 0.4, -0.85, Math.PI / 2);
    acUnit(k, -0.4, top2 - 1.0, -1.35, Math.PI);
    if (L === 2) antenna(k, 1.1, top2, -0.9, 1.6);
    // shop sign under the front edge of the terrace
    k.box(2.0, 0.42, 0.08, C.woodDark, { y: top1 - 0.36, z: 2.4 });
    k.box(1.8, 0.28, 0.05, '#ffd98a', { y: top1 - 0.36, z: 2.45 }, true);
  }
  // the string lights run from whichever mast stands highest
  let mast: THREE.Vector3 | null = null;
  if (L >= 3) {
    rectRailing(k, 0.35, -0.2, 2.5, 2.3, top2, p.trim);
    if (L < 5) {
      // the third storey (level 5) is built on this spot, so the tank and mast live here until then
      waterTank(k, -0.3, top2, -0.7, shade(p.accent, 1.05));
      mast = antenna(k, 1.2, top2, -1.0, 2.3);
    }
  }
  if (L >= 4) {
    // a tall stair tower at the back corner, inside the plot
    const aTop = block(k, -1.85, y0, -1.75, 1.1, 3.9, 1.1, p.accent, rng, { lit: 0.4, trim: p.trim, accent: p.accent });
    dish(k, -1.85, aTop, -1.75, 0.6);
    acUnit(k, -2.4, y0 + 1.1, -1.75, -Math.PI / 2);
  }
  let t3 = top2;
  if (L >= 5) {
    t3 = block(k, 0.4, top2, -0.35, 1.7, 1.9, 1.6, p.wall, rng, { lit: 0.5, trim: p.trim, accent: p.accent });
    if (L === 5) mast = antenna(k, 0.2, t3, -0.3, 2.2);
    // the radio tower stands on the foundation beside the house
    const tower = latticeTower(k, 2.0, y0, -1.75, t3 + 2.6 - y0);
    bunting(k, tower, V(-0.9, top2 + 0.5, 0.95), 0.6);
    bunting(k, tower, V(-2.25, top1 + 0.5, 2.3), 0.8);
    k.box(1.8, 0.55, 0.08, C.dark, { x: 0.35, y: top2 - 0.45, z: 0.97 });
    k.box(1.6, 0.36, 0.05, '#ff8fb0', { x: 0.35, y: top2 - 0.45, z: 1.02 }, true);
  }
  if (L >= 6) {
    // penthouse with a rooftop garden
    const t4 = block(k, 0.5, t3, -0.4, 1.3, 1.5, 1.2, p.wall2, rng, { lit: 0.6, trim: p.trim, accent: p.accent });
    rectRailing(k, 0.5, -0.4, 1.5, 1.4, t4, p.trim);
    bush(k, 0.35, t4, -0.25, rng, 0.6, true);
    mast = antenna(k, 0.85, t4, -0.75, 1.6);
  }
  if (mast) {
    stringLights(k, mast.clone().add(V(0, -0.4, 0)), V(-2.25, top1 + 0.5, 2.3), 0.5 + 0.1 * Math.max(0, L - 4));
    stringLights(k, mast.clone().add(V(0, -0.6, 0)), V(2.25, top1 + 0.5, 2.3), 0.4 + 0.1 * Math.max(0, L - 4));
  }
};

function stall(k: Kit, x: number, z: number, p: Palette, rng: Rng) {
  k.with({ x, z }, () => {
    const y = 0.3;
    k.box(1.9, 0.8, 0.7, C.wood, { y: y + 0.4 });
    k.box(1.85, 0.07, 0.62, '#e8f3f2', { y: y + 0.83 });
    for (let i = 0; i < 5; i++) {
      const col = ['#7d97a3', '#c9785c', '#9fb0b8', '#d9c56b'][Math.floor(rng() * 4)];
      fishShape(k, -0.7 + i * 0.35, y + 0.9, (rng() - 0.5) * 0.25, 0.32, col, { ry: rng() * 0.6 - 0.3 });
    }
    for (const [px, pz, h] of [[-0.9, 0.35, 2.0], [0.9, 0.35, 2.0], [-0.9, -0.35, 2.3], [0.9, -0.35, 2.3]]) k.box(0.08, h, 0.08, C.woodDark, { x: px, y: y + h / 2, z: pz });
    for (let i = 0; i < 6; i++) k.box(0.34, 0.05, 1.25, i % 2 ? p.trim : p.accent, { x: -0.85 + i * 0.34, y: y + 2.17, z: 0.05, rx: -0.3 });
    crate(k, 0.55, y, -0.6, 0.38, 0.2); // stock waiting behind the counter
  });
}

/**
 * The fish market: stalls along the back under the hall, their awnings reaching over an open,
 * tiled market floor in front that you walk across to shop.
 */
const market: Gen = (k, L, p, rng) => {
  k.with({ z: -1.2 }, () => foundation(k, 4.8, 2.4, C.stone));
  k.box(4.7, 0.04, 2.35, '#d8cdb4', { y: 0.02, z: 1.2 });
  for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) if ((i + j) % 2) k.box(0.76, 0.045, 0.76, '#c4b697', { x: -1.95 + i * 0.78, y: 0.024, z: 0.42 + j * 0.78 });
  stall(k, -1.15, -0.55, p, rng);
  if (L >= 2) stall(k, 1.2, -0.55, p, rng);
  const t = 0.3 + 2.3 + 0.14;
  if (L >= 3) {
    block(k, 0, 0.3, -1.85, 4.4, 2.3, 1.0, p.wall, rng, { lit: 0.35, trim: p.trim, accent: p.accent });
    k.box(2.6, 0.7, 0.1, p.accent, { y: t + 0.4, z: -1.45 });
    k.box(2.2, 0.35, 0.05, C.white, { y: t + 0.4, z: -1.38 });
    fishShape(k, 0, t + 0.4, -1.33, 0.8, p.accent);
  } else {
    crate(k, -1.9, 0.3, -1.95, 0.45);
    crate(k, -1.35, 0.3, -2.0, 0.4, 0.5);
    barrel(k, 1.95, 0.3, -1.95, '#4aa3c7');
  }
  if (L >= 4) {
    for (const x of [-2.25, 2.25]) k.box(0.1, 2.8, 0.1, C.woodDark, { x, y: 0.04 + 1.4, z: 2.25 });
    stringLights(k, V(-2.25, 2.8, 2.25), V(2.25, 2.8, 2.25), 0.35);
    stringLights(k, V(-2.25, 2.8, 2.25), V(-2.0, t + 0.05, -1.45), 0.25);
    stringLights(k, V(2.25, 2.8, 2.25), V(2.0, t + 0.05, -1.45), 0.25);
  }
  if (L >= 5) {
    // a café table under an umbrella in the corner of the floor
    k.cyl(0.04, 0.04, 2.1, C.white, { x: 1.95, y: 1.09, z: 1.95 }, 6);
    k.cone(0.85, 0.4, p.accent, { x: 1.95, y: 2.2, z: 1.95 }, 8);
    k.box(0.8, 0.05, 0.8, C.wood, { x: 1.95, y: 0.75, z: 1.95 });
    bunting(k, V(-2.1, t + 0.9, -1.45), V(2.1, t + 0.9, -1.45), 0.3);
    for (const x of [-2.1, 2.1]) k.box(0.06, 0.9, 0.06, C.white, { x, y: t + 0.45, z: -1.45 });
  }
  if (L >= 6) {
    // an auction floor on the hall roof: a chalkboard of prices, scales and a bidding bell
    const up = block(k, 0, t, -1.95, 3.4, 1.8, 0.8, p.wall2, rng, { lit: 0.5, trim: p.trim, accent: p.accent });
    railing(k, [[-2.15, -1.4], [2.15, -1.4]], t, p.trim);
    k.box(1.4, 0.9, 0.08, C.dark, { x: -0.9, y: t + 0.9, z: -1.5 });
    for (let i = 0; i < 3; i++) k.box(1.0, 0.06, 0.04, C.white, { x: -0.9, y: t + 1.15 - i * 0.22, z: -1.45 });
    if (L >= 7) {
      k.cyl(0.26, 0.3, 0.3, '#e8b84a', { x: 1.5, y: up + 0.16, z: -1.95 }, 12);
      dish(k, 0.6, up, -2.05, 1.6);
      stringLights(k, V(-1.7, up + 0.3, -1.6), V(1.7, up + 0.3, -1.6), 0.3);
    }
    if (L >= 8) {
      const mast = latticeTower(k, -1.95, t, -1.85, 3.2, C.dark, 0.45);
      bunting(k, mast, V(2.25, 2.8, 2.25), 0.9);
      fishShape(k, 0, up + 0.7, -1.95, 1.6, p.accent, { rz: 0.2 });
    }
  }
};

const bait: Gen = (k, L, p, rng) => {
  foundation(k, 4.6, 4.4);
  const top = block(k, -0.2, 0.3, -0.3, 2.8, 2.2, 2.4, p.wall, rng, { lit: 0.35, trim: p.trim, accent: p.accent, door: 0.5 });
  const tanks = L >= 2 ? 3 : 2;
  for (let i = 0; i < tanks; i++) {
    k.cyl(0.3, 0.3, 0.8, '#8fd6d0', { x: 1.6, y: 0.7, z: 1.4 - i * 0.7 }, 10);
    k.cyl(0.32, 0.32, 0.06, C.metalDark, { x: 1.6, y: 1.12, z: 1.4 - i * 0.7 }, 10);
  }
  if (L >= 2) {
    k.box(1.2, 0.08, 0.4, C.wood, { x: -1.0, y: 0.75, z: 1.55 });
    for (const x of [-1.5, -0.5]) k.box(0.08, 0.45, 0.35, C.woodDark, { x, y: 0.52, z: 1.55 });
  }
  let t2 = top, t3 = top;
  if (L >= 3) {
    t2 = block(k, -0.5, top, -0.6, 1.9, 1.7, 1.6, p.wall2, rng, { lit: 0.4, trim: p.trim, accent: p.accent });
    railing(k, [[-1.6, 0.9], [1.2, 0.9], [1.2, -1.5]], top, p.trim);
  }
  let mast: THREE.Vector3 | null = L >= 3 && L < 7 ? antenna(k, -1.0, t2, -1.0, 1.5) : null;
  if (L >= 4) {
    k.box(2.0, 0.07, 0.8, p.accent, { x: -0.2, y: 1.95, z: 1.2, rx: 0.3 });
    barrel(k, -1.8, 0.3, 0.9, '#8a5a3c');
    barrel(k, -1.8, 0.3, 0.2, '#8a5a3c');
    k.box(0.8, 0.3, 0.05, C.dark, { x: 0.7, y: 1.5, z: 0.92 });
    k.box(0.66, 0.18, 0.04, '#7cf0c8', { x: 0.7, y: 1.5, z: 0.96 }, true);
  }
  if (L >= 5) {
    stringLights(k, V(-1.6, top + 0.5, 0.9), V(2.1, 1.5, 2.1), 0.35);
    dish(k, 0.3, t2, -0.9, 2.2);
  }
  if (L >= 6) {
    // a wall of glowing live-bait wells
    for (let i = 0; i < 3; i++) {
      k.cyl(0.34, 0.34, 1.0, '#5fd6c9', { x: -1.9, y: 0.82, z: 1.2 - i * 0.78 }, 12, true);
      k.cyl(0.38, 0.38, 0.08, C.metalDark, { x: -1.9, y: 1.34, z: 1.2 - i * 0.78 }, 12);
    }
    if (L >= 7) {
      t3 = block(k, -0.7, t2, -0.8, 1.5, 1.4, 1.2, p.wall, rng, { lit: 0.55, trim: p.trim, accent: p.accent });
      mast = antenna(k, -1.2, t3, -1.3, 1.8);
      paperLantern(k, 0.5, 1.6, 1.3); // hung from the awning
    }
    if (L >= 8) {
      fishShape(k, 1.6, 2.9, 0.4, 2.6, p.accent, { rz: -0.3, ry: 0.4 });
      stringLights(k, V(-2.1, 2.6, -1.4), V(2.1, 2.4, 1.9), 0.4);
    }
  }
  if (L >= 5 && mast) bunting(k, mast.clone().add(V(0, -0.1, 0)), V(1.2, top + 0.5, -1.5), 0.3);
  // the rooftop fish sign rides on top of the highest storey, on its own post
  const roof = L >= 7 ? { x: -0.7, z: -0.8, y: t3 } : L >= 3 ? { x: -0.5, z: -0.6, y: t2 } : { x: -0.2, z: -0.3, y: top };
  fishShape(k, roof.x, roof.y + 0.55, roof.z, 2.2, p.accent, { rz: 0.15 });
  k.box(0.08, 0.5, 0.08, C.metal, { x: roof.x, y: roof.y + 0.2, z: roof.z });
};

const smoke: Gen = (k, L, p, rng, out) => {
  foundation(k, 4.8, 4.6);
  const bx = -0.3, bz = -0.4, w = 3.0, d = 2.6, h = 2.0;
  k.box(w, h, d, C.brick, { x: bx, y: 0.3 + h / 2, z: bz });
  k.box(w + 0.1, 0.3, d + 0.1, C.stoneDark, { x: bx, y: 0.45, z: bz }); // stone footing course
  brickwork(k, bx, 0.6, bz + d / 2, w, h - 0.3, 0, rng);
  brickwork(k, bx, 0.6, bz - d / 2, w, h - 0.3, Math.PI, rng);
  brickwork(k, bx + w / 2, 0.6, bz, d, h - 0.3, Math.PI / 2, rng);
  brickwork(k, bx - w / 2, 0.6, bz, d, h - 0.3, -Math.PI / 2, rng);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(0.2, h, 0.2, shade(C.brick, 0.8), { x: bx + sx * (w / 2 - 0.05), y: 0.3 + h / 2, z: bz + sz * (d / 2 - 0.05) }); // quoins
  windowsFace(k, bx, 0.3 + h / 2, bz + d / 2, w, h, 0, rng, 0.6, p.trim, 0.6, p.accent);
  windowsFace(k, bx - w / 2, 0.3 + h / 2, bz, d, h, -Math.PI / 2, rng, 0.6, p.trim, undefined, p.accent);
  // a ledged and braced plank door under a stone lintel
  const dx = bx + 0.6, dz = bz + d / 2;
  k.box(0.8, 1.35, 0.06, C.woodDark, { x: dx, y: 0.3 + 0.67, z: dz + 0.03 });
  for (let i = 0; i < 4; i++) k.box(0.03, 1.3, 0.02, shade(C.woodDark, 0.75), { x: dx - 0.3 + i * 0.2, y: 0.3 + 0.67, z: dz + 0.065 });
  for (const yy of [0.25, 1.1]) k.box(0.74, 0.1, 0.03, C.wood, { x: dx, y: 0.3 + yy, z: dz + 0.08 });
  k.beam(V(dx - 0.33, 0.6, dz + 0.08), V(dx + 0.33, 1.35, dz + 0.08), 0.07, C.wood);
  k.box(1.0, 0.16, 0.14, C.stone, { x: dx, y: 0.3 + 1.42, z: dz + 0.04 });
  for (const yy of [0.5, 1.0]) k.box(0.22, 0.05, 0.03, C.metalDark, { x: dx - 0.28, y: 0.3 + yy, z: dz + 0.09 }); // strap hinges
  gableRoof(k, bx, 0.3 + h, bz, d, w, 1.0, shade(p.accent, 0.75), { wall: C.brick, trim: p.trim, ry: Math.PI / 2 });
  const chimney = (x: number, z: number, hh: number) => {
    k.box(0.45, hh, 0.45, shade(C.brick, 0.85), { x, y: 0.3 + h + hh / 2, z });
    for (let yy = 0.2; yy < hh; yy += 0.22) k.box(0.47, 0.025, 0.47, '#d8c8b0', { x, y: 0.3 + h + yy, z });
    k.box(0.55, 0.1, 0.55, C.dark, { x, y: 0.3 + h + hh, z });
    k.cyl(0.1, 0.12, 0.22, '#c0643c', { x, y: 0.3 + h + hh + 0.15, z }, 8); // chimney pot
    out.smoke.push(V(x, 0.3 + h + hh + 0.3, z));
  };
  chimney(bx + 0.9, bz - 0.7, 1.7);
  if (L >= 2) {
    for (const x of [1.6, 2.2]) k.box(0.08, 1.5, 0.08, C.woodDark, { x, y: 1.05, z: 1.5 });
    k.box(0.08, 0.08, 1.8, C.woodDark, { x: 1.9, y: 1.75, z: 1.5, ry: Math.PI / 2 });
    for (let i = 0; i < 4; i++) fishShape(k, 1.55 + i * 0.22, 1.35, 1.5, 0.38, '#c98a4b', { rz: Math.PI / 2, ry: Math.PI / 2 });
  }
  if (L >= 3) {
    chimney(bx - 0.9, bz + 0.5, 1.3);
    for (let i = 0; i < 6; i++) k.cyl(0.1, 0.1, 0.9, i % 2 ? C.wood : C.woodDark, { x: -2.0, y: 0.42 + (i % 3) * 0.2, z: 1.2 + Math.floor(i / 3) * 0.2 - 0.1, rz: Math.PI / 2 }, 6);
  }
  if (L >= 4) {
    // a timber lean-to store against the side wall
    k.box(1.3, 1.6, 1.8, p.wall, { x: 1.85, y: 1.1, z: -0.7 });
    siding(k, 1.85, 0.3, 0.2, 1.3, 1.6, 0, p.wall);
    siding(k, 2.5, 0.3, -0.7, 1.8, 1.6, Math.PI / 2, p.wall);
    k.box(0.6, 1.1, 0.05, C.woodDark, { x: 1.85, y: 0.85, z: 0.23 });
    k.box(1.6, 0.08, 2.1, p.accent, { x: 1.85, y: 1.98, z: -0.7, rz: -0.2 });
    for (let i = 0; i < 6; i++) k.box(0.05, 0.05, 2.1, shade(p.accent, 0.8), { x: 1.25 + i * 0.25, y: 2.08 - i * 0.05, z: -0.7 });
    crate(k, 1.7, 0.3, 0.6, 0.45);
  }
  if (L >= 5) {
    chimney(bx, bz - 1.0, 2.2);
    stringLights(k, V(-2.3, 2.0, 2.2), V(2.3, 2.0, 2.2), 0.3);
    for (const x of [-2.3, 2.3]) k.box(0.08, 1.7, 0.08, C.woodDark, { x, y: 1.15, z: 2.2 });
  }
  if (L >= 6) {
    // a second smoking shed, and racks of fish curing in the open air
    chimney(bx - 1.2, bz - 1.1, 2.6);
    for (const z of [0.9, 1.2]) {
      for (const x of [-1.9, -1.3]) k.box(0.08, 1.7, 0.08, C.woodDark, { x, y: 1.15, z });
      k.box(0.08, 0.08, 0.45, C.woodDark, { x: -1.6, y: 1.95, z, ry: Math.PI / 2 });
    }
    for (let i = 0; i < 5; i++) fishShape(k, -1.85 + i * 0.13, 1.5, 1.05, 0.42, i % 2 ? '#c98a4b' : '#b57a3f', { rz: Math.PI / 2, ry: Math.PI / 2 });
  }
};

const boathouse: Gen = (k, L, p, rng) => {
  // plank deck
  for (let i = 0; i < 13; i++) k.box(5.2, 0.14, 0.36, i % 3 ? C.wood : shade(C.wood, 0.9), { y: 0.23, z: -2.4 + i * 0.4 });
  k.box(5.2, 0.5, 5.2, C.woodDark, { y: -0.1 });
  const w = 3.4, d = 3.0, h = 2.4, z = -0.9;
  k.box(w, h, 0.2, p.wall, { y: 0.3 + h / 2, z: z - d / 2 });
  for (const s of [-1, 1]) k.box(0.2, h, d, p.wall, { x: (s * w) / 2, y: 0.3 + h / 2, z });
  k.box(w, 0.5, 0.2, p.wall, { y: 0.3 + h - 0.25, z: z + d / 2 });
  siding(k, 0, 0.3, z - d / 2 - 0.1, w, h, Math.PI, p.wall);
  for (const s of [-1, 1]) siding(k, (s * w) / 2 + s * 0.1, 0.3, z, d, h, (s * Math.PI) / 2, p.wall);
  k.box(w + 0.3, 0.2, d + 0.3, C.woodDark, { y: 0.4, z }); // sill beam
  gableRoof(k, 0, 0.3 + h, z, w, d, 1.1, shade(p.accent, 0.85), { wall: p.wall, trim: p.trim });
  // the open slipway mouth: a dark interior, a heavy timber frame and the doors swung back
  k.box(w - 0.4, h - 0.5, 0.05, C.dark, { y: 0.3 + (h - 0.5) / 2, z: z + d / 2 - 0.3 });
  for (const s of [-1, 1]) {
    k.box(0.16, h - 0.5, 0.16, C.woodDark, { x: s * (w / 2 - 0.25), y: 0.3 + (h - 0.5) / 2, z: z + d / 2 + 0.02 });
    k.with({ x: s * (w / 2 + 0.05), y: 0.3 + (h - 0.6) / 2, z: z + d / 2 + 0.5, ry: s * 0.15 }, () => {
      k.box(0.06, h - 0.6, 0.9, p.wall2, {});
      for (const yy of [-0.6, 0.6]) k.box(0.08, 0.1, 0.86, C.woodDark, { y: yy });
      k.beam(V(0, -0.6, -0.4), V(0, 0.6, 0.4), 0.08, C.woodDark);
    });
  }
  k.box(w - 0.2, 0.18, 0.18, C.woodDark, { y: 0.3 + h - 0.55, z: z + d / 2 + 0.02 }); // header beam
  k.box(1.4, 0.36, 0.06, C.white, { y: 0.3 + h - 0.22, z: z + d / 2 + 0.12 }); // name board
  k.box(1.2, 0.08, 0.03, p.accent, { y: 0.3 + h - 0.22, z: z + d / 2 + 0.16 });
  windowsFace(k, (w / 2) + 0.12, 0.3 + h / 2, z, d, h, Math.PI / 2, rng, 0.3, p.trim, undefined, p.accent);
  // mooring bollards and coiled rope on the front deck
  for (const x of [-2.3, 2.3]) {
    k.cyl(0.13, 0.15, 0.36, C.dark, { x, y: 0.48, z: 2.3 }, 10);
    k.cyl(0.18, 0.18, 0.06, C.dark, { x, y: 0.67, z: 2.3 }, 10);
  }
  k.add(new THREE.TorusGeometry(0.2, 0.06, 6, 14), C.rope, { x: -1.1, y: 0.34, z: 2.3, rx: Math.PI / 2 });
  k.with({ z: 0.9, y: 0.75 }, () => hull(k, 2.6, 1.1, 0.45, '#3f7fbf'));
  for (const s of [-1, 1]) k.box(0.1, 0.35, 2.4, C.metalDark, { x: s * 0.4, y: 0.47, z: 0.9 });
  lifeRing(k, w / 2 + 0.12, 1.6, 0.2, Math.PI / 2);
  if (L >= 2) {
    k.box(0.2, 3.4, 0.2, '#e8b84a', { x: 2.2, y: 2.0, z: 1.6 });
    k.beam(V(2.2, 3.6, 1.6), V(0.6, 3.4, 1.4), 0.14, '#e8b84a');
    k.beam(V(0.7, 3.4, 1.4), V(0.7, 2.2, 1.4), 0.025, C.dark);
  }
  if (L >= 3) {
    barrel(k, -2.2, 0.3, 1.8, '#d9534f');
    barrel(k, -2.2, 0.3, 1.1, '#d9534f');
    crate(k, -1.6, 0.3, 2.1, 0.4);
  }
  if (L >= 4) {
    k.with({ x: 0, z: -2.3 }, () => { // a lean-to against the back wall, inside the deck's edge
      block(k, 0, 0.3, 0, 2.4, 1.7, 0.6, p.wall2, rng, { lit: 0.4, trim: p.trim, accent: p.accent });
    });
    antenna(k, -1.2, 0.3 + h + 0.3, z - 1.2, 1.4);
  }
  if (L >= 5) {
    bunting(k, V(-w / 2, 0.3 + h + 1.0, z), V(2.2, 3.7, 1.6), 0.4);
    stringLights(k, V(-w / 2, 0.3 + h, z + d / 2), V(w / 2, 0.3 + h, z + d / 2), 0.3);
  }
  if (L >= 6) {
    // salvage yard: the crates the boats keep bringing home
    crate(k, -2.1, 0.3, -0.4, 0.5, 0.2, '#4aa3c7');
    crate(k, -2.1, 0.8, -0.4, 0.42, 0.5);
    crate(k, -1.5, 0.3, -1.2, 0.46, 0.8, '#6e8f5a');
    for (let i = 0; i < 4; i++) k.cyl(0.09, 0.09, 1.1, i % 2 ? C.metal : C.metalDark, { x: 2.1, y: 0.4 + (i % 2) * 0.2, z: -1.8 + Math.floor(i / 2) * 0.22, rx: Math.PI / 2 }, 6);
    lifeRing(k, -w / 2 - 0.12, 1.6, z, Math.PI / 2);
  }
};

const lighthouse: Gen = (k, L, p, rng) => {
  foundation(k, 4.6, 4.6, C.concrete);
  const t = block(k, -1.0, 0.3, 0.9, 2.2, 1.8, 2.0, p.wall, rng, { lit: 0.5, trim: p.trim, accent: p.accent, door: 0.3 });
  dish(k, -1.4, t, 0.6, 0.8);
  acUnit(k, 0.1, 0.9, 1.4, Math.PI / 2);
  const h = 5 + L * 1.6;
  const top = latticeTower(k, 1.0, 0.3, -1.0, h);
  for (let i = 1; i <= Math.min(L, 3); i++) {
    // each dish on a bracket arm out from the tower, not floating beside it
    const dx = 1.0 + (i % 2 ? 0.4 : -0.4), dy = 0.3 + h * (0.45 + i * 0.12);
    k.beam(V(1.0, dy, -1.0), V(dx, dy, -1.0), 0.05, C.metal);
    dish(k, dx, dy, -1.0, i * 2);
  }
  k.sphere(0.12, '#ff5a4a', { x: top.x, y: top.y + 0.1, z: top.z }, 8, 6, true);
  k.cyl(0.03, 0.03, 1.2, C.metal, { x: top.x, y: top.y + 0.6, z: top.z }, 5);
  if (L >= 2) stringLights(k, V(top.x, 0.3 + h * 0.55, top.z), V(-2.1, t, 1.9), 0.6);
  if (L >= 3) bunting(k, top, V(-2.1, t + 0.1, -0.1), 1.0, 0.5);
  if (L >= 4) {
    for (const dz of [-0.55, 0.55]) k.box(0.08, 0.4, 0.08, C.dark, { x: 2.1, y: 0.5, z: 1.4 + dz }); // billboard legs
    k.box(1.4, 2.0, 0.1, C.dark, { x: 2.1, y: 1.6, z: 1.4, ry: Math.PI / 2 });
    k.box(1.2, 1.8, 0.06, p.accent, { x: 2.17, y: 1.6, z: 1.4, ry: Math.PI / 2 }, true);
  }
};

/**
 * The flower garden: a low lawn you can walk straight across, stepping stones round a pond in the
 * back corner, and the planting kept to the edges.
 */
const garden: Gen = (k, L, p, rng) => {
  k.box(4.7, 0.06, 4.7, '#6f5a3e', { y: 0.03 });
  k.box(4.5, 0.03, 4.5, '#7fb85a', { y: 0.07 });
  // stepping stones along the path: in at the front left, round the corner, out at the back right
  const path: [number, number][] = [];
  for (let x = -1.8; x <= 1.2; x += 0.6) path.push([x, 1.2]);
  for (let z = 0.6; z >= -1.8; z -= 0.6) path.push([1.2, z]);
  path.forEach(([x, z], i) => k.cyl(0.24, 0.26, 0.05, i % 2 ? C.stone : C.stoneDark, { x: x + (rng() - 0.5) * 0.12, y: 0.09, z: z + (rng() - 0.5) * 0.12 }, 8));
  palm(k, -1.9, 0.06, -1.9, rng, 0.9);
  // a bench along the right-hand edge, facing in
  k.with({ x: 2.05, z: 0.6, ry: -Math.PI / 2 }, () => {
    k.box(1.2, 0.08, 0.4, C.wood, { y: 0.5 });
    k.box(1.2, 0.4, 0.06, C.wood, { y: 0.75, z: -0.2 });
    for (const x of [-0.5, 0.5]) k.box(0.08, 0.45, 0.32, C.woodDark, { x, y: 0.28 });
  });
  lanternPost(k, 1.95, 0.06, 1.95);
  lanternPost(k, -1.95, 0.06, 1.6);
  bush(k, 1.95, 0.06, -1.95, rng, 0.9, true);
  bush(k, -1.95, 0.06, 0.25, rng, 0.8, true);
  if (L >= 2) {
    palm(k, 2.0, 0.06, -0.85, rng, 0.8);
    k.cyl(0.8, 0.85, 0.08, '#6fd0cf', { x: -1.05, y: 0.08, z: -1.0 }, 16);
    k.cyl(0.92, 0.92, 0.07, C.stone, { x: -1.05, y: 0.06, z: -1.0 }, 16);
    bush(k, -0.35, 0.06, -1.95, rng, 0.7, true);
  }
  if (L >= 3) {
    lanternPost(k, 2.05, 0.06, -0.3);
    lanternPost(k, -2.05, 0.06, -0.3);
    stringLights(k, V(1.95, 2.0, 1.95), V(-1.95, 2.0, 1.6), 0.4);
    stringLights(k, V(1.95, 2.0, 1.95), V(2.05, 2.0, -0.3), 0.3);
  }
  if (L >= 4) {
    // a pergola over the back-right path, posts at its corners so the way stays clear
    for (const [x, z] of [[0.15, -2.25], [2.25, -2.25], [0.15, -0.15], [2.25, -0.15]]) k.box(0.12, 2.4, 0.12, C.white, { x, y: 1.26, z });
    for (const z of [-2.25, -0.15]) k.box(2.3, 0.12, 0.12, C.white, { x: 1.2, y: 2.42, z });
    for (let i = 0; i < 6; i++) k.box(0.1, 0.1, 2.3, C.white, { x: 0.3 + i * 0.38, y: 2.53, z: -1.2 });
    bush(k, 1.2, 2.5, -1.2, rng, 0.6);
  }
  if (L >= 5) {
    k.box(0.6, 0.8, 0.6, C.stone, { x: -1.95, y: 0.46, z: 0.95 });
    fishShape(k, -1.95, 1.5, 0.95, 1.0, '#e2b84a', { rz: 0.9 });
  }
  if (L >= 6) {
    palm(k, 0.4, 0.06, 2.05, rng, 1.0);
    bush(k, -1.0, 0.06, 2.05, rng, 1.0, true);
    bush(k, 2.05, 0.06, 1.0, rng, 0.8, true);
    for (const [x, z] of [[-2.2, 2.2], [2.2, -2.2]]) lanternPost(k, x, 0.06, z, 2.1);
    stringLights(k, V(-2.2, 2.35, 2.2), V(2.2, 2.35, -2.2), 0.6);
  }
};

/** A rod leaning in a rack — the Tackle Shop's stock in trade. */
function rodProp(k: Kit, x: number, y: number, z: number, lean: number, color: string) {
  const tip = V(x + Math.sin(lean) * 1.5, y + 1.5, z + Math.cos(lean) * 0.15);
  k.beam(V(x, y, z), tip, 0.045, color);
  k.cyl(0.09, 0.09, 0.05, C.metal, { x: x + Math.sin(lean) * 0.3, y: y + 0.32, z, rz: Math.PI / 2 }, 8);
}

const tackle: Gen = (k, L, p, rng) => {
  foundation(k, 4.8, 4.6);
  const top = block(k, -0.1, 0.3, -0.5, 3.4, 2.2, 2.2, p.wall, rng, { lit: 0.4, trim: p.trim, accent: p.accent, door: -0.9 });
  // counter under a striped awning, facing the deck
  k.box(2.6, 0.75, 0.6, C.wood, { x: 0.3, y: 0.68, z: 1.0 });
  k.box(2.7, 0.08, 0.7, C.woodLight, { x: 0.3, y: 1.09, z: 1.0 });
  for (let i = 0; i < 7; i++) k.box(0.4, 0.05, 0.9, i % 2 ? p.accent : p.trim, { x: -1.0 + i * 0.4, y: 1.85, z: 1.15, rx: -0.32 });
  for (const x of [-1.05, 1.65]) k.box(0.08, 0.9, 0.08, C.woodDark, { x, y: 1.45, z: 1.35 });
  // rod rack along the side wall
  k.box(0.12, 0.1, 2.0, C.woodDark, { x: -1.7, y: 0.72, z: -0.4 });
  const rodColors = ['#c24b3c', '#3d6fa3', '#e8b84a', '#4f8f6a', '#8b5fb0'];
  for (let i = 0; i < 4; i++) rodProp(k, -1.7, 0.3, -1.1 + i * 0.5, 0.35 + i * 0.06, rodColors[i % rodColors.length]);
  // reels and lures on a pegboard by the door
  k.box(1.5, 0.9, 0.06, C.woodDark, { x: 0.9, y: 1.7, z: 0.62 });
  for (let i = 0; i < 4; i++) k.cyl(0.13, 0.13, 0.1, i % 2 ? C.metal : p.accent, { x: 0.35 + (i % 2) * 0.5, y: 1.5 + Math.floor(i / 2) * 0.42, z: 0.68, rx: Math.PI / 2 }, 10);
  crate(k, 1.9, 0.3, -1.6, 0.45, rng());
  k.box(0.5, 0.2, 0.34, '#e0503f', { x: 1.9, y: 1.0, z: 0.0 }); // tackle box
  // hanging sign: a hook and a fish
  for (const x of [-0.7, 0.5]) {
    k.box(0.06, 0.72, 0.06, C.dark, { x, y: top + 0.36, z: 0.5 }); // posts on the roof...
    k.beam(V(x, top + 0.72, 0.47), V(x, top + 0.72, 1.0), 0.05, C.dark); // ...and arms out to the sign
  }
  k.box(1.6, 0.6, 0.08, C.dark, { x: -0.1, y: top + 0.4, z: 1.0 });
  k.box(1.4, 0.42, 0.05, '#ffd98a', { x: -0.1, y: top + 0.4, z: 1.06 }, true);
  fishShape(k, -0.5, top + 0.4, 1.12, 0.6, p.accent);
  rodProp(k, 0.55, top + 0.18, 1.1, 0.5, '#3a3024');
  if (L >= 2) {
    for (let i = 0; i < 3; i++) rodProp(k, -1.7, 0.3, 0.2 + i * 0.5, 0.3 + i * 0.08, rodColors[(i + 2) % rodColors.length]);
    barrel(k, 1.9, 0.3, 1.5, '#8a5a3c');
  }
  let t2 = top;
  if (L >= 3) {
    t2 = block(k, -0.5, top, -0.8, 2.2, 1.8, 1.5, p.wall2, rng, { lit: 0.45, trim: p.trim, accent: p.accent });
    railing(k, [[-1.75, 1.0], [1.6, 1.0], [1.6, -1.6]], top, p.trim);
    acUnit(k, 1.1, top + 0.22, -0.2); // standing on the roof
  }
  if (L >= 4) {
    // lit display window full of gear
    k.box(2.2, 1.1, 0.12, C.dark, { x: 0.2, y: 1.5, z: -1.68 });
    k.box(2.0, 0.92, 0.06, '#8fe6df', { x: 0.2, y: 1.5, z: -1.75 }, true);
    for (let i = 0; i < 3; i++) fishShape(k, -0.5 + i * 0.7, 1.5, -1.79, 0.5, rodColors[i], { rz: 0.2 * i });
    stringLights(k, V(-1.9, 2.6, 1.4), V(2.0, 2.6, 1.4), 0.3);
  }
  if (L >= 5) {
    antenna(k, 0.45, t2, -1.3, 1.6);
    k.box(0.9, 0.4, 0.06, C.dark, { x: 1.55, y: 1.8, z: 1.05, ry: Math.PI / 2 });
    k.box(0.76, 0.28, 0.04, '#7cf0c8', { x: 1.62, y: 1.8, z: 1.05, ry: Math.PI / 2 }, true);
    bunting(k, V(-1.9, t2 + 0.6, 1.0), V(1.9, top + 0.4, 1.3), 0.35);
  }
  if (L >= 6) {
    const t3 = block(k, -0.6, t2, -0.9, 1.6, 1.4, 1.2, p.wall, rng, { lit: 0.5, trim: p.trim, accent: p.accent });
    const mast = latticeTower(k, 1.25, top, -1.25, t3 + 1.8 - top);
    bunting(k, mast, V(-1.4, t2 + 0.5, -0.9), 0.5);
    lanternLine(k, [-1.2, 0, 1.2], top - 0.4, 0.95, 0.6);
  }
};

const aquarium: Gen = (k, L, p, rng) => {
  foundation(k, 5.0, 4.8, C.stone);
  // a low hall set back from the front, leaving a strip for the display tanks
  const h = 1.9, hz = -0.7, hd = 3.0, hw = 3.8;
  const front = hz + hd / 2; // z = 0.8
  k.box(hw, h, hd, p.wall, { y: 0.3 + h / 2, z: hz });
  k.box(hw + 0.08, 0.24, hd + 0.08, shade(p.wall, 0.8), { y: 0.42, z: hz }); // plinth
  k.box(hw + 0.2, 0.16, hd + 0.2, p.trim, { y: 0.3 + h + 0.08, z: hz });
  // a wave frieze under the cornice, and pilasters flanking the entrance
  for (let i = 0; i < 12; i++) k.cyl(0.13, 0.13, 0.05, i % 2 ? p.accent : shade(p.accent, 1.2), { x: -hw / 2 + 0.16 + i * ((hw - 0.32) / 11), y: 0.3 + h - 0.12, z: front + 0.02, rx: Math.PI / 2 }, 10);
  k.box(hw + 0.04, 0.05, 0.05, p.trim, { y: 0.3 + h - 0.27, z: front + 0.02 });
  for (const s of [-1, 1]) {
    k.box(0.22, h - 0.3, 0.14, p.trim, { x: s * 0.68, y: 0.3 + (h - 0.3) / 2, z: front + 0.06 });
    k.box(0.3, 0.12, 0.2, p.trim, { x: s * 0.68, y: 0.3 + h - 0.36, z: front + 0.08 });
  }
  for (const s of [-1, 1]) for (const sz of [-1, 1]) k.box(0.16, h, 0.16, shade(p.wall, 1.08), { x: s * (hw / 2 - 0.04), y: 0.3 + h / 2, z: hz + sz * (hd / 2 - 0.04) });
  windowsFace(k, hw / 2, 0.3 + h / 2, hz, hd, h, Math.PI / 2, rng, 0.5, p.trim, undefined, p.accent);
  windowsFace(k, -hw / 2, 0.3 + h / 2, hz, hd, h, -Math.PI / 2, rng, 0.5, p.trim, undefined, p.accent);
  windowsFace(k, 0, 0.3 + h / 2, hz - hd / 2, hw, h, Math.PI, rng, 0.5, p.trim);
  k.box(1.0, 1.5, 0.08, p.trim, { y: 1.05, z: front + 0.04 });
  k.box(0.84, 1.36, 0.06, C.glass, { y: 1.0, z: front + 0.08 });
  /**
   * One lit tank. Everything the Kit bakes is opaque, so the glowing water *is* the visible
   * surface — the glass is only corner posts and rims, and the fish sit just proud of the
   * front face so they read as silhouettes against the light.
   */
  const tank = (x: number, z: number, w: number, hh: number, tint: string) => {
    k.box(w + 0.06, 0.2, 1.0, C.metalDark, { x, y: 0.38, z });
    k.box(w, hh, 0.9, tint, { x, y: 0.46 + hh / 2, z }, true);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      k.box(0.09, hh, 0.09, '#bfe9e6', { x: x + (sx * w) / 2, y: 0.46 + hh / 2, z: z + sz * 0.45 });
    }
    k.box(w + 0.12, 0.12, 1.02, C.metalDark, { x, y: 0.46 + hh, z });
    for (let i = 0; i < 2; i++) fishShape(k, x + (i ? 0.28 : -0.28), 0.62 + hh * (i ? 0.62 : 0.32), z + 0.47, 0.42, i ? '#f2b43c' : '#e0705a', { ry: i ? 0.35 : -0.45 });
  };
  tank(-1.35, 1.75, 1.5, 1.5, '#4fb8c9');
  if (L >= 2) tank(1.35, 1.75, 1.5, 1.8, '#3f9dc4');
  // the way down to the gallery under the base: a stairwell between the tanks, steps fading
  // into the dark with the water's glow at the bottom, a rail round it and a glass canopy
  // with a lit sign pointing down
  {
    const sw = 0.9, z0 = 1.12, z1 = 2.32, y = 0.32;
    k.box(sw + 0.12, 0.05, z1 - z0 + 0.06, C.metalDark, { y: y - 0.01, z: (z0 + z1) / 2 });
    k.box(sw, 0.04, z1 - z0, '#16333a', { y, z: (z0 + z1) / 2 });
    for (let i = 0; i < 6; i++) k.box(sw - 0.06, 0.03, 0.15, shade('#cfc6b0', 1 - i * 0.14), { y: y + 0.03, z: z1 - 0.1 - i * 0.17 });
    k.box(sw - 0.06, 0.03, 0.12, '#5fc6cf', { y: y + 0.03, z: z0 + 0.08 }, true);
    for (const s of [-1, 1]) {
      k.box(0.04, 0.04, z1 - z0, C.metalDark, { x: s * (sw / 2 + 0.02), y: y + 0.42, z: (z0 + z1) / 2 });
      for (const zz of [z0 + 0.04, (z0 + z1) / 2, z1 - 0.04]) k.box(0.04, 0.42, 0.04, C.metalDark, { x: s * (sw / 2 + 0.02), y: y + 0.21, z: zz });
      k.box(0.06, 1.25, 0.06, C.metalDark, { x: s * (sw / 2 + 0.02), y: y + 0.62, z: z0 + 0.04 });
    }
    k.box(sw + 0.04, 0.04, 0.04, C.metalDark, { y: y + 0.42, z: z0 + 0.04 });
    k.box(sw + 0.16, 0.05, 0.85, '#bfe9e6', { y: y + 1.12, z: z0 + 0.4, rx: -0.28 });
    k.box(0.62, 0.24, 0.06, C.dark, { y: y + 1.42, z: z0 + 0.04 });
    k.box(0.56, 0.18, 0.04, '#8fe6df', { y: y + 1.42, z: z0 + 0.08 }, true);
    k.cone(0.07, 0.11, C.dark, { y: y + 1.42, z: z0 + 0.11, rx: Math.PI }, 3);
  }
  if (L >= 3) {
    // rooftop show tank under a glass dome
    k.box(2.4, 1.0, 1.8, '#5fc6cf', { y: 0.3 + h + 0.6, z: hz }, true);
    k.box(2.56, 0.12, 1.94, C.metalDark, { y: 0.3 + h + 1.1, z: hz });
    k.box(2.56, 0.12, 1.94, C.metalDark, { y: 0.3 + h + 0.1, z: hz });
    k.add(new THREE.SphereGeometry(1.1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), '#dff2ef', { y: 0.3 + h + 1.16, z: hz, sy: 0.6 });
    fishShape(k, 0, 0.3 + h + 0.62, hz + 0.95, 1.2, '#4a6f8f', { ry: 0.3 });
  }
  if (L >= 4) {
    for (const s of [-1, 1]) lanternPost(k, s * 2.25, 0.3, 2.0, 1.6);
    stringLights(k, V(-2.25, 2.2, 2.0), V(2.25, 2.2, 2.0), 0.35);
    k.box(2.0, 0.5, 0.08, C.dark, { y: 0.3 + h + 0.3, z: front + 0.02 });
    k.box(1.8, 0.34, 0.05, '#8fe6df', { y: 0.3 + h + 0.3, z: front + 0.07 }, true);
  }
  if (L >= 5) {
    // the centrepiece: a deep column tank pushed up through the roof
    const cz = hz - 0.9;
    k.cyl(0.62, 0.62, 3.6, '#6f7fd0', { x: 0, y: 2.1, z: cz }, 16, true);
    k.cyl(0.7, 0.7, 0.16, C.metalDark, { x: 0, y: 3.92, z: cz }, 16);
    k.cyl(0.7, 0.7, 0.16, C.metalDark, { x: 0, y: 0.34, z: cz }, 16);
    for (let i = 0; i < 4; i++) {
      const a = i * (Math.PI / 2) + 0.4;
      k.box(0.07, 3.6, 0.07, '#bfe9e6', { x: Math.cos(a) * 0.6, y: 2.1, z: cz + Math.sin(a) * 0.6 });
    }
    fishShape(k, 0.1, 3.1, cz + 0.66, 0.6, '#f2b43c', { ry: 0.9 });
    fishShape(k, -0.1, 2.2, cz + 0.66, 0.55, '#e0705a', { ry: -0.5 });
    dish(k, -1.6, 0.3 + h + 0.16, hz - 1.0, 1.4);
    bunting(k, V(-2.3, 0.3 + h + 1.2, front), V(2.3, 0.3 + h + 1.2, front), 0.3);
  }
};

/**
 * The dragon shrine: the shrine house on a raised terrace at the back, and in front a paved
 * approach you walk along, in under the torii gate and up the steps.
 */
const shrine: Gen = (k, L, p, rng) => {
  k.with({ z: -1.2 }, () => foundation(k, 4.8, 2.4, C.stone));
  k.box(4.7, 0.04, 2.35, shade(C.stone, 1.08), { y: 0.02, z: 1.2 });
  for (let i = 0; i < 4; i++) k.box(1.0, 0.05, 0.42, C.stoneDark, { y: 0.03, z: 0.35 + i * 0.55 }); // flagstones up the middle
  // torii gate at the front of the approach
  const gz = 2.0;
  for (const s of [-1, 1]) k.cyl(0.16, 0.2, 2.6, '#c0392b', { x: s * 1.95, y: 1.34, z: gz }, 10);
  k.box(4.6, 0.18, 0.3, '#c0392b', { y: 2.72, z: gz });
  k.box(5.0, 0.2, 0.36, '#2b3033', { y: 2.94, z: gz, rx: -0.04 });
  k.box(0.9, 0.16, 0.24, '#c0392b', { y: 2.36, z: gz });
  for (const x of [-0.7, 0, 0.7]) k.box(0.1, 0.5, 0.1, p.trim, { x, y: 2.59, z: gz + 0.2 });
  // stone steps up onto the terrace
  for (let i = 0; i < 3; i++) k.box(2.6 - i * 0.2, 0.16, 0.3, C.stoneDark, { y: 0.34 + i * 0.16, z: -0.15 - i * 0.28 });
  const y0 = 0.82;
  k.box(2.9, y0 - 0.3, 1.7, C.stoneDark, { y: 0.3 + (y0 - 0.3) / 2, z: -1.6 }); // plinth under the house
  k.box(2.6, 1.3, 1.4, '#8a5a3c', { y: y0 + 0.65, z: -1.65 });
  k.box(2.8, 0.1, 1.6, C.woodDark, { y: y0 + 1.3, z: -1.65 });
  gableRoof(k, 0, y0 + 1.35, -1.65, 1.4, 2.6, 0.8, shade(p.accent, 0.55), { trim: '#c0392b', ry: Math.PI / 2, flare: true, over: 0.3 });
  for (const x of [-1.15, 1.15]) for (const z of [-2.3, -1.0]) k.cyl(0.08, 0.08, 1.3, '#c0392b', { x, y: y0 + 0.65, z }, 8); // vermilion posts
  k.box(2.7, 0.12, 0.08, '#c0392b', { y: y0 + 1.22, z: -0.93 }); // tie beam over the doorway
  k.box(1.1, 0.95, 0.06, '#2b3033', { y: y0 + 0.5, z: -0.93 });
  k.box(0.94, 0.8, 0.04, '#ffd98a', { y: y0 + 0.5, z: -0.9 }, true);
  // shimenawa rope with paper streamers across the doorway
  k.cyl(0.07, 0.07, 1.5, C.rope, { y: y0 + 1.1, z: -0.91, rz: Math.PI / 2 }, 8);
  for (let i = 0; i < 5; i++) k.box(0.12, 0.3, 0.02, p.trim, { x: -0.55 + i * 0.28, y: y0 + 0.92, z: -0.89 });
  // the dragon: a coiled serpent of tapering segments
  const dragon = (cx: number, cz: number, s: number, color: string) => {
    let prev = V(cx, 0.4, cz);
    for (let i = 1; i <= 9; i++) {
      const t = i / 9;
      const a = t * Math.PI * 2.4;
      const p2 = V(cx + Math.cos(a) * 0.7 * s * (1 - t * 0.35), 0.4 + t * 1.9 * s, cz + Math.sin(a) * 0.7 * s * (1 - t * 0.35));
      k.beam(prev, p2, (0.3 - t * 0.16) * s, i % 2 ? color : shade(color, 0.9));
      if (i % 3 === 0) k.cone(0.13 * s, 0.3 * s, '#f2d27a', { x: p2.x, y: p2.y + 0.1 * s, z: p2.z, rz: 0.4 }, 4);
      prev = p2;
    }
    k.sphere(0.24 * s, color, { x: prev.x, y: prev.y + 0.1 * s, z: prev.z, sz: 1.5 }, 10, 8);
    for (const sx of [-1, 1]) k.sphere(0.06 * s, '#ff8a3a', { x: prev.x + sx * 0.1 * s, y: prev.y + 0.18 * s, z: prev.z + 0.16 * s }, 6, 4, true);
    for (const sx of [-1, 1]) k.cone(0.07 * s, 0.26 * s, '#f2efe6', { x: prev.x + sx * 0.12 * s, y: prev.y + 0.3 * s, z: prev.z - 0.05 * s, rz: sx * 0.4 }, 4);
  };
  dragon(-1.95, -1.75, 0.75, '#3f7f93'); // on the terrace beside the house
  // offering bowl with pearls at the top of the steps
  k.cyl(0.42, 0.34, 0.26, C.stoneDark, { x: 1.75, y: 0.43, z: -0.45 }, 12);
  for (let i = 0; i < 3; i++) k.sphere(0.1, '#f6f2e2', { x: 1.75 + Math.cos(i * 2.1) * 0.15, y: 0.58, z: -0.45 + Math.sin(i * 2.1) * 0.15 }, 8, 6, true);
  // stone lanterns lining the approach, inside the gate
  for (const x of [-2.05, 2.05]) {
    k.box(0.5, 0.26, 0.5, C.stoneDark, { x, y: 0.17, z: 1.0 });
    k.box(0.36, 0.5, 0.36, C.stone, { x, y: 0.55, z: 1.0 });
    k.box(0.28, 0.36, 0.28, C.lit, { x, y: 0.57, z: 1.0 }, true);
    k.cone(0.34, 0.24, C.stoneDark, { x, y: 0.9, z: 1.0 }, 4);
  }
  if (L >= 2) {
    dragon(1.95, -1.75, 0.7, '#9b59c9');
    for (const x of [-1.1, 1.1]) paperLantern(k, x, 2.3, gz); // hung from the gate's top beam
    bush(k, 2.1, 0.3, -1.0, rng, 0.7, true);
  }
  if (L >= 3) {
    dragon(0, -1.6, 1.3, '#e0455f'); // the big one, rearing up behind the roof
    k.cyl(0.1, 0.12, 3.4, '#2b3033', { x: -2.2, y: 2.0, z: -0.3 }, 8);
    bunting(k, V(-2.2, 3.7, -0.3), V(1.95, 2.85, gz), 0.5);
    stringLights(k, V(-1.95, 2.79, gz), V(1.95, 2.79, gz), 0.3);
  }
};

const CORALS = ['#ff7f6e', '#f2a65a', '#c36fd9', '#ffd166', '#ef6f8f', '#7fd6c2'];

/** One coral head: branching antler, brain dome, sea fan or a clump of tubes. */
function coral(k: Kit, x: number, y: number, z: number, rng: Rng, s = 1) {
  const color = CORALS[Math.floor(rng() * CORALS.length)];
  const kind = Math.floor(rng() * 4);
  if (kind === 0) {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + rng(), lean = 0.3 + rng() * 0.4, len = (0.3 + rng() * 0.25) * s;
      const tip = V(x + Math.cos(a) * Math.sin(lean) * len, y + Math.cos(lean) * len, z + Math.sin(a) * Math.sin(lean) * len);
      k.beam(V(x, y, z), tip, 0.07 * s, color);
      k.sphere(0.045 * s, shade(color, 1.2), { x: tip.x, y: tip.y, z: tip.z }, 5, 4);
    }
  } else if (kind === 1) {
    k.sphere(0.24 * s, color, { x, y: y + 0.06 * s, z, sy: 0.7 }, 10, 7);
    for (let i = 0; i < 3; i++) k.add(new THREE.TorusGeometry((0.08 + i * 0.06) * s, 0.018 * s, 4, 14), shade(color, 0.75), { x, y: y + 0.2 * s - i * 0.035 * s, z, rx: Math.PI / 2 });
  } else if (kind === 2) {
    k.add(new THREE.CircleGeometry(0.32 * s, 9, 0, Math.PI), color, { x, y: y + 0.02, z, ry: rng() * Math.PI });
    k.add(new THREE.CircleGeometry(0.32 * s, 9, 0, Math.PI), color, { x, y: y + 0.02, z, ry: rng() * Math.PI + Math.PI });
  } else {
    for (let i = 0; i < 4; i++) {
      const h = (0.18 + rng() * 0.22) * s;
      k.cyl(0.05 * s, 0.06 * s, h, color, { x: x + (rng() - 0.5) * 0.22 * s, y: y + h / 2, z: z + (rng() - 0.5) * 0.22 * s }, 7);
    }
  }
}

/** A raised stone basin of glowing water with corals growing in it. Returns the water height. */
function coralPool(k: Kit, x: number, z: number, w: number, d: number, rng: Rng, n: number) {
  const y = 0.3, h = 0.62;
  for (const s of [-1, 1]) {
    k.box(w, h, 0.18, C.stoneDark, { x, y: y + h / 2, z: z + s * (d / 2 - 0.09) });
    k.box(0.18, h, d - 0.36, C.stoneDark, { x: x + s * (w / 2 - 0.09), y: y + h / 2, z });
    k.box(w + 0.06, 0.07, 0.24, C.stone, { x, y: y + h + 0.03, z: z + s * (d / 2 - 0.09) }); // coping
    k.box(0.24, 0.07, d - 0.36, C.stone, { x: x + s * (w / 2 - 0.09), y: y + h + 0.03, z });
  }
  const water = y + h - 0.1;
  k.box(w - 0.36, 0.04, d - 0.36, '#4fd1c5', { x, y: water, z }, true);
  for (let i = 0; i < n; i++) coral(k, x + (rng() - 0.5) * (w - 0.7), water, z + (rng() - 0.5) * (d - 0.7), rng, 0.8 + rng() * 0.5);
  return water;
}

/**
 * The coral nursery: coral frags grown in glowing basins and planted out on the reef under the
 * base, which brings the rarer fish in close. Grows a frag table, grow lights, a lab shed with a
 * hipped roof, a davit that lowers frames of coral, and a giant brain coral.
 */
const nursery: Gen = (k, L, p, rng) => {
  foundation(k, 4.8, 4.8, C.stone);
  k.box(4.6, 0.03, 4.6, shade(C.stone, 1.05), { y: 0.315 });
  const water = coralPool(k, -0.8, 1.2, 2.9, 2.1, rng, 5 + L);
  // a frag table: trays of baby corals on a slatted bench, under a striped shade
  k.with({ x: 1.55, z: 1.25 }, () => {
    k.box(1.2, 0.08, 0.8, C.woodLight, { y: 1.05 });
    for (const [x, z] of [[-0.52, -0.32], [0.52, -0.32], [-0.52, 0.32], [0.52, 0.32]]) k.box(0.07, 0.75, 0.07, C.woodDark, { x, y: 0.67, z });
    for (let i = 0; i < 2; i++) {
      k.box(0.5, 0.06, 0.6, '#3f9dc4', { x: -0.28 + i * 0.56, y: 1.12 }, true);
      for (let j = 0; j < 4; j++) coral(k, -0.4 + i * 0.56 + (j % 2) * 0.22, 1.15, -0.15 + Math.floor(j / 2) * 0.3, rng, 0.3);
    }
    for (const x of [-0.55, 0.55]) k.box(0.05, 0.9, 0.05, C.white, { x, y: 1.5, z: -0.38 });
    for (let i = 0; i < 4; i++) k.box(0.3, 0.03, 0.8, i % 2 ? p.trim : p.accent, { x: -0.45 + i * 0.3, y: 1.98, z: -0.02, rx: 0.25 });
  });
  // the bubbler: a pump with an air line running into the pool
  k.box(0.4, 0.35, 0.3, C.metalDark, { x: 0.25, y: 0.48, z: -0.15 });
  k.cyl(0.08, 0.08, 0.08, '#7cf0c8', { x: 0.25, y: 0.69, z: -0.15 }, 8, true);
  k.beam(V(0.25, 0.6, 0.0), V(0.2, 0.97, 0.35), 0.04, C.dark);
  for (let i = 0; i < 5; i++) k.sphere(0.04 + rng() * 0.03, '#dff8f4', { x: 0.2 - rng() * 0.6, y: water + 0.04, z: 0.5 + rng() * 0.5 }, 5, 4, true);
  // a sign on a post: the nursery's fish
  k.cyl(0.04, 0.04, 1.5, C.woodDark, { x: 2.1, y: 1.05, z: 2.15 }, 6);
  k.box(0.8, 0.45, 0.06, C.white, { x: 2.1, y: 1.6, z: 2.2 });
  fishShape(k, 2.1, 1.6, 2.25, 0.5, p.accent);
  coral(k, 1.85, 1.6, 2.25, rng, 0.25);
  if (L >= 2) {
    // grow lights on a gantry over the pool, and a round basin of new frags behind
    for (const x of [-2.15, 0.55]) k.box(0.1, 2.0, 0.1, C.dark, { x, y: 1.3, z: 0.3 });
    k.box(2.9, 0.1, 0.1, C.dark, { x: -0.8, y: 2.3, z: 0.3 });
    for (let i = 0; i < 3; i++) {
      const x = -1.75 + i * 0.95;
      k.beam(V(x, 2.25, 0.3), V(x, 2.0, 0.75), 0.03, C.dark);
      k.box(0.55, 0.08, 0.22, C.dark, { x, y: 1.98, z: 0.8 });
      k.box(0.48, 0.03, 0.16, '#d9c8ff', { x, y: 1.93, z: 0.8 }, true);
    }
    k.cyl(0.78, 0.82, 0.55, C.stoneDark, { x: -1.4, y: 0.58, z: -1.3 }, 18);
    k.cyl(0.84, 0.84, 0.06, C.stone, { x: -1.4, y: 0.87, z: -1.3 }, 18);
    k.cyl(0.66, 0.66, 0.03, '#5fd6c9', { x: -1.4, y: 0.82, z: -1.3 }, 18, true);
    for (let i = 0; i < 4; i++) coral(k, -1.4 + Math.cos(i * 1.6) * 0.35, 0.82, -1.3 + Math.sin(i * 1.6) * 0.35, rng, 0.6);
  }
  if (L >= 3) {
    // the lab: a small shed under a hipped tile roof, lit inside, with tanks along the wall
    const top = block(k, 1.1, 0.3, -1.3, 2.0, 1.6, 1.6, p.wall2, rng, { lit: 0.6, trim: p.trim, accent: p.accent, door: -0.3, parapet: false });
    hipRoof(k, 1.1, top - 0.02, -1.3, 2.0, 1.6, 0.75, shade(p.accent, 0.7), p.trim);
    k.cyl(0.06, 0.06, 0.5, C.metal, { x: 1.6, y: top + 0.7, z: -1.3 }, 6); // vent stack
    k.cone(0.12, 0.12, C.metal, { x: 1.6, y: top + 0.98, z: -1.3 }, 8);
  }
  if (L >= 4) {
    // a davit swung over the pool, lowering a frame of coral into the water
    k.cyl(0.1, 0.12, 2.6, '#e8b84a', { x: 0.75, y: 1.6, z: 2.15 }, 10);
    const tip = V(-0.6, 2.75, 1.4);
    k.beam(V(0.75, 2.85, 2.15), tip, 0.1, '#e8b84a');
    k.beam(V(0.75, 2.0, 2.15), V(0.0, 2.75, 1.75), 0.06, '#e8b84a');
    k.cyl(0.12, 0.12, 0.2, C.metalDark, { x: 0.75, y: 1.3, z: 2.0, rx: Math.PI / 2 }, 10); // winch drum
    k.beam(tip, V(-0.6, water + 0.55, 1.4), 0.025, C.rope);
    k.box(0.7, 0.05, 0.5, C.metal, { x: -0.6, y: water + 0.5, z: 1.4 });
    for (const [x, z] of [[-0.9, 1.2], [-0.3, 1.2], [-0.9, 1.6], [-0.3, 1.6]]) k.beam(V(-0.6, water + 0.55, 1.4), V(x, water + 0.5, z), 0.02, C.rope);
    for (let i = 0; i < 3; i++) coral(k, -0.82 + i * 0.22, water + 0.52, 1.4, rng, 0.35);
    stringLights(k, V(-2.15, 2.3, 0.3), V(2.15, 1.98, 1.25), 0.3);
    for (const x of [-1.9, -1.2]) {
      k.sphere(0.16, x < -1.5 ? '#e0503f' : p.accent, { x, y: 0.5, z: -0.2 }, 8, 6); // marker buoys waiting to go out
      k.cyl(0.03, 0.03, 0.3, C.dark, { x, y: 0.72, z: -0.2 }, 5);
    }
  }
  if (L >= 5) {
    // the showpiece: a giant brain coral in the pool, and a giant clam with its pearl on show
    k.sphere(0.55, '#f2a65a', { x: -1.5, y: water + 0.1, z: 1.35, sy: 0.65 }, 14, 10);
    for (let i = 0; i < 5; i++) k.add(new THREE.TorusGeometry(0.1 + i * 0.09, 0.025, 4, 18), '#c97a3a', { x: -1.5, y: water + 0.43 - i * 0.05, z: 1.35, rx: Math.PI / 2 });
    k.add(new THREE.SphereGeometry(0.42, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), '#8aa6ae', { x: 2.0, y: 0.33, z: -0.15, rx: Math.PI });
    k.add(new THREE.SphereGeometry(0.42, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), '#9fb8c0', { x: 2.0, y: 0.38, z: -0.3, rx: -0.6 });
    k.sphere(0.12, '#fbf7ee', { x: 2.0, y: 0.43, z: -0.05 }, 10, 8, true);
    for (const [x, z] of [[-2.2, 2.2], [2.2, -2.2]]) lanternPost(k, x, 0.3, z, 1.9);
    bunting(k, V(-2.15, 2.3, 0.3), V(0.75, 2.85, 2.15), 0.4);
  }
};

// ---------------------------------------------------------------- 1×1 structures
function bed(k: Kit, crop?: CropState) {
  k.box(2.0, 0.42, 2.0, C.wood, { y: 0.21 });
  for (const s of [-1, 1]) {
    k.box(2.08, 0.1, 0.12, C.woodDark, { y: 0.42, z: s * 0.96 });
    k.box(0.12, 0.1, 2.08, C.woodDark, { y: 0.42, x: s * 0.96 });
  }
  const wet = !!crop && crop.wet > 0;
  k.box(1.8, 0.06, 1.8, wet ? '#4a3526' : '#7a5b3e', { y: 0.43 });
  for (let r = -1; r <= 1; r++) k.box(1.7, 0.05, 0.22, wet ? '#553d2b' : '#8a6a48', { y: 0.47, z: r * 0.55 });
  if (!crop) return;
  const def = CROP_BY_ID[crop.id];
  const stage = crop.growth >= 1 ? 3 : Math.min(2, Math.floor(crop.growth * 3));
  for (const [x, z] of [[-0.5, -0.55], [0.5, -0.55], [-0.5, 0.55], [0.5, 0.55], [0, 0]]) {
    k.with({ x, y: 0.5, z }, () => {
      if (stage === 0) {
        for (const a of [0, 2.1, 4.2]) k.box(0.05, 0.02, 0.16, def.leaf, { x: Math.sin(a) * 0.06, y: 0.06, z: Math.cos(a) * 0.06, ry: a, rx: -0.5 });
        k.cyl(0.015, 0.015, 0.12, def.leaf, { y: 0.03 }, 4);
        return;
      }
      const s = stage === 1 ? 0.55 : 1;
      for (let i = 0; i < 5; i++) {
        const a = i * 1.26;
        k.box(0.1 * s, 0.03, 0.34 * s, def.leaf, { x: Math.sin(a) * 0.12 * s, y: 0.12 * s, z: Math.cos(a) * 0.12 * s, ry: a, rx: -0.7 });
      }
      if (stage < 3) return;
      switch (def.shape) {
        case 'root': k.sphere(0.13, def.color, { y: 0.06, sy: 0.9 }, 8, 6); break;
        case 'round': for (const a of [0, 2.1, 4.2]) k.sphere(0.09, def.color, { x: Math.sin(a) * 0.12, y: 0.28, z: Math.cos(a) * 0.12 }, 8, 6); break;
        case 'long': for (const a of [0, 3.1]) k.sphere(0.08, def.color, { x: Math.sin(a) * 0.12, y: 0.2, z: Math.cos(a) * 0.12, sy: 2.2, rz: 0.4 }, 8, 6); break;
        case 'leafy': k.sphere(0.2, def.color, { y: 0.2, sy: 0.85 }, 10, 8); break;
        case 'big': k.sphere(0.26, def.color, { y: 0.22, sy: 0.75 }, 12, 8); k.cyl(0.03, 0.03, 0.1, '#6b4a2b', { y: 0.44 }, 5); break;
      }
    });
  }
}

function collector(k: Kit, L: number, p: Palette) {
  for (const [x, z] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) k.box(0.08, 1.2, 0.08, C.metalDark, { x, y: 0.6, z });
  k.cyl(0.7, 0.7, 0.9 + L * 0.2, '#4f8fb0', { y: 1.2 + L * 0.1 }, 14);
  k.cyl(0.72, 0.72, 0.06, C.metal, { y: 0.8 }, 14);
  k.cyl(0.72, 0.72, 0.06, C.metal, { y: 1.65 + L * 0.2 }, 14);
  // funnel tarp catching rain
  k.cone(1.05, 0.5, p.accent, { y: 1.9 + L * 0.2, rx: Math.PI }, 8); // its tip sits on the tank
  k.cyl(0.05, 0.05, 0.3, C.metal, { x: 0.55, y: 0.35, z: 0.5 }, 6);
  k.cyl(0.18, 0.2, 0.3, C.metal, { x: 0.8, y: 0.15, z: 0.7 }, 8);
}

function net(k: Kit, L: number) {
  k.box(2.0, 0.12, 0.6, C.wood, { y: 0.06, z: 0.7 });
  for (const x of [-0.9, 0.9]) {
    k.box(0.1, 1.6, 0.1, C.woodDark, { x, y: 0.8, z: 0.9 });
    k.beam(V(x, 1.5, 0.9), V(x * 1.1, -0.2, 2.2 + L * 0.3), 0.07, C.woodDark);
  }
  // net mesh: a grid of thin ropes hanging over the edge
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    k.beam(V(-1 + t * 2, 1.45, 0.95), V(-1.1 + t * 2.2, -0.2, 2.2 + L * 0.3), 0.025, C.rope);
  }
  for (let r = 1; r <= 4; r++) {
    const t = r / 5;
    k.beam(V(-1 - t * 0.1, 1.45 - t * 1.65, 0.95 + t * (1.25 + L * 0.3)), V(1 + t * 0.1, 1.45 - t * 1.65, 0.95 + t * (1.25 + L * 0.3)), 0.025, C.rope);
  }
  for (const x of [-0.6, 0, 0.6]) k.sphere(0.09, '#e0503f', { x, y: 1.5, z: 0.95 }, 6, 5);
}

function lantern(k: Kit) {
  k.box(0.5, 0.2, 0.5, C.concrete, { y: 0.1 });
  k.cyl(0.05, 0.07, 2.4, C.dark, { y: 1.2 }, 6);
  k.box(0.9, 0.05, 0.05, C.dark, { y: 2.3 });
  for (const s of [-1, 1]) paperLantern(k, s * 0.38, 2.0, 0, 0.9);
  k.box(0.3, 0.36, 0.3, C.dark, { y: 2.55 });
  k.box(0.22, 0.28, 0.22, C.lit, { y: 2.55 }, true);
  k.cone(0.24, 0.18, C.dark, { y: 2.82 }, 4);
}

/** Paper lanterns hanging from a rod bracketed off a wall at `wallZ`, so none of them float. */
function lanternLine(k: Kit, xs: number[], y: number, z: number, wallZ: number) {
  const rod = y + 0.33;
  const x0 = Math.min(...xs) - 0.25, x1 = Math.max(...xs) + 0.25;
  k.beam(V(x0, rod, z), V(x1, rod, z), 0.04, C.dark);
  for (const x of [x0, x1]) k.beam(V(x, rod, wallZ), V(x, rod, z), 0.04, C.dark);
  for (const x of xs) paperLantern(k, x, y, z);
}

/** Round red paper lantern (glowing), like the reference pier's. */
export function paperLantern(k: Kit, x: number, y: number, z: number, s = 1) {
  k.cyl(0.02, 0.02, 0.18 * s, C.dark, { x, y: y + 0.24 * s, z }, 4);
  k.sphere(0.17 * s, '#e8483a', { x, y, z, sy: 1.15 }, 10, 8, true);
  k.cyl(0.08 * s, 0.08 * s, 0.05 * s, C.dark, { x, y: y + 0.19 * s, z }, 8);
  k.cyl(0.08 * s, 0.08 * s, 0.05 * s, C.dark, { x, y: y - 0.19 * s, z }, 8);
}

/** Lattice radio mast (reference: the tall steel tower beside the pier). */
export function latticeTower(k: Kit, x: number, y: number, z: number, h: number, color = C.dark, w0 = 0.7) {
  const w1 = w0 * 0.43;
  const corners = (t: number) => {
    const w = w0 + (w1 - w0) * t;
    return [[-w, -w], [w, -w], [w, w], [-w, w]].map(([a, b]) => V(x + a / 2, y + h * t, z + b / 2));
  };
  const seg = Math.max(3, Math.round(h / 1.1));
  for (let i = 0; i < seg; i++) {
    const a = corners(i / seg), b = corners((i + 1) / seg);
    for (let c = 0; c < 4; c++) {
      k.beam(a[c], b[c], 0.05, color);
      k.beam(b[c], b[(c + 1) % 4], 0.03, color);
      k.beam(a[c], b[(c + 1) % 4], 0.025, color);
    }
  }
  return V(x, y + h, z);
}

function workbench(k: Kit) {
  k.box(1.7, 0.12, 0.9, C.woodLight, { y: 0.92 });
  for (const [x, z] of [[-0.75, -0.35], [0.75, -0.35], [-0.75, 0.35], [0.75, 0.35]]) k.box(0.1, 0.9, 0.1, C.woodDark, { x, y: 0.45, z });
  k.box(1.5, 0.06, 0.7, C.wood, { y: 0.3 });
  k.box(1.6, 0.8, 0.06, C.woodDark, { y: 1.35, z: -0.42 }); // pegboard
  for (const [x, y] of [[-0.5, 1.5], [-0.1, 1.45], [0.35, 1.52]]) k.box(0.05, 0.36, 0.04, C.metal, { x, y, z: -0.37, rz: 0.3 });
  k.box(0.35, 0.12, 0.2, '#e0503f', { x: 0.55, y: 1.04, z: 0.1 }); // toolbox
  k.cyl(0.08, 0.08, 0.3, C.metalDark, { x: -0.5, y: 1.03, z: 0.15, rz: Math.PI / 2 }, 8); // vice
  k.box(0.5, 0.03, 0.3, '#e9e2cf', { x: -0.05, y: 0.99, z: 0.05, ry: 0.2 }); // blueprint
  crate(k, 0.6, 0, 0.75, 0.35, 0.3);
}

function smelter(k: Kit, L: number, out: BuildOut) {
  const h = L === 1 ? 1.4 : 1.8;
  k.box(1.5, 0.2, 1.5, C.stoneDark, { y: 0.1 });
  k.cyl(0.62, 0.72, h, C.brick, { y: 0.2 + h / 2 }, 14);
  k.cyl(0.66, 0.66, 0.1, shade(C.brick, 0.75), { y: 0.2 + h * 0.66 }, 14);
  k.box(0.46, 0.36, 0.1, C.dark, { y: 0.55, z: 0.66 });
  k.box(0.36, 0.26, 0.06, '#ff8a3a', { y: 0.55, z: 0.7 }, true); // furnace mouth glow
  k.cyl(0.18, 0.22, 0.9, C.metalDark, { y: 0.2 + h + 0.45 }, 10);
  k.cyl(0.24, 0.24, 0.08, C.dark, { y: 0.2 + h + 0.92 }, 10);
  out.smoke.push(V(0, 0.2 + h + 1.0, 0));
  k.box(0.5, 0.08, 0.3, C.metal, { x: 0.8, y: 0.55, z: 0.3 }); // ingot tray
  for (let i = 0; i < 3; i++) k.box(0.13, 0.06, 0.24, '#c9ccd1', { x: 0.66 + i * 0.14, y: 0.62, z: 0.3 });
  for (let i = 0; i < 4; i++) k.cyl(0.07, 0.07, 0.6, i % 2 ? C.wood : C.woodDark, { x: -0.85, y: 0.3 + (i % 2) * 0.13, z: 0.3 - Math.floor(i / 2) * 0.16, rx: Math.PI / 2 }, 6);
}

function sprinkler(k: Kit, L: number) {
  k.box(0.8, 0.12, 0.8, C.concrete, { y: 0.06 });
  k.cyl(0.05, 0.05, 1.1, C.metal, { y: 0.65 }, 8);
  k.cyl(0.18, 0.12, 0.14, C.metalDark, { y: 1.25 }, 10);
  for (let a = 0; a < 3; a++) {
    const r = a * 2.09;
    k.beam(V(0, 1.28, 0), V(Math.cos(r) * (0.35 + L * 0.1), 1.3, Math.sin(r) * (0.35 + L * 0.1)), 0.035, C.metal);
    k.sphere(0.04, '#4f8fb0', { x: Math.cos(r) * (0.35 + L * 0.1), y: 1.3, z: Math.sin(r) * (0.35 + L * 0.1) }, 6, 4);
  }
  k.cyl(0.035, 0.035, 0.9, '#3f7f93', { x: 0.3, y: 0.12, z: 0.1, rz: Math.PI / 2 }, 6); // hose
}

/** A feed hopper on legs: crops go in the top, a pipe carries the pellets off toward the tanks. */
function feeder(k: Kit, L: number, p: Palette) {
  k.box(0.8, 0.12, 0.8, C.concrete, { y: 0.06 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(0.07, 0.75, 0.07, C.metalDark, { x: sx * 0.26, y: 0.47, z: sz * 0.26 });
  k.cone(0.34, 0.42, C.metal, { y: 0.98, rx: Math.PI }, 10); // the funnel, point down
  k.cyl(0.36, 0.36, 0.42 + 0.12 * L, p.accent, { y: 1.4 + 0.06 * L }, 12);
  k.cyl(0.39, 0.39, 0.06, C.metalDark, { y: 1.62 + 0.12 * L }, 12);
  // a heap of produce in the hopper
  for (let i = 0; i < 4; i++) k.sphere(0.1, ['#e0506a', '#f08a2c', '#a5d36b', '#f09a2a'][i], { x: Math.cos(i * 1.6) * 0.15, y: 1.66 + 0.12 * L, z: Math.sin(i * 1.6) * 0.15 }, 6, 4);
  k.beam(V(0, 0.82, 0), V(0.38, 0.3, 0.2), 0.05, '#3f7f93'); // feed pipe
  k.box(0.22, 0.18, 0.05, '#f2e6c8', { x: 0, y: 1.3, z: 0.37 }); // label
  fishShape(k, 0, 1.3, 0.4, 0.16, '#3f7f93');
}

/** A little rail-mounted picker with a basket and a seed drum. */
function harvester(k: Kit, L: number) {
  k.box(0.8, 0.12, 0.8, C.concrete, { y: 0.06 });
  k.box(0.56, 0.32, 0.46, '#d8a23a', { y: 0.32 }); // body
  k.box(0.5, 0.06, 0.4, C.metalDark, { y: 0.51 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.cyl(0.07, 0.07, 0.05, C.dark, { x: sx * 0.24, y: 0.15, z: sz * 0.18, rz: Math.PI / 2 }, 8);
  k.cyl(0.03, 0.03, 0.5 + 0.12 * L, C.metal, { x: -0.15, y: 0.8 + 0.06 * L }, 6); // mast
  k.beam(V(-0.15, 1.05 + 0.12 * L, 0), V(0.32 + 0.06 * L, 0.85 + 0.1 * L, 0.1), 0.03, C.metal); // picking arm
  k.sphere(0.06, '#e0392f', { x: 0.32 + 0.06 * L, y: 0.8 + 0.1 * L, z: 0.1 }, 6, 4);
  k.box(0.3, 0.16, 0.24, C.wood, { x: 0.12, y: 0.62, z: 0 }); // basket
  for (let i = 0; i < 3; i++) k.sphere(0.06, ['#e0506a', '#f08a2c', '#a5d36b'][i], { x: 0.06 + i * 0.07, y: 0.72, z: 0 }, 6, 4);
  k.cyl(0.1, 0.1, 0.2, '#6fb34f', { x: -0.17, y: 0.62, z: 0.1, rz: Math.PI / 2 }, 8); // seed drum
}

const GENS: Record<Exclude<StructType, 'bed' | 'collector' | 'net' | 'lantern' | 'workbench' | 'smelter' | 'sprinkler' | 'feeder' | 'harvester'>, Gen> =
  { house, market, bait, smoke, boathouse, lighthouse, garden, tackle, aquarium, shrine, nursery };

export function buildStructure(type: StructType, level: number, pal: number, seedKey: string, crop?: CropState): { group: THREE.Group; out: BuildOut } {
  const k = new Kit();
  const rng = mulberry32(hashString(seedKey) ^ (level * 7919));
  const out: BuildOut = { smoke: [] };
  const p = PALETTES[pal % PALETTES.length];
  if (type === 'bed') bed(k, crop);
  else if (type === 'collector') collector(k, level, p);
  else if (type === 'net') net(k, level);
  else if (type === 'lantern') lantern(k);
  else if (type === 'workbench') workbench(k);
  else if (type === 'smelter') smelter(k, level, out);
  else if (type === 'sprinkler') sprinkler(k, level);
  else if (type === 'feeder') feeder(k, level, p);
  else if (type === 'harvester') harvester(k, level);
  else GENS[type](k, level, p, rng, out);
  return { group: k.build(), out };
}

