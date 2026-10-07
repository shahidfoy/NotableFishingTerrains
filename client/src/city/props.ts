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

/**
 * Windows across one wall face. Face center at (cx, cy, cz), facing direction ry (0 = +z).
 * Each window has a frame, a mullion cross, a lintel over it and a sill under it; given an
 * `accent`, some also get louvred shutters, a flower box or a little striped awning.
 */
export function windowsFace(k: Kit, cx: number, cy: number, cz: number, faceW: number, faceH: number, ry: number, rng: Rng, lit = 0.3, frame = C.white, doorAt?: number, accent?: string) {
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
        const on = rng() < lit;
        k.box(ww + 0.12, wh + 0.12, 0.05, frame, { x: u, y: v, z: 0.02 });
        k.box(ww, wh, 0.05, on ? C.lit : C.glass, { x: u, y: v, z: 0.035 }, false);
        if (on) k.box(ww - 0.04, wh - 0.04, 0.02, C.lit, { x: u, y: v, z: 0.065 }, true);
        // mullion cross, lintel and sill
        k.box(0.035, wh, 0.03, frame, { x: u, y: v, z: 0.075 });
        k.box(ww, 0.035, 0.03, frame, { x: u, y: v + 0.04, z: 0.075 });
        k.box(ww + 0.24, 0.09, 0.1, shade(frame, 0.9), { x: u, y: v + wh / 2 + 0.1, z: 0.05 });
        k.box(ww + 0.2, 0.05, 0.16, frame, { x: u, y: v - wh / 2 - 0.07, z: 0.08 });
        if (!accent) continue;
        const deco = rng();
        if (deco < 0.3) {
          // open louvred shutters
          for (const sx of [-1, 1]) {
            k.box(0.2, wh + 0.04, 0.035, accent, { x: u + sx * (ww / 2 + 0.17), y: v, z: 0.06 });
            for (let i = 0; i < 4; i++) k.box(0.17, 0.02, 0.02, shade(accent, 0.75), { x: u + sx * (ww / 2 + 0.17), y: v - wh / 2 + 0.1 + i * 0.13, z: 0.085 });
          }
        } else if (deco < 0.45) {
          // a flower box under the sill
          k.box(ww + 0.1, 0.13, 0.17, C.woodDark, { x: u, y: v - wh / 2 - 0.16, z: 0.14 });
          for (let i = 0; i < 4; i++) k.sphere(0.065, i % 2 ? C.leafLight : C.leaf, { x: u - 0.18 + i * 0.12, y: v - wh / 2 - 0.08, z: 0.15 }, 5, 4);
          for (let i = 0; i < 3; i++) k.sphere(0.035, accent, { x: u - 0.12 + i * 0.12, y: v - wh / 2 - 0.03, z: 0.2 }, 4, 3);
        } else if (deco < 0.55) {
          // a little striped awning
          for (let i = 0; i < 3; i++) k.box(ww / 3 + 0.04, 0.03, 0.34, i % 2 ? frame : accent, { x: u - ww / 3 + i * (ww / 3), y: v + wh / 2 + 0.22, z: 0.17, rx: 0.42 });
        }
      }
    }
  });
}

export interface BlockOpts { lit?: number; windows?: boolean; trim?: string; door?: number; doorColor?: string; accent?: string; parapet?: boolean }

/**
 * A building volume: plinth course, corner pilasters, windows on every face, a cornice with a
 * shadow line under it, a low parapet round a dark roof membrane and a drainpipe down the back
 * corner. An optional front door gets panels, a hood on brackets, a lamp and a step.
 * Returns the roof height.
 */
