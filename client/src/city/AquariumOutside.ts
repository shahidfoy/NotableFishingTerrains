// The world outside the Aquarium hall. The hall is its own little scene (AquariumHall.ts), so
// without this it floats on a plain dark backdrop. Here it stands on a small sandy island at the
// edge of the sea: a boardwalk round the building, lawns and palms, a beach with umbrellas, a
// viewing deck out back, a path and a pier out front with boats tied up, the sea all round with
// surf on the sand, and a few islands, sailboats and clouds further out for when you zoom out.
// The sky, the sea and the light outside follow the same clock as the island (DayNight.ts), so it
// is dark outside the windows at night, with the lanterns lit.

import * as THREE from 'three';
import { Kit, SOLID_MAT, shade } from '../world/Kit';
import { mulberry32, Rng } from '../util/math';
import { C, bush, lanternPost, palm } from './props';

/** The look of the sky and sea right now (DayNight.look). */
export interface OutsideLook {
  top: string;
  mid: string;
  hor: string;
  tint: string;
  spec: number;
  night: number;
}

const SEA_Y = -0.35;
const SAND = '#ead7a6', WET = '#c9b07c', LAWN = '#86b85a', DECK = '#b48a5c', PATH = '#cfc6b0';

const seaVertex = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
varying vec3 vW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const seaFragment = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uTime;
uniform vec3 uShallow;
uniform vec3 uMid;
uniform vec3 uDeep;
uniform vec3 uTint;
uniform float uSpec;
uniform vec4 uIsle;     // home island: centre x, z and half extents
uniform vec4 uIsl[4];   // islands further out: x, z, radius
varying vec3 vW;

