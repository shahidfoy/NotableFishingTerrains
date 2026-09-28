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
  lifeRing, palm, railing, rectRailing, stringLights, waterTank, windowsFace,
} from './props';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
void bush;

export interface BuildOut {
  smoke: THREE.Vector3[]; // local chimney tops
  beamY?: number; // lighthouse lamp height
}

type Gen = (k: Kit, L: number, p: Palette, rng: Rng, out: BuildOut) => void;

const house: Gen = (k, L, p, rng) => {
  const wide = L >= 4;
  k.with({ x: wide ? -0.4 : 0 }, () => foundation(k, wide ? 5.6 : 4.8, 4.6));
  const y0 = 0.3;
  const top1 = block(k, 0, y0, 0.1, 3.2, 2.3, 2.9, p.wall, rng, { lit: 0.25, door: -0.7, trim: p.trim });
  k.box(1.3, 0.07, 0.7, p.accent, { x: -0.7, y: y0 + 1.62, z: 1.85, rx: 0.28 }); // door awning
  crate(k, 1.75, y0, 1.95, 0.5);
  crate(k, 1.2, y0, 2.05, 0.38, 0.4);
  barrel(k, -1.95, y0, 1.7, p.accent);
  acUnit(k, 1.6, y0 + 1.3, 0.6, Math.PI / 2);
  k.box(0.9, 0.5, 0.05, C.white, { x: 0.8, y: y0 + 1.95, z: 1.6 }); // little sign
  fishShape(k, 0.8, y0 + 1.95, 1.64, 0.55, p.accent);
  if (L === 1) antenna(k, 1.0, top1, -0.7, 1.4);

  let top2 = top1;
  if (L >= 2) {
    top2 = block(k, 0.35, top1, -0.2, 2.5, 2.0, 2.3, p.wall2, rng, { lit: 0.35, trim: p.trim });
    ladder(k, -1.72, y0, top1 + 0.4, 1.0, Math.PI / 2);
    railing(k, [[-1.6, 1.55], [1.6, 1.55], [1.6, 1.0]], top1, p.trim);
    acUnit(k, -0.9, top2 - 1.0, -1.35, Math.PI);
    if (L === 2) antenna(k, 1.1, top2, -0.9, 1.6);
    for (const x of [-1.3, -0.1, 1.1]) paperLantern(k, x, y0 + 1.95, 1.9);
    k.box(2.0, 0.5, 0.08, C.woodDark, { x: 0.5, y: top1 - 0.55, z: 1.6 });
    k.box(1.8, 0.34, 0.05, '#ffd98a', { x: 0.5, y: top1 - 0.55, z: 1.65 }, true);
  }
  if (L >= 3) {
    rectRailing(k, 0.35, -0.2, 2.5, 2.3, top2, p.trim);
    waterTank(k, -0.3, top2, -0.7, shade(p.accent, 1.05));
    const mast = antenna(k, 1.2, top2, -1.0, 2.3);
    stringLights(k, mast.clone().add(V(0, -0.4, 0)), V(-1.6, top1 + 0.5, 1.55), 0.5);
    stringLights(k, mast.clone().add(V(0, -0.6, 0)), V(1.6, top1 + 0.5, 1.55), 0.4);
  }
  if (L >= 4) {
    const aTop = block(k, -2.2, y0, 0.3, 1.3, 3.8, 2.2, p.accent, rng, { lit: 0.4, trim: p.trim });
    k.box(1.5, 0.1, 0.8, C.concrete, { x: -2.2, y: y0 + 2.4, z: 1.75 }); // balcony
    railing(k, [[-2.9, 1.4], [-2.9, 2.15], [-1.5, 2.15]], y0 + 2.45, p.trim);
    dish(k, -2.2, aTop, 0.3, 0.6);
    acUnit(k, -2.85, y0 + 1.1, 0.8, -Math.PI / 2);
  }
  if (L >= 5) {
    const t3 = block(k, 0.4, top2, -0.35, 1.7, 1.9, 1.6, p.wall, rng, { lit: 0.5, trim: p.trim });
    antenna(k, 0.2, t3, -0.3, 2.2);
    const mast = latticeTower(k, 1.9, top1, -1.6, t3 + 2.6 - top1);
    bunting(k, mast, V(-0.9, top2 + 0.5, 0.95), 0.6);
    bunting(k, mast, V(-1.6, top1 + 0.6, 1.55), 0.8);
    k.box(1.8, 0.55, 0.08, C.dark, { x: 0.35, y: top2 - 0.45, z: 0.97 });
    k.box(1.6, 0.36, 0.05, '#ff8fb0', { x: 0.35, y: top2 - 0.45, z: 1.02 }, true);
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
    crate(k, 1.25, y, 0.2, 0.42, 0.2);
  });
}