export function block(k: Kit, x: number, y: number, z: number, w: number, h: number, d: number, color: string, rng: Rng, o: BlockOpts = {}) {
  const trim = o.trim ?? C.white;
  k.box(w, h, d, color, { x, y: y + h / 2, z });
  k.box(w + 0.08, 0.24, d + 0.08, shade(color, 0.8), { x, y: y + 0.12, z }); // plinth
  k.box(w + 0.1, 0.04, d + 0.1, shade(color, 0.7), { x, y: y + 0.25, z });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    k.box(0.16, h - 0.24, 0.16, shade(color, 1.08), { x: x + sx * (w / 2 - 0.04), y: y + 0.24 + (h - 0.24) / 2, z: z + sz * (d / 2 - 0.04) }); // pilasters
  }
  if (h > 2.1) k.box(w + 0.06, 0.06, d + 0.06, shade(color, 0.88), { x, y: y + h * 0.52, z }); // string course
  k.box(w + 0.1, 0.06, d + 0.1, shade(color, 0.62), { x, y: y + h - 0.03, z }); // shadow line under the cornice
  k.box(w + 0.2, 0.14, d + 0.2, trim, { x, y: y + h + 0.07, z });
  k.box(w - 0.1, 0.03, d - 0.1, '#7f8582', { x, y: y + h + 0.15, z }); // roof membrane
  if (o.parapet !== false) {
    const py = y + h + 0.22;
    for (const sz of [-1, 1]) k.box(w + 0.2, 0.16, 0.1, trim, { x, y: py, z: z + sz * (d / 2 + 0.05) });
    for (const sx of [-1, 1]) k.box(0.1, 0.16, d + 0.1, trim, { x: x + sx * (w / 2 + 0.05), y: py, z });
  }
  // drainpipe at the back corner, with a hopper head under the cornice
  const px = x + w / 2 - 0.25, pz = z - d / 2 - 0.07;
  k.cyl(0.045, 0.045, h - 0.1, C.metalDark, { x: px, y: y + h / 2, z: pz }, 6);
  k.box(0.16, 0.14, 0.12, C.metalDark, { x: px, y: y + h - 0.16, z: pz });
  if (o.windows !== false) {
    const cy = y + h / 2 + 0.05, lit = o.lit ?? 0.3;
    windowsFace(k, x, cy, z + d / 2, w, h, 0, rng, lit, trim, o.door, o.accent);
    windowsFace(k, x, cy, z - d / 2, w, h, Math.PI, rng, lit, trim, undefined, o.accent);
    windowsFace(k, x + w / 2, cy, z, d, h, Math.PI / 2, rng, lit, trim, undefined, o.accent);
    windowsFace(k, x - w / 2, cy, z, d, h, -Math.PI / 2, rng, lit, trim, undefined, o.accent);
  }
  if (o.door !== undefined) {
    const dx = x + o.door, fz = z + d / 2, dc = o.doorColor ?? C.woodDark;
    k.box(0.86, 1.42, 0.06, trim, { x: dx, y: y + 0.71, z: fz + 0.02 });
    k.box(0.72, 1.32, 0.06, dc, { x: dx, y: y + 0.66, z: fz + 0.04 });
    for (const py of [0.38, 0.95]) k.box(0.5, 0.36, 0.02, shade(dc, 1.2), { x: dx, y: y + py, z: fz + 0.075 }); // panels
    k.sphere(0.035, '#d9b34a', { x: dx + 0.25, y: y + 0.68, z: fz + 0.1 }, 5, 4); // knob
    k.box(1.06, 0.07, 0.38, trim, { x: dx, y: y + 1.55, z: fz + 0.19, rx: 0.12 }); // hood...
    for (const sx of [-1, 1]) k.beam(V(dx + sx * 0.44, y + 1.32, fz), V(dx + sx * 0.44, y + 1.52, fz + 0.32), 0.035, C.dark); // ...on brackets
    k.box(0.12, 0.18, 0.12, C.dark, { x: dx + 0.6, y: y + 1.22, z: fz + 0.08 }); // door lamp
    k.box(0.08, 0.13, 0.08, C.lit, { x: dx + 0.6, y: y + 1.22, z: fz + 0.12 }, true);
    k.box(0.98, 0.07, 0.3, shade(color, 0.7), { x: dx, y: y + 0.035, z: fz + 0.15 }); // step
  }
  return y + h + 0.14;
}

/**
 * A pitched roof built like a real one: two thick panels with overhanging eaves, tile battens
 * along each slope, barge boards up the gable edges, a fascia and gutter at the eaves, and a ridge
 * cap with finials. Given `wall`, the gable ends are filled in that colour with a round vent.
 * The ridge runs along z (depth `d`); `w` is the span across x; `ry` turns the whole roof.
 * `flare` swaps the gutters for a flatter skirt with upswept corners, for temple roofs.
 */