float h1(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h1(i), h1(i + vec2(1.0, 0.0)), f.x), mix(h1(i + vec2(0.0, 1.0)), h1(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return s;
}
float sdBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec2 p = vW.xz;
  // how far from the nearest shore: shallow turquoise near the sand, deeper blue out to sea
  float d = sdBox(p - uIsle.xy, uIsle.zw, 6.0);
  for (int i = 0; i < 4; i++) d = min(d, length(p - uIsl[i].xy) - uIsl[i].z);
  float dn = clamp(d / 24.0, 0.0, 1.0);
  vec3 col = mix(uShallow, uMid, smoothstep(0.0, 0.4, dn));
  col = mix(col, uDeep, smoothstep(0.3, 1.0, dn));
  // slow swells and ripples
  float n = fbm(p * 0.22 + vec2(uTime * 0.03, -uTime * 0.02));
  col *= 0.92 + 0.14 * n;
  float band = sin(p.x * 0.55 + p.y * 0.35 + uTime * 1.1 + n * 5.0);
  col += vec3(0.07) * smoothstep(0.82, 1.0, band) * (0.4 + 0.6 * dn);
  // sun glitter
  float g = vn(p * 2.6 + vec2(uTime * 0.7, uTime * 0.45)) * vn(p * 1.3 - uTime * 0.3);
  col += vec3(1.0) * smoothstep(0.62, 0.9, g) * 0.35 * uSpec;
  col *= uTint;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const foamFragment = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uTime;
uniform vec3 uTint;
varying vec2 vUv;
float h1(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h1(i), h1(i + vec2(1.0, 0.0)), f.x), mix(h1(i + vec2(0.0, 1.0)), h1(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  // the surf runs up the sand and back, a little out of step along the shore
  float surge = 0.5 + 0.5 * sin(uTime * 0.9 + vUv.x * 0.35);
  float reach = 0.25 + 0.5 * surge;
  float lace = vn(vec2(vUv.x * 2.2, vUv.y * 6.0 - uTime * 0.6));
  float edge = 1.0 - smoothstep(reach - 0.12, reach, vUv.y);
  float body = edge * (0.55 + 0.45 * smoothstep(0.35, 0.75, lace));
  float line = smoothstep(0.06, 0.0, abs(vUv.y - reach + 0.04)) * 0.8;
  float a = clamp(max(body * 0.65, line), 0.0, 1.0) * smoothstep(0.0, 0.08, vUv.y);
  gl_FragColor = vec4(vec3(1.0) * uTint, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const foamVertex = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

type P2 = { x: number; z: number };

/** A rounded, slightly wobbly island outline around (cx, cz). */
function outline(cx: number, cz: number, ax: number, az: number, rng: Rng, count = 180): P2[] {
  const ph = [rng() * 6, rng() * 6, rng() * 6];
  const out: P2[] = [];
  for (let i = 0; i < count; i++) {
    const th = (i / count) * Math.PI * 2;
    const c = Math.cos(th), s = Math.sin(th);
    const ex = Math.sign(c) * Math.abs(c) ** 0.4, ez = Math.sign(s) * Math.abs(s) ** 0.4;
    const wob = 1 + 0.03 * Math.sin(3 * th + ph[0]) + 0.02 * Math.sin(7 * th + ph[1]) + 0.012 * Math.sin(13 * th + ph[2]);
    out.push({ x: cx + ax * ex * wob, z: cz + az * ez * wob });
  }
  return out;
}

/** The loop pushed out (or in, for a negative `by`) along its normals. */
function offset(loop: P2[], by: number, cx: number, cz: number): P2[] {
  const n = loop.length;
  return loop.map((p, i) => {
    const a = loop[(i + n - 1) % n], b = loop[(i + 1) % n];
    let nx = b.z - a.z, nz = -(b.x - a.x);
    const l = Math.hypot(nx, nz) || 1;
    nx /= l;
    nz /= l;
    if (nx * (p.x - cx) + nz * (p.z - cz) < 0) (nx = -nx), (nz = -nz);
    return { x: p.x + nx * by, z: p.z + nz * by };
  });
}

/** A strip between two loops of the same length, at heights y0 and y1 (uv.x along, uv.y across). */
function strip(a: P2[], b: P2[], y0: number, y1: number) {
  const n = a.length;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  let run = 0;
  for (let i = 0; i <= n; i++) {
    const p = a[i % n], q = b[i % n];
    if (i > 0) run += Math.hypot(p.x - a[i - 1].x, p.z - a[i - 1].z);
    pos.push(p.x, y0, p.z, q.x, y1, q.z);
    uv.push(run, 0, run, 1);
    if (i < n) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A flat shape from a loop, lying on the ground. */
function flat(loop: P2[]) {
  const s = new THREE.Shape(loop.map((p) => new THREE.Vector2(p.x, -p.z)));
  const g = new THREE.ShapeGeometry(s, 1);
  g.rotateX(-Math.PI / 2);
  return g;
}

function rock(k: Kit, x: number, z: number, size: number, rng: Rng) {
  const g = new THREE.DodecahedronGeometry(1, 0);
  k.add(g, shade('#a39c8c', 0.85 + rng() * 0.3), { x, y: SEA_Y + size * 0.15, z, sx: size * (0.9 + rng() * 0.5), sy: size * (0.55 + rng() * 0.35), sz: size * (0.9 + rng() * 0.5), ry: rng() * 6, rx: rng() * 0.4 });
}

function umbrella(k: Kit, x: number, z: number, color: string) {
  k.cyl(0.04, 0.04, 2.1, C.white, { x, y: 1.05, z }, 6);
  k.cone(1.1, 0.45, color, { x, y: 2.15, z }, 8);
  k.cone(0.5, 0.3, C.white, { x, y: 2.32, z }, 8);
}

function lounger(k: Kit, x: number, z: number, ry: number, color: string) {
  k.with({ x, z, ry }, () => {
    k.box(0.62, 0.08, 1.5, color, { y: 0.28 });
    k.box(0.62, 0.08, 0.6, color, { y: 0.5, z: -0.72, rx: -0.6 });
    for (const sx of [-0.26, 0.26]) for (const sz of [-0.6, 0.6]) k.box(0.05, 0.26, 0.05, C.white, { x: sx, y: 0.13, z: sz });
  });
}

function rowboat(k: Kit, x: number, z: number, ry: number, color: string) {
  k.with({ x, y: SEA_Y, z, ry }, () => {
    k.box(1.2, 0.35, 2.6, color, { y: 0.12 });
    k.box(1.0, 0.3, 2.3, shade(color, 0.6), { y: 0.2 });
    k.cone(0.6, 0.6, color, { y: 0.12, z: 1.55, rx: Math.PI / 2, sx: 1, sz: 0.55 }, 4);
    k.box(1.0, 0.06, 0.3, C.woodLight, { y: 0.32, z: 0.3 });
    k.box(1.0, 0.06, 0.3, C.woodLight, { y: 0.32, z: -0.6 });
  });
}

function sailboat(k: Kit, sail: string) {
  k.box(1.3, 0.5, 3.4, C.white, { y: 0.15 });
  k.cone(0.68, 0.9, C.white, { y: 0.15, z: 2.1, rx: Math.PI / 2, sz: 0.6 }, 4);
  k.box(1.1, 0.1, 3.0, C.woodLight, { y: 0.42 });
  k.cyl(0.05, 0.06, 4.2, C.metalDark, { y: 2.5, z: 0.3 }, 6);
  const s = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0, 3.6), new THREE.Vector2(-1.7, 0)]);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: false });
  k.add(g, sail, { y: 0.7, z: 0.35, ry: Math.PI / 2 });
  const jib = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0, 3.0), new THREE.Vector2(1.3, 0)]);
  k.add(new THREE.ExtrudeGeometry(jib, { depth: 0.03, bevelEnabled: false }), C.white, { y: 0.7, z: 0.45, ry: Math.PI / 2 });
}