const market: Gen = (k, L, p, rng) => {
  foundation(k, 5.2, 5, C.stone);
  stall(k, -1.1, 1.0, p, rng);
  if (L >= 2) stall(k, 1.25, 1.0, p, rng);
  if (L >= 3) {
    const t = block(k, 0, 0.3, -1.45, 4.4, 2.3, 1.7, p.wall, rng, { lit: 0.35, trim: p.trim, door: 1.2 });
    k.box(2.6, 0.7, 0.1, p.accent, { y: t + 0.4, z: -0.7 });
    k.box(2.2, 0.35, 0.05, C.white, { y: t + 0.4, z: -0.63 });
    fishShape(k, 0, t + 0.4, -0.58, 0.8, p.accent);
  } else {
    crate(k, -1.5, 0.3, -1.3, 0.5);
    crate(k, -0.9, 0.3, -1.5, 0.45, 0.5);
    barrel(k, 1.5, 0.3, -1.3, '#4aa3c7');
  }
  if (L >= 4) {
    for (const x of [-2.4, 2.4]) k.box(0.1, 2.8, 0.1, C.woodDark, { x, y: 0.3 + 1.4, z: 2.3 });
    stringLights(k, V(-2.4, 3.05, 2.3), V(2.4, 3.05, 2.3), 0.35);
    stringLights(k, V(-2.4, 3.05, 2.3), V(-1.8, 2.8, -0.6), 0.25);
    stringLights(k, V(2.4, 3.05, 2.3), V(1.8, 2.8, -0.6), 0.25);
  }
  if (L >= 5) {
    k.cyl(0.04, 0.04, 2.1, C.white, { x: 0.1, y: 1.35, z: 2.1 }, 6);
    k.cone(1.0, 0.45, p.accent, { x: 0.1, y: 2.45, z: 2.1 }, 8);
    k.box(0.9, 0.05, 0.9, C.wood, { x: 0.1, y: 1.05, z: 2.1 });
    const t = 0.3 + 2.3 + 0.14;
    bunting(k, V(-2.2, t + 0.9, -0.6), V(2.2, t + 0.9, -0.6), 0.3);
    for (const x of [-2.2, 2.2]) k.box(0.06, 0.9, 0.06, C.white, { x, y: t + 0.45, z: -0.6 });
  }
};

const bait: Gen = (k, L, p, rng) => {
  foundation(k, 4.6, 4.4);
  const top = block(k, -0.2, 0.3, -0.3, 2.8, 2.2, 2.4, p.wall, rng, { lit: 0.35, trim: p.trim, door: 0.5 });
  fishShape(k, -0.2, top + 0.55, -0.3, 2.2, p.accent, { rz: 0.15 }); // rooftop fish sign
  k.box(0.08, 0.5, 0.08, C.metal, { x: -0.2, y: top + 0.2, z: -0.3 });
  const tanks = L >= 2 ? 3 : 2;
  for (let i = 0; i < tanks; i++) {
    k.cyl(0.3, 0.3, 0.8, '#8fd6d0', { x: 1.6, y: 0.7, z: 1.4 - i * 0.7 }, 10);
    k.cyl(0.32, 0.32, 0.06, C.metalDark, { x: 1.6, y: 1.12, z: 1.4 - i * 0.7 }, 10);
  }
  if (L >= 2) {
    k.box(1.2, 0.08, 0.4, C.wood, { x: -1.0, y: 0.75, z: 1.55 });
    for (const x of [-1.5, -0.5]) k.box(0.08, 0.45, 0.35, C.woodDark, { x, y: 0.52, z: 1.55 });
  }
  let t2 = top;
  if (L >= 3) {
    t2 = block(k, -0.5, top, -0.6, 1.9, 1.7, 1.6, p.wall2, rng, { lit: 0.4, trim: p.trim });
    railing(k, [[-1.6, 0.9], [1.2, 0.9], [1.2, -1.5]], top, p.trim);
    antenna(k, -1.0, t2, -1.0, 1.5);
  }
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
    bunting(k, V(-1.0, t2 + 1.4, -1.0), V(1.2, top + 0.5, -1.5), 0.3);
  }
};