export function gableRoof(k: Kit, x: number, y: number, z: number, w: number, d: number, h: number, color: string, o: { wall?: string; trim?: string; over?: number; ry?: number; flare?: boolean } = {}) {
  const over = o.over ?? 0.25, trim = o.trim ?? C.white;
  const half = w / 2, pitch = Math.atan2(h, half);
  const run = Math.hypot(half, h) + over; // ridge to eave, along the slope
  const dd = d + over * 2;
  const tile = shade(color, 0.8);
  // a point `t` down the slope on side `sx`
  const at = (sx: number, t: number) => ({ x: sx * Math.cos(pitch) * t, y: h - Math.sin(pitch) * t });
  k.with({ x, y, z, ry: o.ry ?? 0 }, () => {
    if (o.wall) {
      const s = new THREE.Shape();
      s.moveTo(-half, 0);
      s.lineTo(half, 0);
      s.lineTo(0, h);
      s.closePath();
      const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
      g.translate(0, 0, -d / 2);
      k.add(g, o.wall);
      for (const sz of [-1, 1]) {
        k.cyl(0.17, 0.17, 0.05, o.trim ?? C.white, { y: h * 0.4, z: sz * (d / 2 + 0.02), rx: Math.PI / 2 }, 12);
        k.cyl(0.12, 0.12, 0.06, C.dark, { y: h * 0.4, z: sz * (d / 2 + 0.03), rx: Math.PI / 2 }, 12);
      }
    }
    for (const sx of [-1, 1]) {
      const rz = -sx * pitch, m = at(sx, run / 2), e = at(sx, run);
      k.box(run, 0.09, dd, color, { x: m.x, y: m.y + 0.06, rz });
      const n = Math.max(3, Math.round(run / 0.3));
      for (let i = 1; i < n; i++) {
        const b = at(sx, (i / n) * run);
        k.box(0.06, 0.05, dd, tile, { x: b.x, y: b.y + 0.12, rz });
      }
      for (const sz of [-1, 1]) k.box(run, 0.16, 0.06, trim, { x: m.x, y: m.y + 0.06, z: sz * (dd / 2 + 0.02), rz }); // barge boards
      k.box(0.07, 0.16, dd + 0.04, trim, { x: e.x, y: e.y + 0.02 }); // fascia
      if (!o.flare) k.cyl(0.06, 0.06, dd, C.metalDark, { x: e.x + sx * 0.07, y: e.y - 0.04, rx: Math.PI / 2 }, 6); // gutter
      else {
        const sk = 0.6, sp = pitch * 0.35;
        k.box(sk, 0.08, dd + 0.24, color, { x: e.x + sx * Math.cos(sp) * (sk / 2), y: e.y - Math.sin(sp) * (sk / 2) + 0.02, rz: -sx * sp });
        for (const sz of [-1, 1]) k.cone(0.07, 0.42, trim, { x: e.x + sx * sk, y: e.y + 0.1, z: sz * (dd / 2 + 0.12), rz: -sx * 0.9 }, 5); // swept-up corners
      }
    }
    k.cyl(0.09, 0.09, dd + 0.08, shade(color, 0.7), { y: h + 0.13, rx: Math.PI / 2 }, 8); // ridge cap
    for (const sz of [-1, 1]) k.sphere(0.1, trim, { y: h + 0.17, z: sz * (dd / 2 + 0.04) }, 6, 5);
  });
  return y + h;
}

/**
 * A hipped roof with overhanging eaves: four sloped faces meeting at a short ridge along x, a
 * fascia all round, tile courses stepping up each face, and hip and ridge caps.
 */
