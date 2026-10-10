// Life on the home seabed: coral heads on the reef shallows and scattered bommies, sponges, sea
// fans and anemones, seagrass meadows, kelp groves in the deep sand, and starfish, urchins and
// shells for detail. Everything is procedural and seeded, so the reef is the same every visit.
// It is merged into a handful of meshes per chunk of seabed (so the camera culls what it can't
// see): one that stands still and one that sways in the swell (see Underwater.ts).

import * as THREE from 'three';
import { mulberry32, noise2, Rng } from '../util/math';
import type { IslandKind } from '../data/content';
import { IslandDef, islandR } from './islandField';
import { BankDef, bankR, islandFloor } from './Seafloor';
import { REEFS, ROCKS, WORLD, groundHeight, homeFloor, terrainHeight } from './Terrain';
import { underwater } from './Underwater';

const CORAL = ['#ff7a6e', '#ff9e5e', '#f6c85f', '#c77dff', '#6fc3ff', '#ff6fb5', '#8ee59b', '#e85d75', '#ffb38a'];
const FAN = ['#b94bd6', '#e8505b', '#ff8c42', '#f2c14e', '#7b5cff'];
const SPONGE = ['#f2a541', '#e05d5d', '#a56cc1', '#f6d55c', '#5fb49c'];
const ANEMONE = ['#ff8fc2', '#c49bff', '#7ee0c2', '#ffd27a', '#ff9f80'];
const GRASS = ['#5f9f4f', '#6fb35a', '#4f8a44', '#86b85c'];
const KELP = ['#8a8a3a', '#9c8f3f', '#7a8a3c', '#a39a48'];
const STAR = ['#ff7043', '#e53950', '#ffb347', '#5c6bc0', '#d4566f'];

const CHUNK = 34; // metres; WORLD (170) is five chunks across

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _c = new THREE.Color();
const _nm = new THREE.Matrix3();
const _q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/** Non-indexed position/normal arrays of a unit shape, made once and stamped many times. */
interface Tpl { pos: Float32Array; nrm: Float32Array }
const tplCache = new Map<string, Tpl>();
function tpl(key: string, make: () => THREE.BufferGeometry): Tpl {
  let t = tplCache.get(key);
  if (!t) {
    let g = make();
    if (g.index) g = g.toNonIndexed();
    g.computeVertexNormals();
    t = { pos: g.attributes.position.array as Float32Array, nrm: g.attributes.normal.array as Float32Array };
    tplCache.set(key, t);
    g.dispose();
  }
  return t;
}
// kept light: there are thousands of these on the seabed, and phones have to draw them
const CYL = () => tpl('cyl', () => new THREE.CylinderGeometry(1, 1, 1, 5, 1, true).translate(0, 0.5, 0));
const TUBE = () => tpl('tube', () => new THREE.CylinderGeometry(1, 0.8, 1, 8, 1, true).translate(0, 0.5, 0));
const BALL = () => tpl('ball', () => new THREE.IcosahedronGeometry(1, 0));
const DOME = () => tpl('dome', () => new THREE.SphereGeometry(1, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2));
const CONE = () => tpl('cone', () => new THREE.ConeGeometry(1, 1, 5).translate(0, 0.5, 0));
const DISC = () => tpl('disc', () => {
  const g = new THREE.CylinderGeometry(1, 0.85, 1, 12, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i)), r = Math.hypot(p.getX(i), p.getZ(i));
    p.setY(i, p.getY(i) + Math.sin(a * 5) * 0.35 * r); // a wavy plate rim
  }
  return g;
});
const STARFISH = () => tpl('star', () => {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2, r = i % 2 ? 0.38 : 1;
    if (i) s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.moveTo(r, 0);
  }
  return new THREE.ExtrudeGeometry(s, { depth: 0.18, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.1, bevelSegments: 1 }).rotateX(-Math.PI / 2);
});