/** An island further out: a sandy ring, a green hill, palms, sometimes a lighthouse. */
function farIsland(k: Kit, x: number, z: number, r: number, rng: Rng, light: boolean) {
  k.cyl(r, r + 1.6, 1.0, WET, { x, y: SEA_Y - 0.35, z }, 28);
  k.cyl(r * 0.92, r, 0.5, SAND, { x, y: SEA_Y + 0.3, z }, 28);
  k.sphere(r * 0.72, LAWN, { x: x + (rng() - 0.5) * r * 0.3, y: SEA_Y + 0.4, z: z + (rng() - 0.5) * r * 0.3, sy: 0.45 }, 12, 8);
  k.sphere(r * 0.45, shade(LAWN, 0.85), { x: x + r * 0.2, y: SEA_Y + 0.9, z: z - r * 0.15, sy: 0.6 }, 10, 7);
  for (let i = 0; i < 4 + Math.floor(rng() * 3); i++) {
    const a = rng() * Math.PI * 2, rr = r * (0.55 + rng() * 0.3);
    palm(k, x + Math.cos(a) * rr, SEA_Y + 0.5, z + Math.sin(a) * rr, rng, 1.3);
  }
  if (light) {
    const lx = x - r * 0.45, lz = z + r * 0.3;
    for (let i = 0; i < 5; i++) k.cyl(0.85 - i * 0.07, 0.9 - i * 0.07, 1.4, i % 2 ? '#d9473f' : C.white, { x: lx, y: SEA_Y + 0.9 + i * 1.4, z: lz }, 16);
    k.cyl(0.6, 0.6, 0.9, C.lit, { x: lx, y: SEA_Y + 8.1, z: lz }, 12, true);
    k.cone(0.8, 0.8, '#d9473f', { x: lx, y: SEA_Y + 8.95, z: lz }, 12);
  }
}

function cloud(k: Kit, rng: Rng) {
  const n = 4 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) k.sphere(1.6 + rng() * 1.4, '#ffffff', { x: (i - n / 2) * 1.8 + rng(), y: rng() * 0.8, z: (rng() - 0.5) * 2, sy: 0.6 }, 9, 6);
}

export class AquariumOutside {
  readonly group = new THREE.Group();
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  private seaU: Record<string, THREE.IUniform>;
  private foamU: Record<string, THREE.IUniform>;
  private boats: { obj: THREE.Object3D; cx: number; cz: number; r: number; a: number; sp: number }[] = [];
  private clouds: { obj: THREE.Object3D; sp: number }[] = [];
  /** Palms and umbrellas on each side of the hall, hidden when they'd stand between a close camera and the room. */
  private tall: { obj: THREE.Object3D; n: THREE.Vector3 }[] = [];
  private look = new THREE.Vector3();
  private skyCanvas = document.createElement('canvas');
  private skyTex: THREE.CanvasTexture;
  private skyKey = '';
  private t = 0;

