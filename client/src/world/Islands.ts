// Island scenery and beach pickups. Islands near the camera are built on demand (a radial ground
// mesh with its own sandy shelf and the reef life on it, plus palms, rocks, a wreck or old ruins)
// and dropped again once you sail away. Each island scatters a few finds on its beaches; picked
// spots stay empty until the tide brings something new (FIND_RESPAWN_MS).

import * as THREE from 'three';
import { FINDS, FindDef, TreeKind } from '../data/content';
import { hull } from '../city/boatModels';
import { C, barrel, bush, crate } from '../city/props';
import { Store } from '../state/Store';
import { Rng, mulberry32, noise2, smoothstep } from '../util/math';
import { Particles } from './Effects';
import { IslandDef, islandHeight, islandR, islandsNear, reach } from './islandField';
import { FLORA_URL, broadleafTree, fern, islandPalm, stone } from './flora';
import { Kit, disposeGroup } from './Kit';
import { loadPack } from './Models';
import { radialFloor } from './Banks';
import { createIslandReef } from './Reef';
import { islandFloor } from './Seafloor';
import { SLOPE } from './Terrain';
import { underwater } from './Underwater';

export interface IslandItem { isl: IslandDef; idx: number; find: FindDef; pos: THREE.Vector3; obj: THREE.Group; phase: number }
/** A tree you can fell. `x, y, z` is the trunk base in island space, `pos` in the world, `box` its world bounds. */
export interface IslandTree { isl: IslandDef; idx: number; kind: TreeKind; x: number; y: number; z: number; scale: number; draw: (k: Kit) => void; box: THREE.Box3; pos: THREE.Vector3 }
interface Loaded { isl: IslandDef; group: THREE.Group; ground: THREE.Mesh; scenery: THREE.Group; trees: IslandTree[]; treeMesh: THREE.Group | null; shadows: boolean; surf: Surface; items: IslandItem[] }
/** A felled tree on its way down. */
interface Falling { obj: THREE.Group; t: number; axis: THREE.Vector3 }

const LOAD_R = 230;
const DROP_R = 280;

const SAND = new THREE.Color('#e2c78f');
const WET = new THREE.Color('#cdb27a');
// the shelf goes from wet sand to the same muted sand and silt as the home seabed (the water
// supplies the blue)
const DEEP = new THREE.Color('#c9c29a');
const SILT = new THREE.Color('#8f8c74');
const GRASS = new THREE.Color('#7dbb5b');
const GRASS2 = new THREE.Color('#5e9f4c');
const ROCK = new THREE.Color('#a9b0a6');

const GROUND_MAT = underwater(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
const HIT_MAT = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });

const SHELF = 8;
const FOREST = new THREE.Color('#3f7f3a');
const DIRT = new THREE.Color('#9a8060');

/** Radial ground mesh: land rings out to the shore, then the shelf down to the deep, about a metre
 *  apart however big the island is. Also returns `surf`, the height of the mesh *as rendered* at a
 *  local (x, z): props and feet stand on that rather than the smooth height formula the mesh only
 *  approximates (which is what left trees and rocks hovering over the sand). */