/** One growing mesh: positions, normals, colours and sway (metres, phase) per vertex. */
class Bed {
  pos: number[] = [];
  nrm: number[] = [];
  col: number[] = [];
  sway: number[] = [];

  /**
   * Stamp a template under matrix `m`. `color` is a colour or a function of the vertex's local
   * position; sway grows from 0 at `y0` to `amp` at `y0 + h` (world heights).
   */
  stamp(t: Tpl, m: THREE.Matrix4, color: string | ((l: THREE.Vector3) => THREE.Color), sw?: { amp: number; y0: number; h: number; ph: number }) {
    _nm.getNormalMatrix(m);
    const fixed = typeof color === 'string' ? _c.set(color).clone() : null;
    const l = new THREE.Vector3();
    for (let i = 0; i < t.pos.length; i += 3) {
      l.set(t.pos[i], t.pos[i + 1], t.pos[i + 2]);
      _v.copy(l).applyMatrix4(m);
      _n.set(t.nrm[i], t.nrm[i + 1], t.nrm[i + 2]).applyMatrix3(_nm).normalize();
      this.pos.push(_v.x, _v.y, _v.z);
      this.nrm.push(_n.x, _n.y, _n.z);
      const c = fixed ?? (color as (l: THREE.Vector3) => THREE.Color)(l);
      this.col.push(c.r, c.g, c.b);
      const k = sw ? Math.max(0, Math.min(1, (_v.y - sw.y0) / sw.h)) : 0;
      this.sway.push(sw ? sw.amp * k * k : 0, sw ? sw.ph : 0);
    }
  }

  /** A flat, tapering strip (a blade of grass or a kelp frond) through `pts`, its width per point. */
  ribbon(pts: THREE.Vector3[], widths: number[], side: THREE.Vector3, color: string, tip: string, sw: { amp: number; y0: number; h: number; ph: number }) {
    const a = new THREE.Color(color), b = new THREE.Color(tip);
    const L: THREE.Vector3[] = [], R: THREE.Vector3[] = [];
    pts.forEach((p, i) => {
      L.push(p.clone().addScaledVector(side, widths[i]));
      R.push(p.clone().addScaledVector(side, -widths[i]));
    });
    for (let i = 0; i < pts.length - 1; i++) {
      const quad = [L[i], R[i], L[i + 1], R[i], R[i + 1], L[i + 1]];
      const e1 = R[i].clone().sub(L[i]), e2 = L[i + 1].clone().sub(L[i]);
      const n = e1.cross(e2).normalize();
      if (n.y < 0) n.negate(); // light the blade as if it faced the sky (it is double-sided)
      quad.forEach((p, k) => {
        const t = (i + (k === 2 || k === 4 || k === 5 ? 1 : 0)) / (pts.length - 1);
        _c.copy(a).lerp(b, t);
        this.pos.push(p.x, p.y, p.z);
        this.nrm.push(n.x, n.y, n.z);
        this.col.push(_c.r, _c.g, _c.b);
        const k2 = Math.max(0, Math.min(1, (p.y - sw.y0) / sw.h));
        this.sway.push(sw.amp * k2 * k2, sw.ph);
      });
    }
  }

  build(mat: THREE.Material) {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aSway', new THREE.Float32BufferAttribute(this.sway, 2));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    return mesh;
  }
}

/** Matrix for a shape standing at `p`, turned `yaw`, scaled (sx, sy, sz). */
const at = (p: THREE.Vector3, yaw: number, sx: number, sy: number, sz: number, tilt = 0, tiltDir = 0) => {
  _q.setFromEuler(new THREE.Euler(tilt * Math.cos(tiltDir), yaw, tilt * Math.sin(tiltDir), 'YXZ'));
  return new THREE.Matrix4().compose(p, _q, new THREE.Vector3(sx, sy, sz));
};
/** Matrix for a cylinder of radius r running from a to b. */
const segment = (a: THREE.Vector3, b: THREE.Vector3, r0: number) => {
  const d = b.clone().sub(a);
  const len = d.length();
  _q.setFromUnitVectors(UP, d.divideScalar(len || 1));
  return new THREE.Matrix4().compose(a, _q, new THREE.Vector3(r0, len, r0));
};
const pick = <T>(r: Rng, a: readonly T[]) => a[Math.floor(r() * a.length) % a.length];
const shadeOf = (hex: string, f: number) => '#' + _c.set(hex).multiplyScalar(f).getHexString();

