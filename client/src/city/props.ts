// Reusable procedural props (windows, railings, string lights, antennas, palms...) used by
// buildings, the dock, and the scenery. All coordinates are local to the current Kit transform.

import * as THREE from 'three';
import { Kit, shade } from '../world/Kit';
import { Rng, pick } from '../util/math';

export const C = {
  stone: '#bdb7a6',
  stoneDark: '#a19a8b',
  concrete: '#b3b8b3',
  wood: '#a0714a',
  woodDark: '#6f4b31',
  woodLight: '#c89f70',
  glass: '#2e4b57',
  lit: '#ffd98a',
  metal: '#8f9b9d',
  metalDark: '#5a6467',
  white: '#f2efe6',
  rust: '#b0643c',
  brick: '#b25c41',
  roofDark: '#56615f',
  leaf: '#5e9f4c',
  leafLight: '#7dbb5b',
  trunk: '#9c7a55',
  dark: '#2b3033',
  rope: '#c9b48a',
  tire: '#2d2d2d',
};

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const BULBS = ['#ffd27a', '#ffb65c', '#fff1b8', '#ffc98f'];
const FLAGS = ['#e4574b', '#f2c14e', '#4aa3c7', '#7cc36e', '#f28fb1', '#ffffff'];

/** Windows across one wall face. Face center at (cx, cy, cz), facing direction ry (0 = +z). */
export function windowsFace(k: Kit, cx: number, cy: number, cz: number, faceW: number, faceH: number, ry: number, rng: Rng, lit = 0.3, frame = C.white, doorAt?: number) {
  const cols = Math.max(1, Math.floor((faceW - 0.3) / 1.0));
  const rows = Math.max(1, Math.floor((faceH - 0.2) / 1.25));
  const ww = 0.46, wh = 0.58;
  k.with({ x: cx, y: cy, z: cz, ry }, () => {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const u = (c - (cols - 1) / 2) * (faceW / cols);
        const v = -faceH / 2 + (r + 0.55) * (faceH / rows);
        if (doorAt !== undefined && r === 0 && Math.abs(u - doorAt) < 0.75) continue;
        if (rng() < 0.12) continue;
        k.box(ww + 0.12, wh + 0.12, 0.05, frame, { x: u, y: v, z: 0.02 });
        k.box(ww, wh, 0.05, rng() < lit ? C.lit : C.glass, { x: u, y: v, z: 0.035 }, false);
        if (rng() < lit) k.box(ww - 0.04, wh - 0.04, 0.02, C.lit, { x: u, y: v, z: 0.065 }, true);
        if (rng() < 0.25) k.box(ww + 0.2, 0.05, 0.16, frame, { x: u, y: v - wh / 2 - 0.06, z: 0.08 }); // sill
      }
    }
  });
}

export interface BlockOpts { lit?: number; windows?: boolean; trim?: string; door?: number; doorColor?: string }

/** A building volume with trim cap, windows on every face, and optional front door. Returns the roof height. */
export function block(k: Kit, x: number, y: number, z: number, w: number, h: number, d: number, color: string, rng: Rng, o: BlockOpts = {}) {
  const trim = o.trim ?? C.white;
  k.box(w, h, d, color, { x, y: y + h / 2, z });
  k.box(w + 0.14, 0.14, d + 0.14, trim, { x, y: y + h + 0.07, z });
  k.box(w + 0.06, 0.1, d + 0.06, shade(color, 0.8), { x, y: y + 0.05, z });
  if (o.windows !== false) {
    const cy = y + h / 2 + 0.05;
    windowsFace(k, x, cy, z + d / 2, w, h, 0, rng, o.lit ?? 0.3, trim, o.door);
    windowsFace(k, x, cy, z - d / 2, w, h, Math.PI, rng, o.lit ?? 0.3, trim);
    windowsFace(k, x + w / 2, cy, z, d, h, Math.PI / 2, rng, o.lit ?? 0.3, trim);
    windowsFace(k, x - w / 2, cy, z, d, h, -Math.PI / 2, rng, o.lit ?? 0.3, trim);
  }
  if (o.door !== undefined) {
    k.box(0.86, 1.42, 0.06, trim, { x: x + o.door, y: y + 0.71, z: z + d / 2 + 0.02 });
    k.box(0.72, 1.32, 0.06, o.doorColor ?? C.woodDark, { x: x + o.door, y: y + 0.66, z: z + d / 2 + 0.04 });
  }
  return y + h + 0.14;
}