export function hipRoof(k: Kit, x: number, y: number, z: number, w: number, d: number, h: number, color: string, trim = C.white, over = 0.22) {
  const W = w / 2 + over, D = d / 2 + over;
  const r = Math.max(0, W - D); // half the ridge
  const pos: number[] = [];
  const A = [-W, 0, D], B = [W, 0, D], Cc = [W, 0, -D], Dd = [-W, 0, -D], R1 = [-r, h, 0], R2 = [r, h, 0];
  pos.push(...A, ...B, ...R2, ...A, ...R2, ...R1); // front
  pos.push(...Cc, ...Dd, ...R1, ...Cc, ...R1, ...R2); // back
  pos.push(...B, ...Cc, ...R2, ...Dd, ...A, ...R1); // hips
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const tile = shade(color, 0.8), cap = shade(color, 0.65);
  k.with({ x, y, z }, () => {
    k.add(g, color);
    k.box(W * 2, 0.08, D * 2, shade(color, 0.6), { y: -0.04 }); // eave soffit
    const n = Math.max(3, Math.round(h / 0.2));
    for (let i = 1; i < n; i++) {
      const t = i / n, wx = W - t * (W - r), dz = D * (1 - t), yy = h * t + 0.02;
      if (dz < 0.1) break;
      for (const s of [-1, 1]) {
        k.box(wx * 2, 0.035, 0.05, tile, { y: yy, z: s * dz });
        k.box(0.05, 0.035, dz * 2, tile, { x: s * wx, y: yy });
      }
    }
    for (const s of [-1, 1]) {
      k.box(W * 2 + 0.06, 0.12, 0.06, trim, { y: -0.02, z: s * (D + 0.02) });
      k.box(0.06, 0.12, D * 2 + 0.06, trim, { x: s * (W + 0.02), y: -0.02 });
    }
    if (r > 0.05) k.cyl(0.07, 0.07, r * 2 + 0.1, cap, { y: h + 0.03, rz: Math.PI / 2 }, 8);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.beam(V(sx * r, h + 0.03, 0), V(sx * W, 0.03, sz * D), 0.07, cap);
    for (const s of [-1, 1]) k.sphere(0.09, trim, { x: s * r, y: h + 0.08 }, 6, 5);
  });
  return y + h;
}

/** Board-and-batten siding over one face (centre cx, cz, facing ry), for sheds and boathouses. */
export function siding(k: Kit, cx: number, y: number, cz: number, faceW: number, h: number, ry: number, color: string) {
  k.with({ x: cx, z: cz, ry }, () => {
    const n = Math.max(2, Math.round(faceW / 0.32));
    for (let i = 0; i <= n; i++) k.box(0.05, h, 0.04, shade(color, 0.78), { x: -faceW / 2 + (i * faceW) / n, y: y + h / 2, z: 0.02 });
  });
}

/** Mortar courses and a scatter of proud, odd-coloured bricks over one brick face. */
export function brickwork(k: Kit, cx: number, y: number, cz: number, faceW: number, h: number, ry: number, rng: Rng) {
  k.with({ x: cx, z: cz, ry }, () => {
    for (let yy = 0.22; yy < h - 0.05; yy += 0.22) k.box(faceW - 0.04, 0.025, 0.02, '#d8c8b0', { y: y + yy, z: 0.01 });
    const rows = Math.max(1, Math.floor(h / 0.22) - 1);
    for (let i = 0; i < Math.round(faceW * 2); i++) {
      const row = Math.floor(rng() * rows);
      k.box(0.24, 0.17, 0.04, shade(C.brick, 0.8 + rng() * 0.35), { x: -faceW / 2 + 0.2 + rng() * (faceW - 0.4), y: y + 0.11 + row * 0.22, z: 0.025 });
    }
  });
}

/** A terracotta pot with a leafy plant in it, for terraces and doorsteps. */
export function pottedPlant(k: Kit, x: number, y: number, z: number, rng: Rng, s = 1) {
  k.cyl(0.17 * s, 0.12 * s, 0.26 * s, '#c0643c', { x, y: y + 0.13 * s, z }, 10);
  k.cyl(0.19 * s, 0.19 * s, 0.05 * s, '#a8532f', { x, y: y + 0.26 * s, z }, 10);
  for (let i = 0; i < 3; i++) k.sphere((0.13 + rng() * 0.06) * s, i % 2 ? C.leaf : C.leafLight, { x: x + (rng() - 0.5) * 0.14 * s, y: y + (0.36 + rng() * 0.1) * s, z: z + (rng() - 0.5) * 0.14 * s }, 6, 5);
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