// ------------------------------------------------------------------ the pieces
type Piece = (still: Bed, sway: Bed, p: THREE.Vector3, room: number, r: Rng) => void;

/** Staghorn coral: a bush of branching antlers with pale growing tips. */
const staghorn: Piece = (b, _s, p, room, r) => {
  const color = pick(r, CORAL), tipC = shadeOf(color, 1.35);
  const size = Math.min(room, 0.6 + r() * 0.7);
  const grow = (from: THREE.Vector3, dir: THREE.Vector3, len: number, rad: number, depth: number) => {
    const to = from.clone().addScaledVector(dir, len);
    // the growing tips taper to a pale point
    b.stamp(depth ? CYL() : CONE(), segment(from, to, rad * (depth ? 1 : 1.3)), depth ? color : tipC);
    if (!depth) return;
    const kids = 2;
    for (let k = 0; k < kids; k++) {
      const nd = dir.clone().add(new THREE.Vector3((r() - 0.5) * 1.1, 0.35 + r() * 0.3, (r() - 0.5) * 1.1)).normalize();
      grow(to, nd, len * (0.7 + r() * 0.15), rad * 0.72, depth - 1);
    }
  };
  const trunks = 3 + Math.floor(r() * 2);
  for (let k = 0; k < trunks; k++) {
    const a = r() * Math.PI * 2;
    grow(p.clone(), new THREE.Vector3(Math.cos(a) * 0.5, 1, Math.sin(a) * 0.5).normalize(), size * 0.42, size * 0.07, 2);
  }
};

/** Brain coral: a squat dome wrapped in meandering grooves. */
const brain: Piece = (b, _s, p, room, r) => {
  const base = new THREE.Color(pick(r, ['#e8b86a', '#9fd17a', '#e78f8f', '#c9a3e8', '#f0d08a']));
  const groove = base.clone().multiplyScalar(0.62);
  const s = Math.min(room * 0.8, 0.45 + r() * 0.6);
  const f = r() * 10;
  const out = new THREE.Color();
  b.stamp(DOME(), at(p.clone().setY(p.y - s * 0.12), r() * 6, s, s * (0.6 + r() * 0.2), s * (0.85 + r() * 0.3)), (l) => {
    const m = Math.sin(l.x * 11 + Math.sin(l.z * 7 + f) * 2.2) * Math.sin(l.z * 9 + Math.sin(l.x * 6) * 2);
    return out.copy(base).lerp(groove, Math.abs(m) < 0.22 ? 1 : 0);
  });
};

/** Table coral: a wavy plate on a short stalk. */
const table: Piece = (b, _s, p, room, r) => {
  const color = pick(r, CORAL);
  const s = Math.min(room * 0.9, 0.5 + r() * 0.7);
  const stalk = Math.min(room - 0.12, s * 0.5);
  b.stamp(CYL(), at(p, 0, s * 0.13, stalk, s * 0.13), shadeOf(color, 0.8));
  b.stamp(DISC(), at(p.clone().setY(p.y + stalk), r() * 6, s, 0.1, s, r() * 0.25, r() * 6), color);
};