export function foundation(k: Kit, w: number, d: number, color = C.stone, h = 0.3) {
  k.box(w, h + 0.4, d, color, { y: h / 2 - 0.2 });
  k.box(w + 0.1, 0.06, d + 0.1, shade(color, 1.08), { y: h });
  return h;
}

export function railing(k: Kit, pts: [number, number][], y: number, color = C.white, h = 0.5) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(len / 0.55));
    for (let j = 0; j <= n; j++) {
      const t = j / n;
      k.box(0.05, h, 0.05, color, { x: ax + (bx - ax) * t, y: y + h / 2, z: az + (bz - az) * t });
    }
    k.beam(V(ax, y + h, az), V(bx, y + h, bz), 0.06, color);
    k.beam(V(ax, y + h * 0.5, az), V(bx, y + h * 0.5, bz), 0.035, color);
  }
}

export function rectRailing(k: Kit, cx: number, cz: number, w: number, d: number, y: number, color = C.white, gapFront = false) {
  const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
  if (gapFront) {
    railing(k, [[x0 + w * 0.35, z1], [x0, z1], [x0, z0], [x1, z0], [x1, z1], [x1 - w * 0.35, z1]], y, color);
  } else railing(k, [[x0, z1], [x0, z0], [x1, z0], [x1, z1], [x0, z1]], y, color);
}

function sagPoints(a: THREE.Vector3, b: THREE.Vector3, sag: number, n: number) {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push(new THREE.Vector3().lerpVectors(a, b, t).add(V(0, -sag * 4 * t * (1 - t), 0)));
  }
  return out;
}

export function stringLights(k: Kit, a: THREE.Vector3, b: THREE.Vector3, sag = 0.4, spacing = 0.45) {
  const n = Math.max(2, Math.round(a.distanceTo(b) / spacing));
  const pts = sagPoints(a, b, sag, n);
  for (let i = 0; i < pts.length - 1; i++) k.beam(pts[i], pts[i + 1], 0.025, C.dark);
  for (let i = 1; i < pts.length - 1; i++) k.sphere(0.075, BULBS[i % BULBS.length], { x: pts[i].x, y: pts[i].y - 0.08, z: pts[i].z }, 6, 4, true);
}

export function bunting(k: Kit, a: THREE.Vector3, b: THREE.Vector3, sag = 0.35, spacing = 0.4) {
  const n = Math.max(2, Math.round(a.distanceTo(b) / spacing));
  const pts = sagPoints(a, b, sag, n);
  const ry = Math.atan2(-(b.z - a.z), b.x - a.x);
  for (let i = 0; i < pts.length - 1; i++) k.beam(pts[i], pts[i + 1], 0.02, C.white);
  for (let i = 1; i < pts.length - 1; i++) {
    k.cone(0.13, 0.3, FLAGS[i % FLAGS.length], { x: pts[i].x, y: pts[i].y - 0.16, z: pts[i].z, rx: Math.PI, ry, sz: 0.2 }, 3);
  }
}

export function antenna(k: Kit, x: number, y: number, z: number, h: number) {
  k.cyl(0.035, 0.05, h, C.metal, { x, y: y + h / 2, z }, 6);
  for (let i = 1; i <= 3; i++) {
    const w = 0.7 - i * 0.15;
    k.box(w, 0.03, 0.03, C.metal, { x, y: y + h * (0.45 + i * 0.15), z });
  }
  k.sphere(0.07, '#ff5a4a', { x, y: y + h + 0.05, z }, 6, 4, true);
  return V(x, y + h, z);
}

