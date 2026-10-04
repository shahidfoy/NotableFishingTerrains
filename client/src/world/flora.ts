// Island plants and rocks. Palms get a curved, ringed trunk and real fronds: each frond is a
// folded ribbon (a V-shaped leaf blade with a serrated edge) that arches up and droops, built as a
// two-sided strip so it reads from every angle. Broadleaf trees are clusters of faceted canopy
// blobs, ferns are short fronds fanned at ground level, and rocks are lumpy, weathered stones.
// Palms and stones prefer the Blender-built models in flora.glb (tools/blender/flora_pack.py) once
// it has loaded; each takes exactly one number from the island's rng either way, so an island's
// layout doesn't depend on whether the pack had arrived when it was built.

import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng, mulberry32, noise2 } from '../util/math';
import { Kit, shade } from './Kit';
import { baked, ready, variants } from './Models';

export const FLORA_URL = './models/flora.glb';
const STONE = '#b9c2b8';
const _c = new THREE.Color();

/** A baked model for one of the pack's variants, picked by `r`. */
function pick(prefix: string, r: Rng) {
  const pack = ready(FLORA_URL);
  const names = variants(pack, prefix);
  return names.length ? baked(pack, names[Math.floor(r() * names.length)]) : null;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const LEAF = ['#5e9f4c', '#6fb34f', '#4f8f3f', '#7dbb5b'];

/** A folded leaf blade arching out from `base` toward `yaw`, drooping at the tip. */
function frond(k: Kit, base: THREE.Vector3, yaw: number, len: number, width: number, rise: number, droop: number, color: string) {
  const N = 7; // enough to curve; islands carry hundreds of these
  const dx = Math.cos(yaw), dz = Math.sin(yaw);
  const sx = -dz, sz = dx; // horizontal, across the blade
  const pos: number[] = [];
  const c: THREE.Vector3[] = [], l: THREE.Vector3[] = [], r: THREE.Vector3[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const d = len * t;
    const y = len * (rise * t - droop * t * t);
    const p = V(base.x + dx * d, base.y + y, base.z + dz * d);
    // leaflets: widest a third of the way out, a sawtooth edge, folded down along the midrib
    const w = width * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.1)), 0.7) * (i % 2 ? 1 : 0.72);
    const fold = w * 0.45;
    c.push(p);
    l.push(V(p.x + sx * w, p.y - fold, p.z + sz * w));
    r.push(V(p.x - sx * w, p.y - fold, p.z - sz * w));
  }
  const tri = (a: THREE.Vector3, b: THREE.Vector3, d: THREE.Vector3) => {
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, d.x, d.y, d.z);
    pos.push(a.x, a.y, a.z, d.x, d.y, d.z, b.x, b.y, b.z); // back face
  };
  for (let i = 0; i < N; i++) {
    tri(c[i], l[i], c[i + 1]);
    tri(l[i], l[i + 1], c[i + 1]);
    tri(c[i], c[i + 1], r[i]);
    tri(r[i], c[i + 1], r[i + 1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  k.add(g, color);
}

/** A coconut palm. `y` is the ground height under it (the trunk base sinks a little into it). */
export function islandPalm(k: Kit, x: number, y: number, z: number, island: Rng, scale = 1) {
  const rng = mulberry32(Math.floor(island() * 2 ** 31));
  const model = pick('palm_', rng);
  if (model) {
    k.addBaked(model, { x, y, z, ry: rng() * Math.PI * 2, s: scale * (0.88 + rng() * 0.26) }, 0.92 + rng() * 0.16);
    return;
  }
  const h = (4.2 + rng() * 2.2) * scale;
  const lean = 0.25 + rng() * 0.45;
  const dir = rng() * Math.PI * 2;
  const segs = 9;
  let prev = V(x, y - 0.4, z);
  // flared root collar
  k.cyl(0.26 * scale, 0.42 * scale, 0.5, shade('#8a6a48', 0.9), { x, y: y - 0.1, z }, 10);
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const off = lean * h * (t * t * 0.9);
    const p = V(x + Math.cos(dir) * off, y + h * t, z + Math.sin(dir) * off);
    const r = (0.22 - 0.08 * t) * scale;
    k.beam(prev, p, r * 2, i % 2 ? '#9c7a55' : '#8a6a48');
    // the ring scars of old fronds
    k.cyl(r * 1.12, r * 1.12, 0.07, '#7a5c3e', { x: p.x, y: p.y - 0.05, z: p.z }, 8);
    prev = p;
  }
  const top = prev;
  const n = 8 + Math.floor(rng() * 3);
  const base = pick4(rng);
  for (let f = 0; f < n; f++) {
    const a = (f / n) * Math.PI * 2 + rng() * 0.35;
    frond(k, top, a, (2.4 + rng() * 0.9) * scale, 0.42 * scale, 0.55 + rng() * 0.25, 1.15 + rng() * 0.35, shade(base, 0.85 + rng() * 0.3));
  }
  for (let f = 0; f < 2; f++) frond(k, top, rng() * 6.28, 1.4 * scale, 0.28 * scale, 1.2, 0.5, shade(base, 1.15)); // young fronds, still upright
  for (let i = 0; i < 4; i++) k.sphere(0.15 * scale, i % 2 ? '#6b4a2b' : '#7d8a3a', { x: top.x + Math.cos(i * 1.7) * 0.22 * scale, y: top.y - 0.22 * scale, z: top.z + Math.sin(i * 1.7) * 0.22 * scale }, 7, 6);
}

const pick4 = (rng: Rng) => LEAF[Math.floor(rng() * LEAF.length)];

/** A round-crowned broadleaf tree (sea grape, almond): faceted canopy blobs on a forked trunk. */
export function broadleafTree(k: Kit, x: number, y: number, z: number, rng: Rng, scale = 1) {
  const h = (2.2 + rng() * 1.2) * scale;
  const top = V(x + (rng() - 0.5) * 0.4, y + h, z + (rng() - 0.5) * 0.4);
  k.beam(V(x, y - 0.3, z), top, 0.34 * scale, '#7a5c3e');
  const canopy = rng() < 0.5 ? '#4f8f3f' : '#5e9f4c';
  for (let i = 0; i < 2; i++) {
    const a = rng() * 6.28;
    const b = V(top.x + Math.cos(a) * 0.9 * scale, top.y + 0.5 * scale, top.z + Math.sin(a) * 0.9 * scale);
    k.beam(V(top.x, top.y - 0.4 * scale, top.z), b, 0.16 * scale, '#7a5c3e');
  }
  const blobs = 4 + Math.floor(rng() * 3);
  for (let i = 0; i < blobs; i++) {
    const a = (i / blobs) * Math.PI * 2 + rng();
    const d = i === 0 ? 0 : (0.7 + rng() * 0.6) * scale;
    const s = (i === 0 ? 1.35 : 0.85 + rng() * 0.4) * scale;
    k.add(new THREE.IcosahedronGeometry(1, 1), shade(canopy, 0.85 + rng() * 0.3), {
      x: top.x + Math.cos(a) * d, y: top.y + 0.6 * scale + (i === 0 ? 0.4 : rng() * 0.5) * scale, z: top.z + Math.sin(a) * d,
      sx: s, sy: s * 0.72, sz: s, ry: rng() * 6,
    });
  }
}

/** A low fan of fern fronds, for the ground between trees. */
export function fern(k: Kit, x: number, y: number, z: number, rng: Rng, scale = 1) {
  const base = V(x, y + 0.05, z);
  const n = 5 + Math.floor(rng() * 2);
  const color = pick4(rng);
  for (let f = 0; f < n; f++) frond(k, base, (f / n) * 6.28 + rng() * 0.4, (0.9 + rng() * 0.4) * scale, 0.2 * scale, 0.9, 1.1, shade(color, 0.9 + rng() * 0.3));
}

/** A lumpy weathered stone, sunk into the ground so it never perches. */
export function stone(k: Kit, x: number, y: number, z: number, size: number, island: Rng, color = STONE) {
  const rng = mulberry32(Math.floor(island() * 2 ** 31));
  const model = pick('rock_', rng);
  if (model) {
    // the pack's rocks are painted for the default stone; darker callers darken them to match
    const tint = (_c.set(color).getHSL({ h: 0, s: 0, l: 0 }).l / _c.set(STONE).getHSL({ h: 0, s: 0, l: 0 }).l) * (0.88 + rng() * 0.22);
    const s = size * (0.85 + rng() * 0.3);
    k.addBaked(model, { x, y: y + size * 0.05, z, ry: rng() * Math.PI * 2, sx: s, sy: s * (0.75 + rng() * 0.4), sz: s }, tint);
    return;
  }
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, size > 1 ? 2 : 1);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const seed = rng() * 100;
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
    const m = 1 + noise2(vx * 1.4 + seed, vz * 1.4 + vy, 3) * 0.22 + noise2(vx * 3.1, vz * 3.1 + seed, 7) * 0.07;
    pos.setXYZ(i, vx * m, Math.max(vy * m, -0.5), vz * m);
  }
  g.computeVertexNormals();
  k.add(g, shade(color, 0.85 + rng() * 0.25), { x, y: y - size * 0.25, z, sx: size * (0.9 + rng() * 0.4), sy: size * (0.55 + rng() * 0.35), sz: size * (0.9 + rng() * 0.4), ry: rng() * 6 });
}