/** Sea fan: a flat lattice of fine branches, rocking gently. */
const fan: Piece = (_b, sw, p, room, r) => {
  const color = pick(r, FAN);
  const h = Math.min(room, 0.6 + r() * 0.8);
  const yaw = r() * Math.PI;
  const across = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
  const sway = { amp: 0.06 + h * 0.04, y0: p.y, h, ph: r() * 6 };
  const branch = (from: THREE.Vector3, ang: number, len: number, rad: number, depth: number) => {
    const dir = across.clone().multiplyScalar(Math.sin(ang)).add(new THREE.Vector3(0, Math.cos(ang), 0));
    const to = from.clone().addScaledVector(dir, len);
    sw.stamp(CYL(), segment(from, to, rad), color, sway);
    if (depth) for (const d of [-1, 1]) branch(to, ang + d * (0.25 + r() * 0.3), len * 0.78, rad * 0.75, depth - 1);
  };
  branch(p, (r() - 0.5) * 0.3, h * 0.36, 0.028, 3);
};

/** Tube sponges: a cluster of open barrels. */
const sponge: Piece = (b, _s, p, room, r) => {
  const color = pick(r, SPONGE);
  const n = 2 + Math.floor(r() * 4);
  for (let k = 0; k < n; k++) {
    const a = r() * Math.PI * 2, d = k ? 0.08 + r() * 0.15 : 0;
    const h = Math.min(room, 0.3 + r() * 0.7);
    const rad = 0.06 + r() * 0.07;
    b.stamp(TUBE(), at(new THREE.Vector3(p.x + Math.cos(a) * d, p.y - 0.03, p.z + Math.sin(a) * d), r() * 6, rad, h, rad, r() * 0.25, a), color);
  }
};

/** Anemone: a fleshy column crowned with swaying tentacles. */
const anemone: Piece = (b, sw, p, room, r) => {
  const color = pick(r, ANEMONE), tip = shadeOf(color, 1.3);
  const s = Math.min(room, 0.2 + r() * 0.2);
  b.stamp(CYL(), at(p, 0, s * 0.55, s * 0.5, s * 0.55), shadeOf(color, 0.7));
  const top = p.clone().setY(p.y + s * 0.5);
  const sway = { amp: 0.05, y0: top.y, h: s, ph: r() * 6 };
  const n = 9 + Math.floor(r() * 5);
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + r() * 0.3, d = s * 0.4 * (0.4 + r() * 0.6);
    const base = top.clone().add(new THREE.Vector3(Math.cos(a) * d, 0, Math.sin(a) * d));
    const end = base.clone().add(new THREE.Vector3(Math.cos(a) * s * 0.35, s * (0.6 + r() * 0.4), Math.sin(a) * s * 0.35));
    sw.stamp(CONE(), segment(base, end, s * 0.06), k % 3 ? color : tip, sway);
  }
};

/** A clump of seagrass blades. */
const grass: Piece = (_b, sw, p, room, r) => {
  const color = pick(r, GRASS), tip = shadeOf(color, 1.25);
  const n = 3 + Math.floor(r() * 3);
  const ph = r() * 6;
  for (let k = 0; k < n; k++) {
    const a = r() * Math.PI * 2, d = r() * 0.2;
    const h = Math.min(room, 0.4 + r() * 0.7);
    const lean = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(0.15 + r() * 0.2);
    const base = new THREE.Vector3(p.x + Math.cos(a) * d, p.y - 0.02, p.z + Math.sin(a) * d);
    const pts = [0, 1, 2, 3].map((i) => base.clone().addScaledVector(UP, (h * i) / 3).addScaledVector(lean, h * (i / 3) ** 2));
    const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    sw.ribbon(pts, [0.035, 0.03, 0.022, 0.004], side, color, tip, { amp: 0.14, y0: p.y, h, ph: ph + k * 0.3 });
  }
};

