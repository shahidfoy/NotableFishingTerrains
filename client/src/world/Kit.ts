// Procedural modeling kit. Parts are baked into vertex-colored geometry and merged into just two
// meshes (lit + emissive) per object, which keeps draw calls low enough for phones.
// To avoid a blocky look: larger boxes get bevelled edges, every part gets a baked vertical
// ambient-occlusion gradient, and the shared material adds world-space weathering (stains,
// rain streaks on walls) so flat colors read like concrete, wood and paint.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export interface Xf { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number; sx?: number; sy?: number; sz?: number; s?: number }

export const SOLID_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 });
export const GLOW_MAT = new THREE.MeshBasicMaterial({ vertexColors: true });

SOLID_MAT.onBeforeCompile = (sh) => {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNrm = normalize(mat3(modelMatrix) * objectNormal);');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>
varying vec3 vWPos;
varying vec3 vWNrm;
float kh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float kn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(kh(i), kh(i + vec2(1.0, 0.0)), f.x), mix(kh(i + vec2(0.0, 1.0)), kh(i + vec2(1.0, 1.0)), f.x), f.y);
}`)
    .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 an = abs(vWNrm);
  // pick a planar projection by the dominant normal axis (cheap triplanar)
  vec2 uvp = an.y > 0.6 ? vWPos.xz : (an.x > an.z ? vWPos.zy : vWPos.xy);
  float blot = kn(uvp * 0.55) * 0.6 + kn(uvp * 1.7) * 0.4;
  float fine = kn(uvp * 9.0);
  float vert = 1.0 - smoothstep(0.35, 0.7, an.y);
  float streak = kn(vec2((an.x > an.z ? vWPos.z : vWPos.x) * 5.0, vWPos.y * 0.35)) * vert;
  float grime = 0.94 + 0.1 * blot + 0.04 * (fine - 0.5) - 0.1 * smoothstep(0.55, 0.95, streak);
  diffuseColor.rgb *= grime;
}`);
};

const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

export function xfMatrix(t: Xf, out = new THREE.Matrix4()) {
  _e.set(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0);
  _q.setFromEuler(_e);
  const s = t.s ?? 1;
  return out.compose(_p.set(t.x ?? 0, t.y ?? 0, t.z ?? 0), _q, _s.set((t.sx ?? 1) * s, (t.sy ?? 1) * s, (t.sz ?? 1) * s));
}

export class Kit {
  private solid: THREE.BufferGeometry[] = [];
  private glow: THREE.BufferGeometry[] = [];
  private stack: THREE.Matrix4[] = [new THREE.Matrix4()];
  /** Strength of the baked bottom-darkening (0 disables). */
  ao = 0.22;

  private get base() {
    return this.stack[this.stack.length - 1];
  }

  /** Run `fn` with an extra local transform applied to everything it adds. */
  with(t: Xf, fn: () => void) {
    this.stack.push(this.base.clone().multiply(xfMatrix(t)));
    fn();
    this.stack.pop();
  }

