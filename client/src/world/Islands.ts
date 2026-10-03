// Island scenery and beach pickups. Islands near the camera are built on demand (a radial ground
// mesh with its own sandy shelf, plus palms, rocks, a wreck or old ruins) and dropped again once
// you sail away. Each island scatters a few finds on its beaches; picked spots stay empty until
// the tide brings something new (FIND_RESPAWN_MS).

import * as THREE from 'three';
import { FINDS, FindDef } from '../data/content';
import { hull } from '../city/boatModels';
import { C, barrel, bush, crate } from '../city/props';
import { Store } from '../state/Store';
import { Rng, mulberry32, noise2, smoothstep } from '../util/math';
import { Particles } from './Effects';
import { IslandDef, islandHeight, islandR, islandsNear } from './islandField';
import { broadleafTree, fern, islandPalm, stone } from './flora';
import { Kit, disposeGroup } from './Kit';

export interface IslandItem { isl: IslandDef; idx: number; find: FindDef; pos: THREE.Vector3; obj: THREE.Group; phase: number }
interface Loaded { isl: IslandDef; group: THREE.Group; ground: THREE.Mesh; surf: Surface; items: IslandItem[] }

const LOAD_R = 260;
const DROP_R = 320;

const SAND = new THREE.Color('#e2c78f');
const WET = new THREE.Color('#cdb27a');
const DEEP = new THREE.Color('#6fb3aa');
const GRASS = new THREE.Color('#7dbb5b');
const GRASS2 = new THREE.Color('#5e9f4c');
const ROCK = new THREE.Color('#a9b0a6');

const GROUND_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
const HIT_MAT = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });

const S = 64, LAND = 14, SHELF = 7;

/** Radial ground mesh: land rings out to the shore, then the shelf down to the deep. Also returns
 *  `surf`, the height of the mesh *as rendered* at a local (x, z): props and feet stand on that
 *  rather than the smooth height formula the coarse mesh only approximates (which is what left
 *  trees and rocks hovering over the sand). */
function groundMesh(isl: IslandDef): { mesh: THREE.Mesh; surf: Surface } {
  const rings = LAND + SHELF;
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  for (let j = 0; j <= rings; j++) {
    for (let k = 0; k < S; k++) {
      const th = (k / S) * Math.PI * 2;
      const R = islandR(isl, th);
      const dist = j <= LAND ? R * Math.max(0.002, j / LAND) : R + ((j - LAND) / SHELF) * isl.skirt;
      const x = Math.cos(th) * dist, z = Math.sin(th) * dist;
      const wx = isl.x + x, wz = isl.z + z;
      const h = islandHeight(isl, wx, wz);
      pos.push(x, h, z);
      if (h < 0) c.copy(WET).lerp(DEEP, smoothstep(0.3, 5.5, -h));
      else if (h < 0.62) c.copy(SAND);
      else {
        c.copy(GRASS).lerp(GRASS2, 0.5 + 0.5 * noise2(wx * 0.3, wz * 0.3, 5));
        if (isl.kind === 'rock' || h > 3.2) c.lerp(ROCK, smoothstep(1.6, 3.4, h) * (isl.kind === 'rock' ? 1 : 0.6));
        if (isl.kind === 'ruins') c.lerp(SAND, 0.25);
      }
      c.multiplyScalar(0.95 + 0.08 * noise2(wx * 0.8, wz * 0.8, 9));
      col.push(c.r, c.g, c.b);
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
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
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
  const at = (f0: number, f1: number, r: number, fn: (x: number, y: number, z: number, th: number) => void) => {
    const p = landSpot(isl, surf, rng, f0, f1, r);
    if (p) fn(p.x, p.h, p.z, p.th);
  };
  const lush = isl.kind === 'palm';
  const palms = lush ? 4 + Math.floor(rng() * 4) : isl.kind === 'rock' ? 1 : 2 + Math.floor(rng() * 2);
  for (let i = 0; i < palms; i++) at(0.15, 0.7, 0.4, (x, y, z) => islandPalm(k, x, y, z, rng, 0.85 + rng() * 0.4));
  const trees = lush ? 1 + Math.floor(rng() * 3) : isl.kind === 'ruins' ? 2 : 1;
  for (let i = 0; i < trees; i++) at(0, 0.45, 1.2, (x, y, z) => broadleafTree(k, x, y, z, rng, 0.9 + rng() * 0.5));
  for (let i = 0; i < (lush ? 6 : 3); i++) at(0.1, 0.75, 0.5, (x, y, z) => fern(k, x, y, z, rng, 0.8 + rng() * 0.5));
  for (let i = 0; i < 2 + Math.floor(rng() * 3); i++) at(0.1, 0.7, 0.5, (x, y, z) => bush(k, x, y - 0.12, z, rng, 0.8 + rng() * 0.4, rng() < 0.4));
  const rocks = isl.kind === 'rock' ? 10 : 4;
  for (let i = 0; i < rocks; i++) {
    const size = 0.4 + rng() * (isl.kind === 'rock' ? 1.5 : 0.6);
    at(0.05, 0.95, size * 0.8, (x, y, z) => stone(k, x, y, z, size, rng));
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
    at(0, 0.3, 3, (x, _y, z) => {
      // a ring of old columns around a broken altar, each standing on its own footing
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + rng() * 0.2, r = 2.4;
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
  const n = 3 + Math.floor(rng() * 3) + (isl.r > 14 ? 1 : 0);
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
  private t = 0;
  private respawnT = 0;
  /** Islands nearest the camera, for the water shader. */
  nearest: IslandDef[] = [];

  constructor(private store: Store, private particles: Particles) {}

  get items() {
    const out: IslandItem[] = [];
    for (const l of this.loaded.values()) out.push(...l.items);
    return out;
  }
  /** Ground meshes and finds that a tap can hit. */
  get pickables() {
    const out: THREE.Object3D[] = [];
    for (const l of this.loaded.values()) {
      out.push(l.ground);
      for (const it of l.items) out.push(it.obj);
    }
    return out;
  }

  /** Ground height as rendered at a world point (for feet on the sand), or null off any island. */
  groundAt(x: number, z: number): number | null {
    for (const l of this.loaded.values()) {
      if (Math.hypot(x - l.isl.x, z - l.isl.z) > l.isl.r * 1.3 + l.isl.skirt) continue;
      return l.surf(x - l.isl.x, z - l.isl.z);
    }
    return null;
  }

  itemFromObject(o: THREE.Object3D | null): IslandItem | undefined {
    for (const l of this.loaded.values()) for (const it of l.items) for (let c = o; c; c = c.parent) if (c === it.obj) return it;
    return undefined;
  }
  islandFromObject(o: THREE.Object3D | null): IslandDef | undefined {
    for (const l of this.loaded.values()) if (o === l.ground || this.itemFromObject(o)?.isl === l.isl) return l.isl;
    return undefined;
  }

  private load(isl: IslandDef): Loaded {
    const group = new THREE.Group();
    group.position.set(isl.x, 0, isl.z);
    const { mesh: ground, surf } = groundMesh(isl);
    group.add(ground, scenery(isl, surf));
    const l: Loaded = { isl, group, ground, surf, items: [] };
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

    // the tide brings new finds to beaches you emptied a while ago
    this.respawnT += dt;
    if (this.respawnT > 5) {
      this.respawnT = 0;
      for (const l of this.loaded.values()) {
        const want = rollFinds(l.isl, l.surf).filter((_, idx) => !this.store.isLooted(l.isl.key, idx)).length;
        if (want > l.items.length) this.spawnItems(l);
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