/** Kelp: a tall stipe with fronds along it, reaching for the light. */
const kelp: Piece = (_b, sw, p, room, r) => {
  const color = pick(r, KELP), tip = shadeOf(color, 1.3);
  const h = Math.min(room - 0.5, 2.4 + r() * 2.2);
  if (h < 1.2) return;
  const segs = 9;
  const yaw = r() * Math.PI * 2;
  const bend = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw)).multiplyScalar(0.25 + r() * 0.35);
  const pts = Array.from({ length: segs + 1 }, (_, i) => p.clone().addScaledVector(UP, (h * i) / segs).addScaledVector(bend, Math.sin((i / segs) * 2.2) * 1));
  const sway = { amp: 0.45 + h * 0.08, y0: p.y, h, ph: r() * 6 };
  const side = new THREE.Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
  sw.ribbon(pts, pts.map((_, i) => 0.03 + 0.02 * (1 - i / segs)), side, shadeOf(color, 0.8), color, sway);
  // fronds: long leaves alternating off the stipe
  for (let i = 2; i < segs; i++) {
    const s = i % 2 ? 1 : -1;
    const fa = yaw + s * (1.1 + r() * 0.5);
    const out = new THREE.Vector3(Math.cos(fa), 0.9, Math.sin(fa)).normalize();
    const len = 0.45 + r() * 0.35;
    const fp = [0, 1, 2].map((k) => pts[i].clone().addScaledVector(out, (len * k) / 2).addScaledVector(UP, -0.06 * k * k));
    const fs = new THREE.Vector3(-out.z, 0, out.x).normalize();
    sw.ribbon(fp, [0.015, 0.09, 0.01], fs, color, tip, sway);
  }
};

const starfish: Piece = (b, _s, p, _room, r) => {
  const s = 0.13 + r() * 0.1;
  b.stamp(STARFISH(), at(p.clone().setY(p.y - 0.01), r() * 6, s, s * 0.6, s), pick(r, STAR));
};

const urchin: Piece = (b, _s, p, _room, r) => {
  const s = 0.08 + r() * 0.05;
  const color = pick(r, ['#3b2a4f', '#51304a', '#2c2f4a']);
  b.stamp(BALL(), at(p.clone().setY(p.y + s * 0.5), 0, s, s * 0.8, s), color);
  for (let k = 0; k < 9; k++) {
    const d = new THREE.Vector3(r() - 0.5, r() * 0.8, r() - 0.5).normalize();
    const base = p.clone().setY(p.y + s * 0.5);
    b.stamp(CONE(), segment(base, base.clone().addScaledVector(d, s * 2.4), 0.012), color);
  }
};

const shell: Piece = (b, _s, p, _room, r) => {
  const s = 0.06 + r() * 0.06;
  b.stamp(CONE(), at(p, r() * 6, s, s * 2, s, Math.PI / 2 - 0.2, r() * 6), pick(r, ['#f3e3c8', '#f1c6b0', '#e8d7b6', '#f6efe1']));
};

const pebble: Piece = (b, _s, p, _room, r) => {
  const s = 0.12 + r() * 0.35;
  b.stamp(BALL(), at(p.clone().setY(p.y - s * 0.3), r() * 6, s * (0.9 + r() * 0.4), s * 0.6, s), pick(r, ['#a9b3a6', '#8f9a90', '#b8b1a0', '#9aa7a3']));
};

const CORALS: [Piece, number][] = [[staghorn, 20], [brain, 20], [table, 12], [fan, 12], [sponge, 12], [anemone, 12], [grass, 6]];
function pickWeighted(r: Rng, list: [Piece, number][]) {
  const total = list.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [p, w] of list) if ((x -= w) <= 0) return p;
  return list[0][0];
}

// ------------------------------------------------------------------ placement
let mats: { still: THREE.Material; sway: THREE.Material } | null = null;
/** One pair of materials for every reef (home and islands); geometry is per reef. */
function reefMats() {
  return (mats ??= {
    still: underwater(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide })),
    sway: underwater(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }), { sway: true }),
  });
}

/** Collects pieces into chunked beds over some ground, then builds them into one group. */
class Garden {
  private still = new Map<string, Bed>();
  private swaying = new Map<string, Bed>();

  constructor(public r: Rng, private ground: (x: number, z: number) => number, private chunkOf: (x: number, z: number) => string) {}