export function dish(k: Kit, x: number, y: number, z: number, ry = 0) {
  k.cyl(0.04, 0.04, 0.5, C.metal, { x, y: y + 0.25, z }, 6);
  k.add(new THREE.SphereGeometry(0.42, 12, 6, 0, Math.PI * 2, 0, Math.PI / 3), C.white, { x, y: y + 0.55, z, rx: -1.0, ry });
}

export function waterTank(k: Kit, x: number, y: number, z: number, color = C.metal) {
  for (const [dx, dz] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) k.box(0.06, 0.6, 0.06, C.metalDark, { x: x + dx, y: y + 0.3, z: z + dz });
  k.cyl(0.55, 0.55, 0.9, color, { x, y: y + 1.05, z }, 12);
  k.cone(0.6, 0.3, shade(color, 0.85), { x, y: y + 1.65, z }, 12);
}

export function acUnit(k: Kit, x: number, y: number, z: number, ry = 0) {
  k.with({ x, y, z, ry }, () => {
    k.box(0.62, 0.44, 0.4, '#d9dcd6', { z: 0.2 });
    k.cyl(0.16, 0.16, 0.03, C.metalDark, { z: 0.41, rx: Math.PI / 2 }, 10);
  });
}

export function crate(k: Kit, x: number, y: number, z: number, s = 0.5, ry = 0, color = C.woodLight) {
  k.box(s, s, s, color, { x, y: y + s / 2, z, ry });
  k.box(s * 1.02, s * 0.12, s * 1.02, shade(color, 0.78), { x, y: y + s * 0.8, z, ry });
}

export function barrel(k: Kit, x: number, y: number, z: number, color = C.rust) {
  k.cyl(0.26, 0.26, 0.7, color, { x, y: y + 0.35, z }, 10);
  k.cyl(0.27, 0.27, 0.05, shade(color, 0.7), { x, y: y + 0.5, z }, 10);
  k.cyl(0.27, 0.27, 0.05, shade(color, 0.7), { x, y: y + 0.2, z }, 10);
}

export function ladder(k: Kit, x: number, y0: number, y1: number, z: number, ry = 0, color = C.metal) {
  k.with({ x, z, ry }, () => {
    k.box(0.05, y1 - y0, 0.05, color, { x: -0.22, y: (y0 + y1) / 2 });
    k.box(0.05, y1 - y0, 0.05, color, { x: 0.22, y: (y0 + y1) / 2 });
    for (let y = y0 + 0.25; y < y1; y += 0.3) k.box(0.44, 0.035, 0.035, color, { y });
  });
}

export function lanternPost(k: Kit, x: number, y: number, z: number, h = 1.8) {
  k.cyl(0.05, 0.07, h, C.dark, { x, y: y + h / 2, z }, 6);
  k.box(0.26, 0.3, 0.26, C.dark, { x, y: y + h + 0.1, z });
  k.box(0.2, 0.24, 0.2, C.lit, { x, y: y + h + 0.1, z }, true);
  k.cone(0.2, 0.16, C.dark, { x, y: y + h + 0.33, z }, 4);
}

export function fishShape(k: Kit, x: number, y: number, z: number, len: number, color: string, t: { ry?: number; rz?: number; rx?: number } = {}) {
  k.with({ x, y, z, ...t }, () => {
    k.sphere(0.5, color, { sx: len, sy: len * 0.32, sz: len * 0.16 }, 10, 6);
    k.cone(len * 0.22, len * 0.3, shade(color, 0.85), { x: -len * 0.6, rz: Math.PI / 2, sz: 0.25 }, 4);
    k.sphere(len * 0.05, '#ffffff', { x: len * 0.33, y: len * 0.04, z: len * 0.08 }, 5, 4);
  });
}