  addM(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, m: THREE.Matrix4, glow = false) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    if (!g.attributes.normal) g.computeVertexNormals();
    // local-space height gradient for fake ambient occlusion (before transforming)
    g.computeBoundingBox();
    const bb = g.boundingBox!;
    const hgt = bb.max.y - bb.min.y;
    const pos = g.attributes.position as THREE.BufferAttribute;
    const n = pos.count;
    const ao = !glow && hgt > 0.25 ? this.ao : 0;
    const ys = ao ? Float32Array.from({ length: n }, (_, i) => (pos.getY(i) - bb.min.y) / hgt) : null;
    g.applyMatrix4(_m2.multiplyMatrices(this.base, m));
    _c.set(color);
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const k = ys ? 1 - ao * (1 - Math.min(1, ys[i] * 2.2)) : 1;
      arr[i * 3] = _c.r * k;
      arr[i * 3 + 1] = _c.g * k;
      arr[i * 3 + 2] = _c.b * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    (glow ? this.glow : this.solid).push(g);
    return this;
  }

  /** A model that brings its own (baked) vertex colors, e.g. from a Blender pack; `tint` scales them. */
  addBaked(geo: THREE.BufferGeometry, t: Xf = {}, tint = 1) {
    const g = geo.clone();
    g.applyMatrix4(_m2.multiplyMatrices(this.base, xfMatrix(t, _m)));
    if (tint !== 1) {
      const col = g.attributes.color as THREE.BufferAttribute;
      for (let i = 0; i < col.array.length; i++) (col.array as Float32Array)[i] *= tint;
    }
    this.solid.push(g);
    return this;
  }

  add(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, t: Xf = {}, glow = false) {
    return this.addM(geo, color, xfMatrix(t, _m), glow);
  }

  /** Box with bevelled edges when it is chunky enough for the bevel to show. */
  box(w: number, h: number, d: number, color: THREE.ColorRepresentation, t: Xf = {}, glow = false) {
    const min = Math.min(w, h, d);
    const geo = min >= 0.18 && !glow ? new RoundedBoxGeometry(w, h, d, 1, Math.min(0.06, min * 0.18)) : new THREE.BoxGeometry(w, h, d);
    return this.add(geo, color, t, glow);
  }
  cyl(rTop: number, rBot: number, h: number, color: THREE.ColorRepresentation, t: Xf = {}, seg = 10, glow = false) {
    const r = Math.max(rTop, rBot);
    const segs = r > 0.45 ? Math.max(seg, 22) : r > 0.18 ? Math.max(seg, 14) : seg;
    return this.add(new THREE.CylinderGeometry(rTop, rBot, h, segs), color, t, glow);
  }
  cone(r: number, h: number, color: THREE.ColorRepresentation, t: Xf = {}, seg = 8, glow = false) {
    return this.add(new THREE.ConeGeometry(r, h, seg), color, t, glow);
  }
  sphere(r: number, color: THREE.ColorRepresentation, t: Xf = {}, ws = 10, hs = 7, glow = false) {
    const k = r > 0.15 ? 1.6 : 1;
    return this.add(new THREE.SphereGeometry(r, Math.round(ws * k), Math.round(hs * k)), color, t, glow);
  }
  capsule(r: number, len: number, color: THREE.ColorRepresentation, t: Xf = {}) {
    return this.add(new THREE.CapsuleGeometry(r, len, 5, 12), color, t);
  }
  /** A box stretched between two points (rails, wires, poles). */
  beam(a: THREE.Vector3, b: THREE.Vector3, thick: number, color: THREE.ColorRepresentation, glow = false) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 1e-4) return this;
    _q.setFromUnitVectors(UP, dir.normalize());
    const m = new THREE.Matrix4().compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), _q, new THREE.Vector3(1, 1, 1));
    const geo = thick >= 0.05 ? new THREE.CylinderGeometry(thick / 2, thick / 2, len, 6) : new THREE.BoxGeometry(thick, len, thick);
    return this.addM(geo, color, m, glow);
  }
  /** Triangular prism roof: width w along x, height h, depth d along z, base at y=0. */
  gable(w: number, h: number, d: number, color: THREE.ColorRepresentation, t: Xf = {}) {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0);
    s.lineTo(w / 2, 0);
    s.lineTo(0, h);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 1 });
    g.translate(0, 0, -d / 2);
    return this.add(g, color, t);
  }

  /** A bookmark into the parts added so far, for `boundsSince`. */
  mark() {
    return this.solid.length;
  }
  /** The box around every solid part added since `mark` (already in kit space). */
  boundsSince(mark: number, out = new THREE.Box3()) {
    out.makeEmpty();
    for (let i = mark; i < this.solid.length; i++) {
      const g = this.solid[i];
      g.computeBoundingBox();
      out.union(g.boundingBox!);
    }
    return out;
  }

  get empty() {
    return this.solid.length === 0 && this.glow.length === 0;
  }

  build(opts: { castShadow?: boolean; receiveShadow?: boolean; material?: THREE.Material; outline?: THREE.Material } = {}): THREE.Group {
    const group = new THREE.Group();
    if (this.solid.length) {
      const geo = mergeGeometries(this.solid);
      const mesh = new THREE.Mesh(geo, opts.material ?? SOLID_MAT);
      mesh.castShadow = opts.castShadow ?? true;
      mesh.receiveShadow = opts.receiveShadow ?? true;
      group.add(mesh);
      if (opts.outline) group.add(new THREE.Mesh(geo, opts.outline)); // inverted-hull ink line
    }
    if (this.glow.length) group.add(new THREE.Mesh(mergeGeometries(this.glow), GLOW_MAT));
    for (const g of [...this.solid, ...this.glow]) g.dispose();
    this.solid = [];
    this.glow = [];
    return group;
  }
}

export function disposeGroup(obj: THREE.Object3D) {
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
  });
}

export function shade(hex: string, f: number): string {
  _c.set(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  _c.getHSL(hsl);
  _c.setHSL(hsl.h, hsl.s, Math.min(1, Math.max(0, hsl.l * f)));
  return '#' + _c.getHexString();
}