  /** Put a piece on the ground at (x, z) if there is at least `minDepth` of water over it (and
   *  not so much that nobody would ever see it). */
  place(piece: Piece, x: number, z: number, minDepth = 0.4) {
    const y = this.ground(x, z);
    const room = -y - 0.3; // keep everything under the surface
    if (!(room >= minDepth) || room > 12) return;
    const key = this.chunkOf(x, z);
    if (!this.still.has(key)) (this.still.set(key, new Bed()), this.swaying.set(key, new Bed()));
    piece(this.still.get(key)!, this.swaying.get(key)!, new THREE.Vector3(x, y, z), room, this.r);
  }

  /** A cluster of corals around a boulder. */
  bommie(cx: number, cz: number, n: number, spread = 2.6) {
    this.place(pebble, cx, cz);
    for (let j = 0; j < n; j++) {
      const a = this.r() * Math.PI * 2, d = 0.4 + this.r() * spread;
      this.place(pickWeighted(this.r, CORALS), cx + Math.cos(a) * d, cz + Math.sin(a) * d);
    }
  }

  build() {
    const group = new THREE.Group();
    const { still, sway } = reefMats();
    for (const [key, b] of this.still) {
      const a = b.build(still), s = this.swaying.get(key)!.build(sway);
      if (a) group.add(a);
      if (s) {
        // swaying vertices move up to ~0.8 m: pad the bounds so the camera doesn't cull them early
        s.geometry.boundingSphere!.radius += 1;
        group.add(s);
      }
    }
    return group;
  }
}

/** The home seabed's reef, in world space. */
export function createReef(): THREE.Group {
  const half = WORLD / 2 - 3;
  // the floor as drawn: the gameplay seabed (with its rocks) on the shelf, the drop-off beyond it
  const floor = (x: number, z: number) => {
    const h = homeFloor(x, z);
    return h < terrainHeight(x, z) - 0.01 ? h : groundHeight(x, z);
  };
  const g = new Garden(mulberry32(90210), (x, z) => (Math.abs(x) > half || Math.abs(z) > half ? Infinity : floor(x, z)),
    (x, z) => `${Math.floor((x + WORLD / 2) / CHUNK)},${Math.floor((z + WORLD / 2) / CHUNK)}`);
  const r = g.r;
  const place = g.place.bind(g);

  // the reef shallows: a dense garden of coral
  for (const reef of REEFS) {
    const n = Math.round(reef.r * reef.r * 1.1);
    for (let k = 0; k < n; k++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * reef.r * 1.15;
      place(pickWeighted(r, CORALS), reef.x + Math.cos(a) * d, reef.z + Math.sin(a) * d);
    }
  }
  // corals and anemones clinging to the reef rocks
  for (const rock of ROCKS) {
    for (let k = 0; k < 3; k++) {
      const a = r() * Math.PI * 2, d = r() * rock.r * 0.8;
      place(pickWeighted(r, CORALS.slice(1)), rock.x + Math.cos(a) * d, rock.z + Math.sin(a) * d);
    }
  }
  // bommies: little coral outcrops dotted over the deep sand, each around a boulder
  // (denser near the base, where the camera spends its time)
  for (let k = 0; k < 48; k++) {
    const near = k < 22;
    const ba = r() * Math.PI * 2, bd = 11 + r() * 22;
    const cx = near ? Math.cos(ba) * bd : (r() - 0.5) * 2 * half, cz = near ? Math.sin(ba) * bd : (r() - 0.5) * 2 * half;
    g.bommie(cx, cz, 4 + Math.floor(r() * 6));
  }
  // seagrass meadows and kelp groves, laid out by broad noise so they come in patches
  for (let x = -half; x < half; x += 2.8) {
    for (let z = -half; z < half; z += 2.8) {
      const jx = x + (r() - 0.5) * 2, jz = z + (r() - 0.5) * 2;
      const depth = -floor(jx, jz);
      const meadow = noise2(jx * 0.045, jz * 0.045, 21);
      const grove = noise2(jx * 0.035, jz * 0.035, 33);
      if (grove > 0.32 && depth > 4.2) {
        place(kelp, jx, jz, 2);
        if (r() < 0.5) place(kelp, jx + (r() - 0.5) * 1.5, jz + (r() - 0.5) * 1.5, 2);
      } else if (meadow > 0.2) {
        place(grass, jx, jz);
        if (meadow > 0.4) place(grass, jx + (r() - 0.5) * 1.6, jz + (r() - 0.5) * 1.6);
      } else if (r() < (Math.hypot(jx, jz) < 40 ? 0.08 : 0.025)) place(pickWeighted(r, CORALS), jx, jz);
    }
  }
  // the small stuff on the sand
  const scatter: [Piece, number][] = [[starfish, 70], [urchin, 40], [shell, 70], [pebble, 90], [sponge, 24], [anemone, 24]];
  for (const [piece, n] of scatter) for (let k = 0; k < n; k++) place(piece, (r() - 0.5) * 2 * half, (r() - 0.5) * 2 * half);
  return g.build();
}