  constructor(private scene: THREE.Scene) {
    this.mat.onBeforeCompile = SOLID_MAT.onBeforeCompile;
    this.skyCanvas.width = 2;
    this.skyCanvas.height = 256;
    this.skyTex = new THREE.CanvasTexture(this.skyCanvas);
    this.skyTex.colorSpace = THREE.SRGBColorSpace;
    scene.background = this.skyTex;
    scene.fog = new THREE.Fog('#cde6e0', 120, 420);
    this.seaU = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uShallow: { value: new THREE.Color('#9be8d6') },
        uMid: { value: new THREE.Color('#62cbc6') },
        uDeep: { value: new THREE.Color('#3f9fb0') },
        uTint: { value: new THREE.Color('#ffffff') },
        uSpec: { value: 1 },
        uIsle: { value: new THREE.Vector4() },
      },
    ]);
    this.seaU.uIsl = { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, -99, 0)) };
    this.foamU = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uTint: { value: new THREE.Color('#ffffff') } }]);
    this.setLook({ top: '#86c3c8', mid: '#b9dcd8', hor: '#cde6e0', tint: '#ffffff', spec: 1, night: 0 });
  }

  /** Build the island round a hall `w` half-wide and `d` deep (z 0 at the back wall .. d at the door). */
  build(w: number, d: number) {
    this.dispose();
    const rng = mulberry32(11);
    const k = new Kit();
    const ox = w + 0.3; // outer face of the hall's floor
    const sides = { f: new Kit(), b: new Kit(), l: new Kit(), r: new Kit() };
    const side = (x: number, z: number) => {
      const dx = x < -ox ? -ox - x : x > ox ? x - ox : 0, dz = z < -0.3 ? -0.3 - z : z > d + 0.3 ? z - d - 0.3 : 0;
      return dx > dz ? (x < 0 ? sides.l : sides.r) : z < d / 2 ? sides.b : sides.f;
    };
    const palmAt = (x: number, z: number, s: number) => palm(side(x, z), x, -0.06, z, rng, s);

    // the island: sand on top, wet sand sloping into the sea, surf along the shore
    const cx = -2, cz = d / 2 + 3.5, ax = w + 9.5, az = d / 2 + 8;
    const shore = outline(cx, cz, ax, az, rng);
    k.add(flat(shore), SAND, { y: -0.06 });
    const wet = offset(shore, 1.4, cx, cz), low = offset(shore, 3.2, cx, cz);
    k.add(strip(shore, wet, -0.06, SEA_Y - 0.08), WET);
    k.add(strip(wet, low, SEA_Y - 0.08, SEA_Y - 0.9), shade(WET, 0.85));
    const foamIn = offset(shore, 0.55, cx, cz), foamOut = offset(shore, 2.6, cx, cz);
    const foam = new THREE.Mesh(strip(foamIn, foamOut, SEA_Y + 0.02, SEA_Y + 0.02), new THREE.ShaderMaterial({ uniforms: this.foamU, vertexShader: foamVertex, fragmentShader: foamFragment, transparent: true, depthWrite: false, fog: true }));
    foam.renderOrder = 1;
    this.group.add(foam);

    // a boardwalk all round the building, and lawns either side
    const deck = (x0: number, x1: number, z0: number, z1: number) => {
      k.box(x1 - x0, 0.14, z1 - z0, DECK, { x: (x0 + x1) / 2, y: -0.09, z: (z0 + z1) / 2 });
      const along = x1 - x0 > z1 - z0;
      if (along) for (let x = x0 + 0.45; x < x1; x += 0.45) k.box(0.02, 0.01, z1 - z0, shade(DECK, 0.75), { x, y: -0.015, z: (z0 + z1) / 2 });
      else for (let z = z0 + 0.45; z < z1; z += 0.45) k.box(x1 - x0, 0.01, 0.02, shade(DECK, 0.75), { x: (x0 + x1) / 2, y: -0.015, z });
    };
    const B = 1.9;
    deck(-ox - B, ox + B, -0.3 - B, -0.3);
    deck(-ox - B, -ox, -0.3, d + 0.3);
    deck(ox, ox + B, -0.3, d + 0.3);
    deck(-ox - B, ox + B, d + 0.3, d + 0.3 + B);
    for (const sx of [-1, 1]) {
      const x0 = sx < 0 ? -ox - B - 4 : ox + B + 0.2, x1 = sx < 0 ? -ox - B - 0.2 : ox + B + 3;
      k.box(x1 - x0, 0.06, d - 1.5, LAWN, { x: (x0 + x1) / 2, y: -0.05, z: d / 2 + 0.6 });
      for (let z = 1.5; z < d - 1; z += 3.2 + rng() * 1.5) bush(k, (x0 + x1) / 2 + (rng() - 0.5) * (x1 - x0 - 1.4), -0.02, z, rng, 0.9, rng() < 0.6);
    }
    // lanterns along the boardwalk
    for (let z = 2; z < d; z += 6) for (const sx of [-1, 1]) lanternPost(k, sx * (ox + B - 0.3), -0.02, z, 1.7);

    // out back: a viewing deck over the water with a railing
    const vz0 = -0.3 - B, vz1 = vz0 - 6.5;
    k.box(9, 0.16, vz0 - vz1, DECK, { x: -3, y: -0.08, z: (vz0 + vz1) / 2 });
    for (let x = -7.3; x < 1.4; x += 0.45) k.box(0.02, 0.01, vz0 - vz1, shade(DECK, 0.75), { x, y: 0.005, z: (vz0 + vz1) / 2 });
    for (const x of [-7.3, 1.3]) for (let z = vz1 + 0.2; z < vz0; z += 2) k.cyl(0.12, 0.12, 1.2, C.woodDark, { x, y: -0.6, z }, 8);
    const rail = (x0: number, z0: number, x1: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0), ry = Math.atan2(x1 - x0, z1 - z0);
      k.box(0.08, 0.08, len, C.white, { x: (x0 + x1) / 2, y: 0.85, z: (z0 + z1) / 2, ry });
      const n = Math.max(1, Math.round(len / 1.1));
      for (let i = 0; i <= n; i++) k.box(0.07, 0.85, 0.07, C.white, { x: x0 + ((x1 - x0) * i) / n, y: 0.42, z: z0 + ((z1 - z0) * i) / n });
    };
    rail(-7.4, vz0, -7.4, vz1);
    rail(-7.4, vz1, 1.4, vz1);
    rail(1.4, vz1, 1.4, vz0);
    k.box(1.6, 0.08, 0.5, C.wood, { x: -3, y: 0.45, z: vz1 + 0.8 });
    for (const sx of [-0.6, 0.6]) k.box(0.1, 0.45, 0.4, C.woodDark, { x: -3 + sx, y: 0.22, z: vz1 + 0.8 });
    k.cyl(0.07, 0.07, 1.1, C.metalDark, { x: -0.2, y: 0.55, z: vz1 + 0.6 }, 6);
    k.cyl(0.13, 0.1, 0.5, C.metalDark, { x: -0.2, y: 1.15, z: vz1 + 0.6, rx: -0.4 }, 8);

    // out front: a path from the door to the beach, and a pier into the sea
    const front = cz + az; // the front shore, roughly
    k.box(2.6, 0.08, front - d - B - 0.3, PATH, { y: -0.06, z: (d + 0.3 + B + front) / 2 });
    for (let z = d + B + 0.9; z < front - 0.5; z += 1.1) k.box(2.4, 0.02, 0.04, shade(PATH, 0.8), { y: -0.01, z });
    for (const sx of [-1, 1]) for (let z = d + B + 2; z < front - 1; z += 3.5) lanternPost(k, sx * 1.7, -0.06, z, 1.6);
    const pz0 = front - 1.5, pz1 = front + 15;
    k.box(2.4, 0.16, pz1 - pz0, DECK, { y: 0.05, z: (pz0 + pz1) / 2 });
    for (let z = pz0 + 0.4; z < pz1; z += 0.45) k.box(2.4, 0.01, 0.03, shade(DECK, 0.75), { y: 0.135, z });
    for (const sx of [-1.1, 1.1]) for (let z = pz0 + 1; z <= pz1; z += 2.5) k.cyl(0.13, 0.13, 1.6, C.woodDark, { x: sx, y: -0.45, z }, 8);
    for (const sx of [-1.15, 1.15]) for (let z = pz0 + 3.5; z <= pz1; z += 5) lanternPost(k, sx, 0.13, z, 1.4);
    // palms and flowers either side of the path, and a sign for the Aquarium
    for (const sx of [-1, 1]) for (let z = d + B + 2.5; z < front - 2; z += 4 + rng() * 2) {
      const x = sx * (4.5 + rng() * (w - 5));
      palmAt(x, z, 1 + rng() * 0.3);
      bush(k, x + sx * 1.4, -0.06, z + 1.2, rng, 0.8, true);
    }
    k.with({ x: 2.4, z: d + B + 1.2, ry: -0.3 }, () => {
      for (const sx of [-0.7, 0.7]) k.box(0.12, 1.4, 0.12, C.woodDark, { x: sx, y: 0.7 });
      k.box(1.8, 0.7, 0.12, '#3d6470', { y: 1.25 });
      k.box(1.9, 0.08, 0.16, '#d8c9a3', { y: 1.62 });
      for (let i = 0; i < 3; i++) k.box(0.28, 0.12, 0.03, ['#f2b43c', '#e0705a', '#9fd6e0'][i], { x: -0.5 + i * 0.5, y: 1.25, z: 0.07 });
    });
    rowboat(k, 2.4, pz0 + 8, 0.12, '#d9473f');
    rowboat(k, -2.5, pz0 + 11.5, -0.2, '#3f7fb5');
    k.with({ x: 3.6, y: SEA_Y, z: pz1 - 1.5, ry: 0.15 }, () => sailboat(k, '#f2c14e'));

    // the beach: palms, umbrellas, loungers, a sandcastle, rocks at the waterline
    const lx = -ox - B - 5;
    for (let z = -1; z < d + 8; z += 3.4 + rng() * 2) palmAt(lx + (rng() - 0.5) * 1.6, z, 1.1 + rng() * 0.3);
    for (let z = 2; z < d + 6; z += 3 + rng() * 2) palmAt(ox + B + 3.8 + rng() * 0.8, z, 1 + rng() * 0.3);
    const brolly = ['#e4574b', '#3f9fb0', '#f2c14e', '#7a5a9c'];
    let bi = 0;
    for (let z = 4; z < d; z += 7) {
      const bx = lx - 2.2;
      umbrella(side(bx, z), bx, z, brolly[bi++ % brolly.length]);
      lounger(k, bx + 0.9, z + 0.4, -0.25, brolly[bi % brolly.length]);
    }
    k.with({ x: lx - 1.6, z: d + 4 }, () => {
      k.box(1.1, 0.35, 1.1, SAND, { y: 0.1 });
      for (const [x, z] of [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) k.cyl(0.18, 0.2, 0.6, SAND, { x, y: 0.3, z }, 8);
      k.cone(0.22, 0.4, '#e4574b', { y: 0.6 }, 6);
    });
    for (let i = 0; i < 26; i++) {
      const j = Math.floor(rng() * shore.length);
      const p = { x: (shore[j].x + wet[j].x) / 2, z: (shore[j].z + wet[j].z) / 2 };
      if (p.z > front - 3 && Math.abs(p.x) < 4) continue; // keep the pier's way clear
      if (p.z < vz0 + 1 && p.x > -8 && p.x < 2) continue; // and the viewing deck's
      rock(k, p.x, p.z, 0.4 + rng() * 0.6, rng);
    }

    // further out: islands, one with a lighthouse
    const isles: [number, number, number, boolean][] = [
      [cx - ax - 32, cz - 18, 9, true],
      [cx + ax + 40, cz - 30, 12, false],
      [cx + ax + 26, cz + az + 22, 7, false],
      [cx - 30, cz - az - 48, 14, false],
    ];
    isles.forEach(([x, z, r, light], i) => {
      farIsland(k, x, z, r, rng, light);
      (this.seaU.uIsl.value as THREE.Vector4[])[i].set(x, z, r + 1.2, 0);
    });
    (this.seaU.uIsle.value as THREE.Vector4).set(cx, cz, ax - 0.5, az - 0.5);
    this.group.add(k.build({ castShadow: false, receiveShadow: false, material: this.mat }));
    const normal = { f: [0, 1], b: [0, -1], l: [-1, 0], r: [1, 0] } as const;
    for (const key of ['f', 'b', 'l', 'r'] as const) {
      if (sides[key].empty) continue;
      const obj = sides[key].build({ castShadow: false, receiveShadow: false, material: this.mat });
      this.group.add(obj);
      this.tall.push({ obj, n: new THREE.Vector3(normal[key][0], 0, normal[key][1]) });
    }

    // the sea, out to the horizon
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), new THREE.ShaderMaterial({ uniforms: this.seaU, vertexShader: seaVertex, fragmentShader: seaFragment, fog: true }));
    sea.rotation.x = -Math.PI / 2;
    sea.position.set(cx, SEA_Y, cz);
    this.group.add(sea);

    // sailboats going round, and clouds drifting by
    const sails = ['#ffffff', '#e4574b', '#3f9fb0'];
    for (let i = 0; i < 3; i++) {
      const bk = new Kit();
      sailboat(bk, sails[i]);
      const obj = bk.build({ castShadow: false, receiveShadow: false, material: this.mat });
      obj.position.y = SEA_Y;
      this.group.add(obj);
      this.boats.push({ obj, cx, cz, r: Math.max(ax, az) + 22 + i * 14, a: i * 2.1, sp: (i % 2 ? -1 : 1) * (0.025 - i * 0.004) });
    }
    for (let i = 0; i < 7; i++) {
      const ck = new Kit();
      cloud(ck, rng);
      const obj = ck.build({ castShadow: false, receiveShadow: false, material: this.mat });
      const a = rng() * Math.PI * 2, r = Math.max(ax, az) + 30 + rng() * 60;
      obj.position.set(cx + Math.cos(a) * r, 16 + rng() * 6, cz + Math.sin(a) * r);
      this.group.add(obj);
      this.clouds.push({ obj, sp: 0.4 + rng() * 0.5 });
    }
    this.update(0);
    return this.group;
  }

  /** Sky, sea and light to match the island's time of day. */
  setLook(l: OutsideLook) {
    const key = `${l.top}${l.mid}${l.hor}`;
    if (key !== this.skyKey) {
      this.skyKey = key;
      const g = this.skyCanvas.getContext('2d')!;
      const grad = g.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, l.top);
      grad.addColorStop(0.55, l.mid);
      grad.addColorStop(1, l.hor);
      g.fillStyle = grad;
      g.fillRect(0, 0, 2, 256);
      this.skyTex.needsUpdate = true;
    }
    (this.scene.fog as THREE.Fog).color.set(l.hor);
    (this.seaU.uTint.value as THREE.Color).set(l.tint);
    (this.foamU.uTint.value as THREE.Color).set(l.tint);
    this.seaU.uSpec.value = l.spec;
    (this.seaU.fogColor.value as THREE.Color).set(l.hor);
    (this.foamU.fogColor.value as THREE.Color).set(l.hor);
    // the hall's own lights stay bright; outside dims and cools as night falls
    this.mat.color.set('#ffffff').lerp(new THREE.Color('#3a4a78'), l.night * 0.8);
  }

  update(dt: number, camera?: THREE.Camera) {
    this.t += dt;
    if (camera) {
      // close in, the palms on the camera's side would hide the room: leave them out of the picture
      camera.getWorldDirection(this.look);
      const near = camera.position.y < 10;
      for (const s of this.tall) s.obj.visible = !(near && s.n.dot(this.look) < -0.2);
    }
    this.seaU.uTime.value = this.t;
    this.foamU.uTime.value = this.t;
    for (const b of this.boats) {
      b.a += b.sp * dt;
      b.obj.position.x = b.cx + Math.cos(b.a) * b.r;
      b.obj.position.z = b.cz + Math.sin(b.a) * b.r;
      b.obj.rotation.y = Math.atan2(-Math.sin(b.a) * b.sp, Math.cos(b.a) * b.sp);
      b.obj.rotation.z = Math.sin(this.t * 0.9 + b.r) * 0.04;
    }
    for (const c of this.clouds) {
      c.obj.position.x += c.sp * dt;
      if (c.obj.position.x > 220) c.obj.position.x -= 440;
    }
  }

  dispose() {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      if (m.material !== this.mat) (m.material as THREE.Material).dispose();
    });
    this.group.clear();
    this.boats = [];
    this.clouds = [];
    this.tall = [];
  }
}