const smoke: Gen = (k, L, p, rng, out) => {
  foundation(k, 4.8, 4.6);
  const bx = -0.3, bz = -0.4, w = 3.0, d = 2.6, h = 2.0;
  k.box(w, h, d, C.brick, { x: bx, y: 0.3 + h / 2, z: bz });
  windowsFace(k, bx, 0.3 + h / 2, bz + d / 2, w, h, 0, rng, 0.6, p.trim, 0.6);
  k.box(0.8, 1.35, 0.06, C.woodDark, { x: bx + 0.6, y: 0.3 + 0.67, z: bz + d / 2 + 0.03 });
  k.gable(d + 0.4, 1.0, w + 0.4, shade(p.accent, 0.75), { x: bx, y: 0.3 + h, z: bz, ry: Math.PI / 2 });
  const chimney = (x: number, z: number, hh: number) => {
    k.box(0.45, hh, 0.45, shade(C.brick, 0.85), { x, y: 0.3 + h + hh / 2, z });
    k.box(0.55, 0.1, 0.55, C.dark, { x, y: 0.3 + h + hh, z });
    out.smoke.push(V(x, 0.3 + h + hh + 0.1, z));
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
    k.box(1.3, 1.6, 1.8, p.wall, { x: 1.85, y: 1.1, z: -0.7 });
    k.box(1.5, 0.08, 2.0, p.accent, { x: 1.85, y: 1.95, z: -0.7, rz: -0.2 });
    crate(k, 1.7, 0.3, 0.6, 0.45);
  }
  if (L >= 5) {
    chimney(bx, bz - 1.0, 2.2);
    stringLights(k, V(-2.3, 2.0, 2.2), V(2.3, 2.0, 2.2), 0.3);
    for (const x of [-2.3, 2.3]) k.box(0.08, 1.7, 0.08, C.woodDark, { x, y: 1.15, z: 2.2 });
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
  k.gable(w + 0.4, 1.1, d + 0.3, shade(p.accent, 0.85), { y: 0.3 + h, z });
  k.box(w - 0.4, h - 0.5, 0.05, C.dark, { y: 0.3 + (h - 0.5) / 2, z: z + d / 2 - 0.3 });
  windowsFace(k, (w / 2) + 0.1, 0.3 + h / 2, z, d, h, Math.PI / 2, rng, 0.3, p.trim);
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
    k.with({ x: 0, z: -2.6 }, () => {
      block(k, 0, 0.3, 0, 2.4, 1.7, 0.6, p.wall2, rng, { lit: 0.4, trim: p.trim });
    });
    antenna(k, -1.2, 0.3 + h + 0.3, z - 1.2, 1.4);
  }
  if (L >= 5) {
    bunting(k, V(-w / 2, 0.3 + h + 1.0, z), V(2.2, 3.7, 1.6), 0.4);
    stringLights(k, V(-w / 2, 0.3 + h, z + d / 2), V(w / 2, 0.3 + h, z + d / 2), 0.3);
  }
};

const lighthouse: Gen = (k, L, p, rng) => {
  foundation(k, 4.6, 4.6, C.concrete);
  const t = block(k, -1.0, 0.3, 0.9, 2.2, 1.8, 2.0, p.wall, rng, { lit: 0.5, trim: p.trim, door: 0.3 });
  dish(k, -1.4, t, 0.6, 0.8);
  acUnit(k, 0.1, 0.9, 1.4, Math.PI / 2);
  const h = 5 + L * 1.6;
  const top = latticeTower(k, 1.0, 0.3, -1.0, h);
  for (let i = 1; i <= Math.min(L, 3); i++) dish(k, 1.0 + (i % 2 ? 0.4 : -0.4), 0.3 + h * (0.45 + i * 0.12), -1.0, i * 2);
  k.sphere(0.12, '#ff5a4a', { x: top.x, y: top.y + 0.1, z: top.z }, 8, 6, true);
  k.cyl(0.03, 0.03, 1.2, C.metal, { x: top.x, y: top.y + 0.6, z: top.z }, 5);
  if (L >= 2) stringLights(k, V(top.x, 0.3 + h * 0.55, top.z), V(-2.1, t, 1.9), 0.6);
  if (L >= 3) bunting(k, top, V(-2.1, t + 0.1, -0.1), 1.0, 0.5);
  if (L >= 4) {
    k.box(1.4, 2.0, 0.1, C.dark, { x: 2.1, y: 1.6, z: 1.4, ry: Math.PI / 2 });
    k.box(1.2, 1.8, 0.06, p.accent, { x: 2.17, y: 1.6, z: 1.4, ry: Math.PI / 2 }, true);
  }
};