/** How each kind of island's shelf is planted: coral, kelp and seagrass rates, and its corals. */
const SHELF_LIFE: Record<IslandKind, { coral: number; kelp: number; grass: number; corals: [Piece, number][] }> = {
  // a classic fringing reef in clear lagoon water
  palm: { coral: 1, kelp: 0.6, grass: 1, corals: CORALS },
  // cold, rocky and kelpy: fewer corals, more urchins and anemones
  rock: { coral: 0.6, kelp: 1.6, grass: 0.6, corals: [[brain, 14], [fan, 10], [sponge, 10], [anemone, 22], [urchin, 20], [pebble, 16]] },
  // the wreck has gone soft and colourful: sponges, fans and anemones on the debris field
  wreck: { coral: 0.8, kelp: 0.8, grass: 0.8, corals: [[staghorn, 10], [brain, 8], [fan, 20], [sponge, 22], [anemone, 18], [table, 8]] },
  ruins: { coral: 0.9, kelp: 0.9, grass: 0.9, corals: CORALS },
};

/**
 * The reef around one island, in the island's own space (its group sits at the island's centre).
 * `ground` is the shelf height at a local point, as rendered. Seeded by the island, so it grows
 * back the same every time you sail by.
 */
export function createIslandReef(isl: IslandDef, ground: (x: number, z: number) => number | null): THREE.Group {
  const life = SHELF_LIFE[isl.kind] ?? SHELF_LIFE.palm;
  const SECTORS = 10;
  // beyond the rendered shelf, the slope down to the deep (Seafloor.ts)
  const g = new Garden(mulberry32(isl.seed ^ 0x5eaf00d), (x, z) => ground(x, z) ?? islandFloor(isl, isl.x + x, isl.z + z),
    (x, z) => String(Math.floor(((Math.atan2(z, x) / (Math.PI * 2)) + 1) * SECTORS) % SECTORS));
  const r = g.r;
  const seed = isl.seed % 997;
  const step = 3;
  // walk the shelf in rings out from the waterline (it follows the wobbly coast)
  for (let d = -1; d < isl.skirt + 10; d += step) {
    const n = Math.max(24, Math.round((Math.PI * 2 * (isl.r + d)) / step));
    for (let k = 0; k < n; k++) {
      const th = ((k + r()) / n) * Math.PI * 2;
      const dist = islandR(isl, th) + d + (r() - 0.5) * step;
      const x = Math.cos(th) * dist, z = Math.sin(th) * dist;
      const depth = -(ground(x, z) ?? islandFloor(isl, isl.x + x, isl.z + z));
      if (depth < 0.5) continue;
      const wx = isl.x + x, wz = isl.z + z;
      const patch = noise2(wx * 0.06, wz * 0.06, seed);
      const meadow = noise2(wx * 0.05, wz * 0.05, seed + 21);
      const grove = noise2(wx * 0.04, wz * 0.04, seed + 33);
      if (depth > 3.6 && grove > 0.45 - life.kelp * 0.2) {
        g.place(kelp, x, z, 2);
        if (r() < 0.5 * life.kelp) g.place(kelp, x + (r() - 0.5) * 1.5, z + (r() - 0.5) * 1.5, 2);
      } else if (depth < 3.8 && patch > -0.05 && r() < 0.6 * life.coral) {
        // the fringing reef: coral heads crowding the shallows in patches
        g.place(pickWeighted(r, life.corals), x, z);
        if (r() < 0.35) g.place(pickWeighted(r, life.corals), x + (r() - 0.5) * 1.8, z + (r() - 0.5) * 1.8);
      } else if (meadow > 0.15 && r() < 0.65 * life.grass) {
        g.place(grass, x, z);
        if (meadow > 0.4) g.place(grass, x + (r() - 0.5) * 1.6, z + (r() - 0.5) * 1.6);
      } else if (r() < 0.06 * life.coral) g.bommie(x, z, 3 + Math.floor(r() * 4), 1.8);
      // the small stuff on the sand
      if (r() < 0.12) g.place(pickWeighted(r, [[starfish, 3], [shell, 3], [urchin, 2], [pebble, 3]]), x + (r() - 0.5) * step, z + (r() - 0.5) * step);
    }
  }
  return g.build();
}