export function palm(k: Kit, x: number, y: number, z: number, rng: Rng, scale = 1) {
  const h = (3.4 + rng() * 1.6) * scale;
  const lean = (rng() - 0.5) * 0.7, dir = rng() * Math.PI * 2;
  const segs = 7;
  let prev = V(x, y, z);
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const off = lean * t * t * h;
    const p = V(x + Math.cos(dir) * off, y + h * t, z + Math.sin(dir) * off);
    const r = (0.2 - 0.07 * t) * scale;
    k.beam(prev, p, r * 1.6, i % 2 ? C.trunk : shade(C.trunk, 0.88));
    prev = p;
  }
  const top = prev;
  const fronds = 7 + Math.floor(rng() * 2);
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * Math.PI * 2 + rng() * 0.4;
    const color = f % 2 ? C.leaf : C.leafLight;
    let p = top.clone();
    let pitch = 0.35 + rng() * 0.25;
    for (let s = 0; s < 4; s++) {
      const len = (0.75 - s * 0.08) * scale;
      const q = p.clone().add(V(Math.cos(a) * Math.cos(pitch) * len, -Math.sin(pitch) * len * 0.9 + (s === 0 ? 0.15 : 0), Math.sin(a) * Math.cos(pitch) * len));
      const mid = p.clone().add(q).multiplyScalar(0.5);
      k.box(len * 1.05, 0.04, (0.46 - s * 0.09) * scale, color, { x: mid.x, y: mid.y, z: mid.z, ry: -a, rz: -Math.atan2(q.y - p.y, len) });
      p = q;
      pitch += 0.28;
    }
  }
  for (let i = 0; i < 3; i++) k.sphere(0.13 * scale, '#6b4a2b', { x: top.x + Math.cos(i * 2.1) * 0.2, y: top.y - 0.15, z: top.z + Math.sin(i * 2.1) * 0.2 }, 6, 5);
}

export function bush(k: Kit, x: number, y: number, z: number, rng: Rng, s = 1, flowers = false) {
  const base = pick(rng, [C.leaf, C.leafLight, '#6aa84f']);
  for (let i = 0; i < 3; i++) {
    k.sphere((0.35 + rng() * 0.2) * s, shade(base, 0.9 + rng() * 0.2), { x: x + (rng() - 0.5) * 0.5 * s, y: y + 0.25 * s, z: z + (rng() - 0.5) * 0.5 * s, sy: 0.8 }, 7, 5);
  }
  if (flowers) {
    const fc = pick(rng, ['#f28fb1', '#f2c14e', '#ffffff', '#e4574b']);
    for (let i = 0; i < 5; i++) k.sphere(0.07 * s, fc, { x: x + (rng() - 0.5) * 0.8 * s, y: y + (0.45 + rng() * 0.2) * s, z: z + (rng() - 0.5) * 0.8 * s }, 5, 4);
  }
}

export function lifeRing(k: Kit, x: number, y: number, z: number, ry = 0) {
  k.with({ x, y, z, ry }, () => {
    k.add(new THREE.TorusGeometry(0.28, 0.08, 6, 14), '#f2f0e8');
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      k.box(0.19, 0.1, 0.19, '#e0503f', { x: Math.cos(a) * 0.28, y: Math.sin(a) * 0.28, rz: a });
    }
  });
}

export function tinyFisher(k: Kit, x: number, y: number, z: number, shirt = '#c24b3c') {
  k.cyl(0.14, 0.17, 0.45, shirt, { x, y: y + 0.23, z }, 8);
  k.sphere(0.12, '#e8b58f', { x, y: y + 0.55, z }, 8, 6);
  k.cone(0.32, 0.16, '#e2b35e', { x, y: y + 0.7, z }, 12);
}