function groundMesh(isl: IslandDef): { mesh: THREE.Mesh; surf: Surface } {
  const S = Math.max(64, Math.min(180, Math.round((Math.PI * 2 * isl.r) / 1.3)));
  const LAND = Math.max(14, Math.min(40, Math.round(isl.r / 1.05)));
  const rings = LAND + SHELF;
  const pos: number[] = [];
  for (let j = 0; j <= rings; j++) {
    for (let k = 0; k < S; k++) {
      const th = (k / S) * Math.PI * 2;
      const R = islandR(isl, th);
      const dist = j <= LAND ? R * Math.max(0.002, j / LAND) : R + ((j - LAND) / SHELF) * isl.skirt;
      const x = Math.cos(th) * dist, z = Math.sin(th) * dist;
      pos.push(x, islandHeight(isl, isl.x + x, isl.z + z), z);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < rings; j++) {
    for (let k = 0; k < S; k++) {
      const a = j * S + k, b = j * S + ((k + 1) % S), cc = a + S, d = b + S;
      idx.push(a, b, cc, b, d, cc); // counter-clockwise seen from above
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // colour by height and slope: wet sand, beach, meadow, darker woods up high, bare rock and
  // earth on the steep bits and the peaks
  const nrm = geo.attributes.normal as THREE.BufferAttribute;
  const col = new Float32Array((pos.length / 3) * 3);
  const c = new THREE.Color();
  const rocky = isl.kind === 'rock';
  for (let i = 0; i < pos.length / 3; i++) {
    const h = pos[i * 3 + 1], wx = isl.x + pos[i * 3], wz = isl.z + pos[i * 3 + 2];
    const slope = 1 - nrm.getY(i);
    if (h < 0) c.copy(WET).lerp(DEEP, smoothstep(0.3, 5.5, -h));
    else if (h < 0.62) c.copy(SAND);
    else {
      c.copy(GRASS).lerp(GRASS2, 0.5 + 0.5 * noise2(wx * 0.12, wz * 0.12, 5));
      c.lerp(FOREST, smoothstep(2.5, 5, h) * 0.6);
      if (isl.kind === 'wreck') c.lerp(SAND, 0.45 * (0.5 + 0.5 * noise2(wx * 0.2, wz * 0.2, 2)));
      if (isl.kind === 'ruins') c.lerp(SAND, 0.2);
      c.lerp(DIRT, smoothstep(0.12, 0.3, slope) * 0.7);
      c.lerp(ROCK, Math.max(smoothstep(0.22, 0.45, slope), smoothstep(rocky ? 3 : 6, rocky ? 6 : 9, h)) * (rocky ? 1 : 0.85));
      c.lerp(SAND, 1 - smoothstep(0.62, 0.9, h)); // blend the grass line into the beach
    }
    c.multiplyScalar(0.95 + 0.08 * noise2(wx * 0.8, wz * 0.8, 9));
    col.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(geo, GROUND_MAT);
  mesh.receiveShadow = true;
  const Rk = Array.from({ length: S }, (_, k) => islandR(isl, (k / S) * Math.PI * 2));
  const H = (j: number, k: number) => pos[(j * S + (k % S)) * 3 + 1];
  const surf: Surface = (x, z) => {
    let th = Math.atan2(z, x);
    if (th < 0) th += Math.PI * 2;
    const kf = (th / (Math.PI * 2)) * S, k0 = Math.floor(kf) % S, a = kf - Math.floor(kf);
    const R = Rk[k0] + (Rk[(k0 + 1) % S] - Rk[k0]) * a;
    const d = Math.hypot(x, z);
    const jf = d <= R ? (d / R) * LAND : LAND + ((d - R) / isl.skirt) * SHELF;
    if (jf >= rings) return null;
    const j0 = Math.floor(jf), b = jf - j0;
    const h0 = H(j0, k0) + (H(j0, k0 + 1) - H(j0, k0)) * a;
    const h1 = H(j0 + 1, k0) + (H(j0 + 1, k0 + 1) - H(j0 + 1, k0)) * a;
    return h0 + (h1 - h0) * b;
  };
  return { mesh, surf };
}

export type Surface = (x: number, z: number) => number | null;
/** The lowest ground under a footprint of radius `r`, so nothing overhangs a slope. */
function footing(surf: Surface, x: number, z: number, r: number) {
  let lo = Infinity;
  for (const [a, b] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
    const h = surf(x + a, z + b);
    if (h === null) return null;
    lo = Math.min(lo, h);
  }
  return lo;
}

/** A random point on dry land, `f0`..`f1` of the way out from the middle, with room for radius `r`. */
function landSpot(isl: IslandDef, surf: Surface, rng: Rng, f0: number, f1: number, r = 0.3) {
  for (let i = 0; i < 14; i++) {
    const th = rng() * Math.PI * 2;
    const d = islandR(isl, th) * (f0 + (f1 - f0) * rng());
    const x = Math.cos(th) * d, z = Math.sin(th) * d;
    const h = footing(surf, x, z, r);
    if (h !== null && h > 0.3) return { x, z, h, th };
  }
  return null;
}

function scenery(isl: IslandDef, surf: Surface) {
  const rng = mulberry32(isl.seed + 11);
  const k = new Kit();
  // trees are only recorded here: they get their own mesh (treeMesh) so one can come down
  const trees: IslandTree[] = [];
  const tree = (kind: TreeKind, x: number, y: number, z: number, scale: number, draw: (k: Kit) => void) =>
    trees.push({ isl, idx: trees.length, kind, x, y, z, scale, draw, box: new THREE.Box3(), pos: new THREE.Vector3(isl.x + x, y, isl.z + z) });
  const at = (f0: number, f1: number, r: number, fn: (x: number, y: number, z: number, th: number) => unknown) => {
    const p = landSpot(isl, surf, rng, f0, f1, r);
    if (p) fn(p.x, p.h, p.z, p.th);
  };
  // more island, more of everything (capped so a big one stays cheap to draw)
  const A = Math.max(1, Math.min(9, (isl.r / 13) ** 2));
  const n = (base: number, cap: number) => Math.min(cap, Math.round(base * A * (0.8 + rng() * 0.4)));
  const kind = isl.kind;
  const palms = n(kind === 'palm' ? 4.5 : kind === 'rock' ? 0.8 : 2.5, 24);
  for (let i = 0; i < palms; i++) {
    at(0.12, 0.85, 0.4, (x, y, z) => {
      if (y >= 6) return;
      const scale = 0.85 + rng() * 0.45, seed = rng();
      tree('palm', x, y, z, scale, (kk) => islandPalm(kk, x, y, z, () => seed, scale));
    });
  }
  const broad = n(kind === 'rock' ? 0.8 : kind === 'wreck' ? 0.5 : 1.6, 16);
  for (let i = 0; i < broad; i++) {
    at(0, 0.7, 1.2, (x, y, z) => {
      const scale = 0.9 + rng() * 0.6, seed = Math.floor(rng() * 2 ** 31);
      tree('broadleaf', x, y, z, scale, (kk) => broadleafTree(kk, x, y, z, mulberry32(seed), scale));
    });
  }
  for (let i = 0; i < n(kind === 'palm' ? 5 : 3, 26); i++) at(0.1, 0.85, 0.5, (x, y, z) => fern(k, x, y, z, rng, 0.8 + rng() * 0.5));
  for (let i = 0; i < n(2.5, 18); i++) at(0.1, 0.8, 0.5, (x, y, z) => bush(k, x, y - 0.12, z, rng, 0.8 + rng() * 0.4, rng() < 0.4));
  for (let i = 0; i < n(kind === 'rock' ? 9 : 3, 40); i++) {
    const size = 0.4 + rng() * (kind === 'rock' ? 1.6 : 0.7);
    at(0.05, 0.95, size * 0.8, (x, y, z) => stone(k, x, y, z, size, rng));
  }
  // boulders crowning the high hills
  for (const p of isl.peaks) {
    if (p.flat || p.h < 3) continue;
    for (let i = 0; i < 3 + Math.floor(rng() * 4); i++) {
      const a = rng() * 6.28, d = rng() * p.r * isl.r * 0.35;
      const x = p.x * isl.r + Math.cos(a) * d, z = p.z * isl.r + Math.sin(a) * d;
      const size = 0.8 + rng() * 1.4;
      const y = footing(surf, x, z, size * 0.6);
      if (y !== null) stone(k, x, y, z, size, rng, '#a9b0a6');
    }
  }
  if (isl.kind === 'wreck') {
    // a fishing boat that never made it home, keeled over and half buried in the beach
    at(0.6, 0.85, 2.2, (x, y, z, th) => {
      k.with({ x, y: y + 0.25, z, ry: -th + 0.6, rx: 0.35, rz: 0.1 }, () => hull(k, 6.8, 2.5, 1.0, '#7f6a55', '#8a6f52'));
      // bare ribs where the stern planking has rotted away
      for (let i = 0; i < 4; i++) k.with({ x, y: y + 0.25, z, ry: -th + 0.6, rx: 0.35 }, () => k.add(new THREE.TorusGeometry(0.95, 0.07, 5, 10, Math.PI), '#6f5a45', { x: -3.7 - i * 0.55, y: -0.05, rx: Math.PI, ry: Math.PI / 2 }));
      const mx = x - Math.cos(th) * 0.4, mz = z - Math.sin(th) * 0.4;
      k.cyl(0.08, 0.1, 3.4, '#6f4b31', { x: mx, y: y + 1.0, z: mz, rz: 0.75, ry: -th }, 6);
      const cx = x - Math.cos(th + 0.6) * 2.6, cz = z - Math.sin(th + 0.6) * 2.6;
      const ch = footing(surf, cx, cz, 0.4);
      if (ch !== null && ch > 0.2) crate(k, cx, ch - 0.12, cz, 0.5, rng());
      const bx = x + Math.cos(th - 0.9) * 2.4, bz = z + Math.sin(th - 0.9) * 2.4;
      const bh = footing(surf, bx, bz, 0.4);
      if (bh !== null && bh > 0.2) barrel(k, bx, bh - 0.12, bz, '#7f8f6a');
    });
  }
  if (isl.kind === 'ruins') {
    const mound = isl.peaks[0];
    ((fn: (x: number, y: number, z: number) => void) => fn(mound.x * isl.r, 0, mound.z * isl.r))((x, _y, z) => {
      // a ring of old columns around a broken altar on the flat-topped mound, each on its own footing
      const cols = Math.min(10, 6 + Math.floor(isl.r / 12));
      for (let i = 0; i < cols; i++) {
        const a = (i / cols) * Math.PI * 2 + rng() * 0.2, r = 2.4 + cols * 0.15;
        const cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r;
        const y0 = footing(surf, cx, cz, 0.35);
        if (y0 === null) continue;
        const h = i % 3 === 1 ? 0.8 + rng() * 0.6 : 2.4 + rng() * 0.8;
        k.cyl(0.38, 0.42, 0.3, C.stoneDark, { x: cx, y: y0 + 0.05, z: cz }, 10);
        k.cyl(0.26, 0.3, h, C.stone, { x: cx, y: y0 + h / 2, z: cz }, 10);
        if (h > 2) k.box(0.75, 0.22, 0.75, C.stoneDark, { x: cx, y: y0 + h + 0.05, z: cz });
        else k.box(0.5, 0.3, 0.4, C.stone, { x: cx + 0.5, y: y0 + 0.05, z: cz + 0.2, ry: rng(), rz: 0.3 }); // the fallen top
      }
      const y0 = footing(surf, x, z, 0.8) ?? 0;
      k.box(1.4, 0.7, 1.0, C.stoneDark, { x, y: y0 + 0.15, z, ry: rng() });
      k.box(0.6, 0.9, 0.5, C.stone, { x: x + 0.2, y: y0 + 0.9, z, ry: rng() });
    });
  }
  const g = k.build();
  g.traverse((o) => ((o as THREE.Mesh).isMesh ? (o.castShadow = true) : 0));
  return { group: g, trees };
}

/** A sawn stump where a tree stood, its pale cut face up. */
function stump(k: Kit, t: IslandTree) {
  const r = (t.kind === 'palm' ? 0.2 : 0.24) * t.scale;
  k.cyl(r * 0.9, r * 1.25, 0.45, t.kind === 'palm' ? '#8a6a48' : '#7a5c3e', { x: t.x, y: t.y - 0.05, z: t.z }, 10);
  k.cyl(r * 0.88, r * 0.88, 0.04, '#e3c99a', { x: t.x, y: t.y + 0.19, z: t.z }, 10);
  k.cyl(r * 0.4, r * 0.4, 0.045, '#c9a877', { x: t.x, y: t.y + 0.19, z: t.z }, 8);
}

/** An island's standing trees in one mesh (stumps for the felled ones), noting each tree's bounds. */
function treeMesh(isl: IslandDef, trees: IslandTree[], felled: (idx: number) => boolean) {
  const k = new Kit();
  const off = new THREE.Vector3(isl.x, 0, isl.z);
  for (const t of trees) {
    if (felled(t.idx)) {
      stump(k, t);
      t.box.makeEmpty();
      continue;
    }
    const m = k.mark();
    t.draw(k);
    k.boundsSince(m, t.box).translate(off);
  }
  const g = k.build();
  g.traverse((o) => ((o as THREE.Mesh).isMesh ? (o.castShadow = true) : 0));
  return g;
}

/** Small models for the things lying on beaches. Each stands on a faint glowing disc. */
function findModel(id: string) {
  const k = new Kit();
  k.cyl(0.5, 0.5, 0.02, '#fff3b0', { y: 0.02 }, 18, true);
  switch (id) {
    case 'coconut':
      for (const [x, z] of [[0, 0], [0.24, 0.1], [0.08, 0.24]]) k.sphere(0.16, '#6f4b31', { x, y: 0.16, z }, 8, 6);
      break;
    case 'driftwood':
      k.cyl(0.11, 0.13, 1.3, '#c9b89a', { rz: Math.PI / 2, y: 0.12, ry: 0.4 }, 7);
      k.cyl(0.08, 0.1, 0.9, '#b8a688', { rz: Math.PI / 2, y: 0.12, z: 0.25, ry: -0.3 }, 7);
      break;
    case 'ropecoil':
      k.add(new THREE.TorusGeometry(0.28, 0.08, 6, 14), C.rope, { y: 0.09, rx: Math.PI / 2 });
      k.add(new THREE.TorusGeometry(0.18, 0.07, 6, 12), C.rope, { y: 0.2, rx: Math.PI / 2 });
      break;
    case 'wreckage':
      k.box(1.0, 0.08, 0.3, C.wood, { y: 0.1, ry: 0.3 });
      k.box(0.3, 0.3, 0.3, C.metal, { y: 0.2, x: 0.2, z: 0.2 });
      k.cyl(0.05, 0.05, 0.7, C.rust, { y: 0.1, rz: Math.PI / 2, z: -0.25 }, 6);
      break;
    case 'shell':
      k.cone(0.2, 0.5, '#f2b8a8', { y: 0.2, rz: -1.2 }, 10);
      k.sphere(0.17, '#f8d4c4', { x: -0.12, y: 0.13 }, 10, 7);
      break;
    case 'seaglass':
      for (const [x, z, c] of [[0, 0, '#7fe0d0'], [0.18, 0.1, '#9fd8ff'], [-0.1, 0.18, '#b8f2c8']] as const) k.box(0.16, 0.08, 0.12, c, { x, y: 0.08, z, ry: x * 9 }, true);
      break;
    case 'coral':
      for (let i = 0; i < 5; i++) k.cyl(0.04, 0.06, 0.5 + (i % 2) * 0.2, '#e0503f', { y: 0.25, rz: (i - 2) * 0.35, rx: (i % 3 - 1) * 0.3 }, 6);
      break;
    case 'bottle':
      k.cyl(0.11, 0.11, 0.42, '#3f9f6a', { y: 0.12, rz: Math.PI / 2 - 0.2 }, 10);
      k.cyl(0.04, 0.06, 0.18, '#3f9f6a', { y: 0.2, x: 0.27, rz: Math.PI / 2 - 0.2 }, 8);
      k.box(0.24, 0.12, 0.02, '#f6eedc', { y: 0.13, rz: -0.2 }, true);
      break;
    case 'amber':
      k.add(new THREE.IcosahedronGeometry(0.2, 0), '#f0a02a', { y: 0.2, ry: 0.5 }, true);
      break;
    case 'chest':
      k.box(0.8, 0.45, 0.5, '#6f4b31', { y: 0.2 });
      for (const x of [-0.28, 0.28]) k.box(0.07, 0.5, 0.53, '#c9a227', { x, y: 0.22 });
      k.box(0.14, 0.16, 0.06, '#e8c65c', { y: 0.28, z: 0.27 }, true);
      break;
    case 'idol':
      k.box(0.32, 0.5, 0.26, '#d9a92a', { y: 0.27 });
      k.sphere(0.2, '#e8c04a', { y: 0.68 }, 10, 8);
      for (const x of [-0.07, 0.07]) k.sphere(0.035, '#ff4a3a', { x, y: 0.7, z: 0.18 }, 6, 5, true);
      break;
    case 'clam':
      k.add(new THREE.SphereGeometry(0.34, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), '#9fb8c0', { y: 0.06, rx: -0.5 });
      k.add(new THREE.SphereGeometry(0.34, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), '#8aa6ae', { y: 0.06, rx: Math.PI });
      k.sphere(0.1, '#fbf7ee', { y: 0.14, z: 0.08 }, 10, 8, true);
      break;
  }
  const g = k.build();
  // a generous invisible hit sphere: finds are small and phones have thumbs
  const hit = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), HIT_MAT);
  hit.position.y = 0.4;
  g.add(hit);
  return g;
}

/** The finds an island rolls (stable per island: the same spots and items each visit). */
function rollFinds(isl: IslandDef, surf: Surface) {
  const rng = mulberry32(isl.seed + 23);
  const n = Math.min(12, 3 + Math.floor(rng() * 3) + Math.floor(isl.r / 9));
  const pool = FINDS.filter((f) => !f.minOff || isl.off >= f.minOff);
  const w = pool.map((f) => f.weight * (f.favours === isl.kind ? 2.5 : 1));
  const total = w.reduce((a, b) => a + b, 0);
  const out: { find: FindDef; x: number; z: number; h: number }[] = [];
  for (let i = 0; i < n; i++) {
    let r = rng() * total;
    let find = pool[0];
    for (let j = 0; j < pool.length; j++) if ((r -= w[j]) <= 0) { find = pool[j]; break; }
    const p = landSpot(isl, surf, rng, 0.25, 0.85, 0.3);
    if (p) out.push({ find, x: p.x, z: p.z, h: (surf(p.x, p.z) ?? p.h) });
  }
  return out;
}

export class Islands {
  group = new THREE.Group();
  private loaded = new Map<string, Loaded>();
  private falling: Falling[] = [];
  private t = 0;
  private respawnT = 0;
  /** Islands nearest the camera, for the water shader. */
  nearest: IslandDef[] = [];

  constructor(private store: Store, private particles: Particles) {
    // islands already standing when the palms and rocks arrive get them straight away
    loadPack(FLORA_URL).then((p) => {
      if (!p) return;
      for (const l of this.loaded.values()) {
        l.group.remove(l.scenery);
        disposeGroup(l.scenery);
        const sc = scenery(l.isl, l.surf);
        l.scenery = sc.group;
        l.trees = sc.trees;
        l.scenery.traverse((o) => ((o as THREE.Mesh).isMesh ? (o.castShadow = l.shadows) : 0));
        l.group.add(l.scenery);
        this.rebuildTrees(l);
      }
    });
  }

  get items() {
    const out: IslandItem[] = [];
    for (const l of this.loaded.values()) out.push(...l.items);
    return out;
  }
  /** Ground meshes, trees and finds that a tap can hit. */
  get pickables() {
    const out: THREE.Object3D[] = [];
    for (const l of this.loaded.values()) {
      out.push(l.ground);
      if (l.treeMesh) out.push(l.treeMesh);
      for (const it of l.items) out.push(it.obj);
    }
    return out;
  }

  /** The standing tree a tap landed on: one whose crown holds the hit point, or whose trunk is right by it. */
  treeAt(p: THREE.Vector3): IslandTree | undefined {
    let best: IslandTree | undefined, bd = Infinity;
    const box = new THREE.Box3();
    for (const l of this.loaded.values()) {
      for (const t of l.trees) {
        if (t.box.isEmpty()) continue;
        const d = Math.hypot(p.x - t.pos.x, p.z - t.pos.z);
        const inCrown = p.y > t.pos.y + 0.6 && box.copy(t.box).expandByScalar(0.2).containsPoint(p);
        if ((inCrown || d < 1.0) && d < bd) (bd = d), (best = t);
      }
    }
    return best;
  }

  private rebuildTrees(l: Loaded) {
    if (l.treeMesh) {
      l.group.remove(l.treeMesh);
      disposeGroup(l.treeMesh);
    }
    const mesh = treeMesh(l.isl, l.trees, (idx) => this.store.isChopped(l.isl.key, idx));
    mesh.traverse((o) => ((o as THREE.Mesh).isMesh ? (o.castShadow = l.shadows) : 0));
    l.group.add(mesh);
    l.treeMesh = mesh;
  }

  /** Bring a tree down (the Store has already credited the wood): a stump stays, the rest topples away from `from`. */
  fell(t: IslandTree, from: THREE.Vector3) {
    const l = this.loaded.get(t.isl.key);
    if (!l) return;
    this.rebuildTrees(l);
    const k = new Kit();
    k.with({ x: -t.x, y: -t.y, z: -t.z }, () => t.draw(k));
    const obj = k.build();
    obj.traverse((o) => ((o as THREE.Mesh).isMesh ? (o.castShadow = true) : 0));
    obj.position.set(t.x, t.y, t.z);
    l.group.add(obj);
    const away = new THREE.Vector3(t.pos.x - from.x, 0, t.pos.z - from.z);
    if (away.lengthSq() < 1e-4) away.set(1, 0, 0);
    away.normalize();
    // tip about the horizontal axis square to `away`, so the crown swings away from the player
    this.falling.push({ obj, t: 0, axis: new THREE.Vector3(away.z, 0, -away.x) });
  }

  /** Wood chips flying off the trunk toward whoever is swinging the axe. */
  chips(t: IslandTree, toward: THREE.Vector3) {
    const dx = toward.x - t.pos.x, dz = toward.z - t.pos.z, d = Math.hypot(dx, dz) || 1;
    for (let i = 0; i < 9; i++) {
      this.particles.emit({
        x: t.pos.x + (dx / d) * 0.25, y: t.pos.y + 0.8, z: t.pos.z + (dz / d) * 0.25,
        vx: (dx / d) * (1 + Math.random() * 2) + (Math.random() - 0.5) * 2, vy: 1.5 + Math.random() * 2.5, vz: (dz / d) * (1 + Math.random() * 2) + (Math.random() - 0.5) * 2,
        grav: 9, life: 0.7, size: 0.1, color: i % 3 ? '#e3c99a' : '#8a6a48',
      });
    }
  }

  /** Ground height as rendered at a world point (for feet on the sand), or null off any island. */
  groundAt(x: number, z: number): number | null {
    for (const l of this.loaded.values()) {
      if (Math.hypot(x - l.isl.x, z - l.isl.z) > reach(l.isl)) continue;
      return l.surf(x - l.isl.x, z - l.isl.z);
    }
    return null;
  }

  itemFromObject(o: THREE.Object3D | null): IslandItem | undefined {
    for (const l of this.loaded.values()) for (const it of l.items) for (let c = o; c; c = c.parent) if (c === it.obj) return it;
    return undefined;
  }
  islandFromObject(o: THREE.Object3D | null): IslandDef | undefined {
    for (const l of this.loaded.values()) {
      if (o === l.ground || this.itemFromObject(o)?.isl === l.isl) return l.isl;
      for (let c = o; c; c = c.parent) if (c === l.treeMesh) return l.isl;
    }
    return undefined;
  }

  private load(isl: IslandDef): Loaded {
    const group = new THREE.Group();
    group.position.set(isl.x, 0, isl.z);
    const { mesh: ground, surf } = groundMesh(isl);
    const { group: props, trees } = scenery(isl, surf);
    // the slope below the shelf, down into the deep (not tappable: it is no place to land)
    const apron = radialFloor(Math.max(48, Math.round((Math.PI * 2 * isl.r) / 2)), 7, (j, th) => islandR(isl, th) + isl.skirt + (j / 7) * (SLOPE + 4),
      (x, z) => islandFloor(isl, isl.x + x, isl.z + z),
      (x, z, h, c) => c.copy(DEEP).lerp(SILT, smoothstep(6, 18, -h)).multiplyScalar(0.94 + 0.1 * noise2((isl.x + x) * 0.7, (isl.z + z) * 0.7, 9)), GROUND_MAT);
    group.add(ground, apron, props, createIslandReef(isl, surf));
    const l: Loaded = { isl, group, ground, scenery: props, trees, treeMesh: null, shadows: true, surf, items: [] };
    this.rebuildTrees(l);
    this.spawnItems(l);
    this.group.add(group);
    this.loaded.set(isl.key, l);
    return l;
  }

  private spawnItems(l: Loaded) {
    for (const it of l.items) {
      l.group.remove(it.obj);
      disposeGroup(it.obj);
    }
    l.items = [];
    rollFinds(l.isl, l.surf).forEach((f, idx) => {
      if (this.store.isLooted(l.isl.key, idx)) return;
      const obj = findModel(f.find.id);
      obj.position.set(f.x, f.h, f.z);
      l.group.add(obj);
      l.items.push({ isl: l.isl, idx, find: f.find, pos: new THREE.Vector3(l.isl.x + f.x, f.h, l.isl.z + f.z), obj, phase: Math.random() * 6 });
    });
  }

  private unload(l: Loaded) {
    this.group.remove(l.group);
    disposeGroup(l.group);
    this.loaded.delete(l.isl.key);
  }

  /** Take a find off the beach (the Store has already credited it). */
  remove(it: IslandItem) {
    const l = this.loaded.get(it.isl.key);
    if (!l) return;
    l.group.remove(it.obj);
    disposeGroup(it.obj);
    l.items = l.items.filter((x) => x !== it);
    for (let i = 0; i < 16; i++) this.particles.emit({ x: it.pos.x, y: it.pos.y + 0.4, z: it.pos.z, vx: (Math.random() - 0.5) * 2.5, vy: 2 + Math.random() * 2, vz: (Math.random() - 0.5) * 2.5, grav: 6, life: 0.8, size: 0.14, color: '#fff3b0' });
  }

  update(dt: number, center: THREE.Vector3) {
    this.t += dt;
    const near = islandsNear(center.x, center.z, DROP_R);
    for (const isl of near) {
      if (!this.loaded.has(isl.key) && Math.hypot(isl.x - center.x, isl.z - center.z) < LOAD_R) this.load(isl);
    }
    for (const l of [...this.loaded.values()]) {
      if (Math.hypot(l.isl.x - center.x, l.isl.z - center.z) > DROP_R) this.unload(l);
    }
    this.nearest = near.slice(0, 8);
    // only islands near the camera cast shadows: a forest is a lot of geometry to draw twice
    for (const l of this.loaded.values()) {
      const want = Math.hypot(l.isl.x - center.x, l.isl.z - center.z) < l.isl.r + 70;
      if (want !== l.shadows) {
        l.shadows = want;
        l.scenery.traverse((o) => ((o as THREE.Mesh).isMesh ? (o.castShadow = want) : 0));
        l.treeMesh?.traverse((o) => ((o as THREE.Mesh).isMesh ? (o.castShadow = want) : 0));
      }
    }

    // felled trees: lean slowly, then crash over, then sink into the ground
    for (const f of this.falling) {
      f.t += dt;
      f.obj.quaternion.setFromAxisAngle(f.axis, Math.min(Math.PI / 2 - 0.08, 0.06 + f.t * f.t * 2.2));
      if (f.t > 1.3) {
        f.obj.scale.setScalar(Math.max(0.01, 1 - (f.t - 1.3) / 0.7));
        f.obj.position.y -= dt * 0.8;
      }
    }
    for (const f of this.falling) {
      if (f.t <= 2.0) continue;
      f.obj.parent?.remove(f.obj);
      disposeGroup(f.obj);
    }
    this.falling = this.falling.filter((f) => f.t <= 2.0);

    // the tide brings new finds to beaches you emptied a while ago
    this.respawnT += dt;
    if (this.respawnT > 5) {
      this.respawnT = 0;
      for (const l of this.loaded.values()) {
        const want = rollFinds(l.isl, l.surf).filter((_, idx) => !this.store.isLooted(l.isl.key, idx)).length;
        if (want > l.items.length) this.spawnItems(l);
        // and felled trees grow back
        if (l.trees.some((t) => t.box.isEmpty() && !this.store.isChopped(l.isl.key, t.idx))) this.rebuildTrees(l);
      }
    }

    for (const l of this.loaded.values()) {
      for (const it of l.items) {
        it.obj.position.y = it.pos.y + 0.05 + Math.sin(this.t * 2 + it.phase) * 0.06;
        it.obj.rotation.y += dt * 0.6;
        if (Math.random() < dt * 1.5) this.particles.emit({ x: it.pos.x + (Math.random() - 0.5) * 0.6, y: it.pos.y + 0.3, z: it.pos.z + (Math.random() - 0.5) * 0.6, vy: 0.7, life: 0.9, size: 0.12, color: '#fff6c8', alpha: 0.9 });
      }
    }
  }
}