/**
 * The reef on a bank out at sea (Banks.ts), in the bank's own space: coral crowding the top,
 * seagrass in the hollows and kelp down the rim, keeping `clear` metres around the landmark
 * at the centre open so it can be seen.
 */
export function createBankReef(b: BankDef, ground: (x: number, z: number) => number, clear: number): THREE.Group {
  const SECTORS = 8;
  const g = new Garden(mulberry32(b.seed ^ 0x0c0a1), ground,
    (x, z) => String(Math.floor(((Math.atan2(z, x) / (Math.PI * 2)) + 1) * SECTORS) % SECTORS));
  const r = g.r;
  const seed = b.seed % 991;
  const step = 3.3;
  const reach = b.r * 1.3 + 8;
  for (let x = -reach; x < reach; x += step) {
    for (let z = -reach; z < reach; z += step) {
      const jx = x + (r() - 0.5) * step, jz = z + (r() - 0.5) * step;
      const d = Math.hypot(jx, jz);
      const edge = bankR(b, Math.atan2(jz, jx));
      if (d > edge + 8) continue;
      const wx = b.x + jx, wz = b.z + jz;
      const near = d < clear;
      if (near && r() < 0.85) continue; // the landmark stays in view
      const patch = noise2(wx * 0.07, wz * 0.07, seed);
      const meadow = noise2(wx * 0.05, wz * 0.05, seed + 21);
      if (d > edge - 2) {
        // the rim: kelp leaning out over the drop
        if (r() < 0.45) g.place(kelp, jx, jz, 2);
        else if (r() < 0.2) g.place(pickWeighted(r, CORALS), jx, jz);
      } else if (patch > -0.1 && r() < 0.55) {
        g.place(pickWeighted(r, CORALS), jx, jz);
        if (r() < 0.3) g.place(pickWeighted(r, CORALS), jx + (r() - 0.5) * 1.8, jz + (r() - 0.5) * 1.8);
      } else if (meadow > 0.1 && r() < 0.7) g.place(grass, jx, jz);
      else if (r() < 0.08) g.bommie(jx, jz, 3 + Math.floor(r() * 4), 1.8);
      if (r() < 0.14) g.place(pickWeighted(r, [[starfish, 3], [shell, 3], [urchin, 2], [pebble, 3]]), jx + (r() - 0.5) * step, jz + (r() - 0.5) * step);
    }
  }
  return g.build();
}