const garden: Gen = (k, L, p, rng) => {
  k.box(4.4, 0.35, 4.4, C.wood, { y: 0.1 });
  k.box(4.1, 0.1, 4.1, '#6f5a3e', { y: 0.3 });
  k.cyl(2.0, 2.05, 0.1, '#7fb85a', { y: 0.33 }, 20);
  for (let i = 0; i < 5; i++) k.cyl(0.3, 0.3, 0.06, C.stone, { x: -0.3 + i * 0.15, y: 0.32, z: 2.4 - i * 0.62 }, 8);
  palm(k, -1.4, 0.3, -1.0, rng, 0.9);
  k.box(1.2, 0.08, 0.4, C.wood, { x: 1.1, y: 0.75, z: 0.7, ry: -0.4 });
  k.box(1.2, 0.4, 0.06, C.wood, { x: 1.2, y: 1.0, z: 0.5, ry: -0.4 });
  lanternPost(k, 1.9, 0.3, 1.9);
  lanternPost(k, -1.8, 0.3, 1.6);
  bush(k, 1.9, 0.3, -1.2, rng, 1, true);
  bush(k, -2.1, 0.3, 0.3, rng, 0.9, true);
  if (L >= 2) {
    palm(k, 1.3, 0.3, -2.0, rng, 0.8);
    k.cyl(0.9, 0.95, 0.12, '#6fd0cf', { x: -0.6, y: 0.33, z: 0.1 }, 16);
    k.cyl(1.0, 1.0, 0.1, C.stone, { x: -0.6, y: 0.29, z: 0.1 }, 16);
    bush(k, 0.4, 0.3, -1.6, rng, 0.8, true);
  }
  if (L >= 3) {
    lanternPost(k, 2.0, 0.3, -0.6);
    lanternPost(k, -2.3, 0.3, -1.4);
    stringLights(k, V(1.9, 2.2, 1.9), V(-1.8, 2.2, 1.6), 0.4);
    stringLights(k, V(1.9, 2.2, 1.9), V(2.0, 2.2, -0.6), 0.3);
  }
  if (L >= 4) {
    for (const [x, z] of [[-0.1, -1.1], [1.6, -1.1], [-0.1, 0.4], [1.6, 0.4]]) k.box(0.12, 2.1, 0.12, C.white, { x: x - 0.8, y: 1.35, z: z - 0.4 });
    for (let i = 0; i < 6; i++) k.box(0.1, 0.1, 1.8, C.white, { x: -0.9 + i * 0.34, y: 2.45, z: -0.75 });
    bush(k, -0.9, 2.2, -0.75, rng, 0.6);
  }
  if (L >= 5) {
    k.box(0.7, 0.9, 0.7, C.stone, { x: 0.6, y: 0.75, z: -0.2 });
    fishShape(k, 0.6, 1.8, -0.2, 1.2, '#e2b84a', { rz: 0.9 });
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
  k.cone(1.05, 0.5, p.accent, { y: 2.1 + L * 0.2, rx: Math.PI }, 8);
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

/** Round red paper lantern (glowing), like the reference pier's. */
export function paperLantern(k: Kit, x: number, y: number, z: number, s = 1) {
  k.cyl(0.02, 0.02, 0.18 * s, C.dark, { x, y: y + 0.24 * s, z }, 4);
  k.sphere(0.17 * s, '#e8483a', { x, y, z, sy: 1.15 }, 10, 8, true);
  k.cyl(0.08 * s, 0.08 * s, 0.05 * s, C.dark, { x, y: y + 0.19 * s, z }, 8);
  k.cyl(0.08 * s, 0.08 * s, 0.05 * s, C.dark, { x, y: y - 0.19 * s, z }, 8);
}

/** Lattice radio mast (reference: the tall steel tower beside the pier). */
export function latticeTower(k: Kit, x: number, y: number, z: number, h: number, color = C.dark) {
  const w0 = 0.7, w1 = 0.3;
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

const GENS: Record<Exclude<StructType, 'bed' | 'collector' | 'net' | 'lantern' | 'workbench' | 'smelter' | 'sprinkler'>, Gen> = { house, market, bait, smoke, boathouse, lighthouse, garden };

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
  else GENS[type](k, level, p, rng, out);
  return { group: k.build(), out };
}

