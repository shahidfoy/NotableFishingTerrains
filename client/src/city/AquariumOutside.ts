// What you see through the Aquarium's glass. The building on your base is the way in: stairs lead
// down from it to a gallery on the seabed under the base, so the hall can be as big as the
// collection needs while the building up top keeps its four tiles. Through the windows and past
// the cut-away walls is the sea under your base: the concrete pillars the platform stands on,
// with weed and barnacles round their feet and a few things that fell off the deck (a tyre, a
// crate, an anchor on its chain), sunlight falling in shafts, caustics dancing on the sand, a
// reef with corals, sea fans, anemones and kelp, wild fish going past and bubbles rising.
// The light down here follows the island's clock (DayNight.ts): bright teal by day, deep blue at
// night, when the lamps on the pillars and the glow of the hall are what you see by.

import * as THREE from 'three';
import { GLOW_MAT, Kit, SOLID_MAT, shade } from '../world/Kit';
import { mulberry32, Rng } from '../util/math';
import { C } from './props';

/** The look of the sky and sea right now (DayNight.look). */
export interface OutsideLook {
  top: string;
  mid: string;
  hor: string;
  tint: string;
  spec: number;
  night: number;
}

const FLOOR_Y = -0.25;
const PILLAR_H = 40;
const SPACING = 7.2; // three of the base's 2.4 m tiles
const CORAL = ['#ff7a6e', '#ff9e5e', '#f6c85f', '#c77dff', '#6fc3ff', '#ff6fb5', '#8ee59b', '#e85d75'];
const FAN = ['#b94bd6', '#e8505b', '#ff8c42', '#f2c14e', '#7b5cff'];
const ANEMONE = ['#ff8fc2', '#c49bff', '#7ee0c2', '#ffd27a'];
const KELP = ['#8a8a3a', '#9c8f3f', '#7a8a3c', '#a39a48'];
const GRASS = ['#5f9f4f', '#6fb35a', '#4f8a44'];
const SCHOOL = ['#f2b43c', '#9fd6e0', '#e0705a', '#c9d3d8'];
type Side = 'f' | 'b' | 'l' | 'r';
const SIDES: Side[] = ['f', 'b', 'l', 'r'];

const bedVertex = /* glsl */ `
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

const bedFragment = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uTime;
uniform vec3 uSand;
uniform vec3 uTint;
uniform float uSun;
varying vec3 vW;
vec2 h2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i).x, h2(i + vec2(1.0, 0.0)).x, f.x), mix(h2(i + vec2(0.0, 1.0)).x, h2(i + vec2(1.0, 1.0)).x, f.x), f.y);
}
// distance to the nearest edge between slowly moving cells: the bright web of caustics
float cells(vec2 x, float t) {
  vec2 n = floor(x), f = fract(x);
  float f1 = 8.0, f2 = 8.0;
  for (int j = -1; j <= 1; j++)
  for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 o = 0.5 + 0.45 * sin(t + 6.2831 * h2(n + g));
    float d = length(g + o - f);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
  }
  return f2 - f1;
}
void main() {
  vec2 p = vW.xz;
  vec3 col = uSand * (0.86 + 0.2 * vn(p * 0.18) + 0.06 * vn(p * 1.7));
  // ripples in the sand
  col *= 0.94 + 0.06 * sin(p.x * 1.3 + p.y * 0.4 + vn(p * 0.3) * 6.0);
  float c = 1.0 - smoothstep(0.0, 0.12, cells(p * 0.42, uTime * 0.6));
  float c2 = 1.0 - smoothstep(0.0, 0.1, cells(p * 0.7 + 3.1, uTime * 0.75));
  col += vec3(0.9, 1.0, 0.95) * (c * 0.22 + c2 * 0.12) * uSun;
  col *= uTint;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/** A soft vertical gradient (v = 0 at the bottom) for light shafts and pillars fading into the water. */
function fadeTexture(stops: [number, string][]) {
  const cv = document.createElement('canvas');
  cv.width = 4;
  cv.height = 128;
  const g = cv.getContext('2d')!;
  const grad = g.createLinearGradient(0, 128, 0, 0);
  for (const [at, c] of stops) grad.addColorStop(at, c);
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(cv);
}

function coral(k: Kit, x: number, z: number, rng: Rng) {
  const col = CORAL[Math.floor(rng() * CORAL.length)];
  const kind = rng();
  if (kind < 0.35) {
    // brain coral
    k.sphere(0.45 + rng() * 0.4, col, { x, y: FLOOR_Y, z, sy: 0.6 }, 10, 7);
  } else if (kind < 0.7) {
    // branching coral
    const n = 4 + Math.floor(rng() * 3);
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2, h = 0.6 + rng() * 0.7;
      k.cyl(0.06, 0.1, h, col, { x: x + Math.cos(a) * 0.2, y: FLOOR_Y + h / 2, z: z + Math.sin(a) * 0.2, rx: Math.sin(a) * 0.4, rz: -Math.cos(a) * 0.4 }, 6);
      k.sphere(0.1, shade(col, 1.15), { x: x + Math.cos(a) * (0.2 + h * 0.2), y: FLOOR_Y + h * 0.95, z: z + Math.sin(a) * (0.2 + h * 0.2) }, 6, 4);
    }
  } else {
    // table coral
    k.cyl(0.08, 0.14, 0.5, shade(col, 0.8), { x, y: FLOOR_Y + 0.25, z }, 6);
    k.cyl(0.75 + rng() * 0.3, 0.6, 0.12, col, { x, y: FLOOR_Y + 0.55, z }, 14);
  }
}

function fan(k: Kit, x: number, z: number, rng: Rng) {
  const col = FAN[Math.floor(rng() * FAN.length)];
  const r = 0.55 + rng() * 0.4;
  const geo = new THREE.CircleGeometry(r, 12, 0, Math.PI);
  k.add(geo, col, { x, y: FLOOR_Y + 0.05, z, ry: rng() * Math.PI });
  k.add(geo.clone().rotateY(Math.PI), shade(col, 0.85), { x, y: FLOOR_Y + 0.05, z, ry: rng() * Math.PI });
  k.cyl(0.04, 0.05, 0.3, shade(col, 0.7), { x, y: FLOOR_Y + 0.12, z }, 5);
}

function anemone(k: Kit, x: number, z: number, rng: Rng) {
  const col = ANEMONE[Math.floor(rng() * ANEMONE.length)];
  k.cyl(0.22, 0.26, 0.25, shade(col, 0.75), { x, y: FLOOR_Y + 0.12, z }, 10);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    k.cyl(0.03, 0.045, 0.4, col, { x: x + Math.cos(a) * 0.15, y: FLOOR_Y + 0.42, z: z + Math.sin(a) * 0.15, rx: Math.sin(a) * 0.5, rz: -Math.cos(a) * 0.5 }, 5);
  }
}

function kelp(k: Kit, x: number, z: number, rng: Rng, tall = 1) {
  const col = KELP[Math.floor(rng() * KELP.length)];
  const n = Math.round((6 + rng() * 5) * tall);
  let px = x, pz = z;
  const lean = rng() * Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const y = FLOOR_Y + i * 0.55;
    px += Math.cos(lean + i * 0.5) * 0.05;
    pz += Math.sin(lean + i * 0.5) * 0.05;
    k.box(0.05, 0.58, 0.05, shade(col, 0.8), { x: px, y: y + 0.29, z: pz });
    k.box(0.36, 0.5, 0.03, i % 2 ? col : shade(col, 1.12), { x: px + 0.15, y: y + 0.3, z: pz, ry: i * 1.3, rz: 0.25 });
  }
}

function grass(k: Kit, x: number, z: number, rng: Rng) {
  for (let i = 0; i < 9; i++) {
    const h = 0.3 + rng() * 0.45;
    k.box(0.05, h, 0.02, GRASS[i % GRASS.length], { x: x + (rng() - 0.5) * 1.2, y: FLOOR_Y + h / 2, z: z + (rng() - 0.5) * 1.2, ry: rng() * 3, rz: (rng() - 0.5) * 0.4 });
  }
}

function rock(k: Kit, x: number, z: number, size: number, rng: Rng) {
  k.add(new THREE.DodecahedronGeometry(1, 0), shade('#8d9a92', 0.85 + rng() * 0.3), { x, y: FLOOR_Y + size * 0.2, z, sx: size * (0.9 + rng() * 0.5), sy: size * (0.5 + rng() * 0.35), sz: size * (0.9 + rng() * 0.5), ry: rng() * 6 });
}

function starfish(k: Kit, x: number, z: number, rng: Rng) {
  const col = ['#ff7043', '#e53950', '#ffb347'][Math.floor(rng() * 3)];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng();
    k.box(0.3, 0.05, 0.09, col, { x: x + Math.cos(a) * 0.14, y: FLOOR_Y + 0.03, z: z + Math.sin(a) * 0.14, ry: -a });
  }
}

/** One wild fish, head toward +x. */
function wildFish(k: Kit, x: number, y: number, z: number, len: number, col: string) {
  k.sphere(0.5, col, { x, y, z, sx: len, sy: len * 0.36, sz: len * 0.28 }, 8, 6);
  k.cone(len * 0.2, len * 0.28, shade(col, 0.8), { x: x - len * 0.58, y, z, rz: Math.PI / 2, sz: 0.35 }, 4);
}

interface School { obj: THREE.Object3D; a: number; sp: number; rx: number; rz: number; y: number }

export class AquariumOutside {
  readonly group = new THREE.Group();
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  private pillarMat = new THREE.MeshStandardMaterial({ color: '#9aa3a0', roughness: 0.9, transparent: true, alphaMap: fadeTexture([[0, '#fff'], [0.3, '#fff'], [0.75, '#000'], [1, '#000']]) });
  private rayMat = new THREE.MeshBasicMaterial({ color: '#e9fff7', transparent: true, opacity: 0.14, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, alphaMap: fadeTexture([[0, '#000'], [0.25, '#fff'], [0.85, '#777'], [1, '#000']]), fog: false });
  private bubbleMat = new THREE.PointsMaterial({ color: '#dff7ff', size: 0.16, transparent: true, opacity: 0.7, depthWrite: false });
  private bedMat: THREE.ShaderMaterial;
  private bedU: Record<string, THREE.IUniform>;
  private schools: School[] = [];
  private rays: THREE.Mesh[] = [];
  private bubbles: THREE.Points | null = null;
  private bubbleSeed = new Float32Array(0);
  /** Tall things on each side of the hall, hidden when they stand between the camera and the room. */
  private tall: { obj: THREE.Object3D; n: THREE.Vector3; always: boolean }[] = [];
  private bgTop = new THREE.Color();
  private bgBot = new THREE.Color();
  private bgCanvas = document.createElement('canvas');
  private bgTex: THREE.CanvasTexture;
  private bgKey = '';
  private look = new THREE.Vector3();
  private centre = new THREE.Vector3();
  private t = 0;

  constructor(private scene: THREE.Scene) {
    this.mat.onBeforeCompile = SOLID_MAT.onBeforeCompile;
    this.bgCanvas.width = 2;
    this.bgCanvas.height = 256;
    this.bgTex = new THREE.CanvasTexture(this.bgCanvas);
    this.bgTex.colorSpace = THREE.SRGBColorSpace;
    scene.background = this.bgTex;
    scene.fog = new THREE.Fog('#2f8f98', 40, 110);
    this.bedU = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      { uTime: { value: 0 }, uSand: { value: new THREE.Color('#d9c79a') }, uTint: { value: new THREE.Color('#ffffff') }, uSun: { value: 1 } },
    ]);
    this.bedMat = new THREE.ShaderMaterial({ uniforms: this.bedU, vertexShader: bedVertex, fragmentShader: bedFragment, fog: true });
    this.setLook({ top: '#86c3c8', mid: '#b9dcd8', hor: '#cde6e0', tint: '#ffffff', spec: 1, night: 0 });
  }

  /** Build the sea round a hall `w` half-wide and `d` deep (z 0 at the back wall .. d at the door). */
  build(w: number, d: number) {
    this.dispose();
    const rng = mulberry32(23);
    const k = new Kit();
    const ox = w + 0.3, cz = d / 2;
    this.centre.set(0, 0, cz);
    const sides: Record<Side, Kit> = { f: new Kit(), b: new Kit(), l: new Kit(), r: new Kit() };
    const sideOf = (x: number, z: number): Side => {
      const dx = Math.abs(x) - ox, dz = z < cz ? -0.3 - z : z - d - 0.3;
      return dx > dz ? (x < 0 ? 'l' : 'r') : z < cz ? 'b' : 'f';
    };
    const outside = (x: number, z: number, m = 1.2) => Math.abs(x) > ox + m || z < -0.3 - m || z > d + 0.3 + m;
    const stairs = (x: number, z: number) => Math.abs(x) < 3.2 && z > d - 1 && z < d + 12;

    // the seabed: sand with caustics, out into the blue
    const bed = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), this.bedMat);
    bed.rotation.x = -Math.PI / 2;
    bed.position.set(0, FLOOR_Y, cz);
    this.group.add(bed);
    // the hall sits on a low concrete footing, like the base's own slabs. Its top stays a little
    // below the hall's floor (whose top is at y = 0): at the same height the two fight over which
    // is drawn, and the floor flickers between dark and light as the camera moves.
    k.box(ox * 2 + 1.2, 0.5, d + 1.8, C.concrete, { y: -0.33, z: cz });

    // the pillars your base stands on, every three tiles, with weed and barnacles round their feet
    const pillars: Record<Side, THREE.Matrix4[]> = { f: [], b: [], l: [], r: [] };
    const reach = 3; // rows of pillars beyond the hall on every side
    const x0 = -Math.ceil(ox / SPACING + reach) * SPACING, z0 = -reach * SPACING;
    for (let x = x0; x <= -x0; x += SPACING)
      for (let z = z0; z <= d + reach * SPACING; z += SPACING) {
        const px = x + (rng() - 0.5) * 0.6, pz = z + (rng() - 0.5) * 0.6;
        if (!outside(px, pz, 2.2) || stairs(px, pz)) continue;
        const side = sideOf(px, pz);
        pillars[side].push(new THREE.Matrix4().makeTranslation(px, FLOOR_Y + PILLAR_H / 2, pz));
        k.cyl(0.78, 0.9, 0.5, '#6f8a6a', { x: px, y: FLOOR_Y + 0.25, z: pz }, 14);
        for (let i = 0; i < 6; i++) {
          const a = rng() * Math.PI * 2, y = FLOOR_Y + 0.4 + rng() * 1.6;
          k.sphere(0.12 + rng() * 0.08, rng() < 0.5 ? '#d8d2c2' : '#5f8a5a', { x: px + Math.cos(a) * 0.62, y, z: pz + Math.sin(a) * 0.62, sy: 0.6 }, 6, 4);
        }
        if (rng() < 0.3) {
          // a lamp bolted to the pillar, facing the hall, lit at night
          const a = Math.atan2(cz - pz, -px);
          sides[side].box(0.3, 0.4, 0.3, C.dark, { x: px + Math.cos(a) * 0.7, y: 3.2, z: pz + Math.sin(a) * 0.7 });
          sides[side].box(0.22, 0.3, 0.22, C.lit, { x: px + Math.cos(a) * 0.82, y: 3.2, z: pz + Math.sin(a) * 0.82 }, true);
        }
        if (rng() < 0.3) kelp(sides[side], px + 1.2, pz + 0.6, rng, 1.2);
      }
    const pillarGeo = new THREE.CylinderGeometry(0.6, 0.6, PILLAR_H, 14);
    for (const key of SIDES) {
      const list = pillars[key];
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(pillarGeo.clone(), this.pillarMat, list.length);
      list.forEach((m, i) => im.setMatrixAt(i, m));
      im.frustumCulled = false;
      this.group.add(im);
      this.tall.push({ obj: im, n: AquariumOutside.normal(key), always: true });
    }
    pillarGeo.dispose();

    // things that fell off the deck above: a tyre, an anchor on its chain, a crate
    k.add(new THREE.TorusGeometry(0.5, 0.2, 8, 16), C.tire, { x: -ox - 4, y: FLOOR_Y + 0.15, z: 3, rx: Math.PI / 2 - 0.2 });
    k.with({ x: ox + 5, z: d * 0.3, ry: 0.6 }, () => {
      k.cyl(0.09, 0.09, 1.6, C.metalDark, { y: FLOOR_Y + 0.25, rz: Math.PI / 2 - 0.15 });
      k.add(new THREE.TorusGeometry(0.55, 0.09, 6, 12, Math.PI), C.metalDark, { x: 0.75, y: FLOOR_Y + 0.12, rx: Math.PI / 2, rz: Math.PI / 2 });
      for (let i = 0; i < 9; i++) k.add(new THREE.TorusGeometry(0.12, 0.035, 5, 8), '#6b5a4a', { x: -0.95 - i * 0.2, y: FLOOR_Y + 0.05, z: Math.sin(i) * 0.15, rx: i % 2 ? 0 : Math.PI / 2 });
    });
    k.box(0.7, 0.7, 0.7, shade(C.woodLight, 0.75), { x: -ox - 6, y: FLOOR_Y + 0.3, z: d * 0.7, ry: 0.5, rz: 0.2 });

    // the reef round the gallery
    for (let i = 0; i < 320; i++) {
      const a = rng() * Math.PI * 2, out = 1.5 + rng() * rng() * 18;
      const x = Math.cos(a) * (ox + out), z = cz + Math.sin(a) * (cz + out);
      if (!outside(x, z, 1.4) || stairs(x, z)) continue;
      const pick = rng();
      if (pick < 0.3) coral(k, x, z, rng);
      else if (pick < 0.45) fan(k, x, z, rng);
      else if (pick < 0.58) anemone(k, x, z, rng);
      else if (pick < 0.72) grass(k, x, z, rng);
      else if (pick < 0.82) rock(k, x, z, 0.4 + rng() * 0.8, rng);
      else if (pick < 0.9) starfish(k, x, z, rng);
      else kelp(sides[sideOf(x, z)], x, z, rng, 0.8 + rng() * 0.6);
    }

    // the way in: stairs from the door up through a glass tunnel to the building on your base
    const s0 = d + 0.3, run = 0.5, rise = 0.32, steps = 12;
    const f = sides.f;
    for (let i = 0; i < steps; i++) {
      const top = rise * (i + 1);
      f.box(2.2, top, run, i % 2 ? '#cfc6b0' : '#c4baa2', { y: top / 2, z: s0 + run / 2 + i * run });
    }
    const tz = s0 + (steps * run) / 2, tl = steps * run;
    for (const sx of [-1, 1]) {
      f.box(0.12, 0.18, tl + 0.4, C.metalDark, { x: sx * 1.25, y: 4.3, z: tz });
      for (let i = 0; i <= 4; i++) f.box(0.14, 4.6, 0.14, C.metalDark, { x: sx * 1.25, y: 2.3, z: s0 + (i / 4) * tl });
    }
    f.box(2.64, 0.14, tl + 0.4, C.metalDark, { y: 4.6, z: tz });
    // the shaft that rises to the base, with light spilling down it
    f.cyl(1.9, 1.9, 34, C.concrete, { y: 4.6 + 17, z: s0 + tl + 1.6 }, 20);
    f.cyl(2.05, 2.05, 0.3, C.metalDark, { y: 4.7, z: s0 + tl + 1.6 }, 20);
    f.cyl(1.92, 1.92, 0.25, C.lit, { y: 4.4, z: s0 + tl + 1.6 }, 20, true);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(2.5, 4.6, tl), new THREE.MeshStandardMaterial({ color: '#d8f3f8', transparent: true, opacity: 0.18, depthWrite: false, roughness: 0.1 }));
    glass.position.set(0, 2.3, tz);

    this.group.add(k.build({ castShadow: false, receiveShadow: false, material: this.mat }));
    for (const key of SIDES) {
      if (sides[key].empty) continue;
      const obj = sides[key].build({ castShadow: false, receiveShadow: false, material: this.mat });
      if (key === 'f') obj.add(glass);
      this.group.add(obj);
      this.tall.push({ obj, n: AquariumOutside.normal(key), always: false });
    }

    // sunlight falling in shafts
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rng() * 0.4;
      const ray = new THREE.Mesh(new THREE.PlaneGeometry(2.5 + rng() * 2, 26), this.rayMat);
      ray.position.set(Math.cos(a) * (ox + 5 + rng() * 8), 12, cz + Math.sin(a) * (cz + 5 + rng() * 8));
      ray.rotation.set(0, rng() * Math.PI, 0.18);
      this.group.add(ray);
      this.rays.push(ray);
    }

    // wild fish going round the gallery in schools
    for (let s = 0; s < 4; s++) {
      const fk = new Kit();
      const col = SCHOOL[s % SCHOOL.length], n = 7 + Math.floor(rng() * 6), len = 0.4 + rng() * 0.25;
      for (let i = 0; i < n; i++) wildFish(fk, (rng() - 0.5) * 2.6, (rng() - 0.5) * 1.0, (rng() - 0.5) * 2.6, len * (0.85 + rng() * 0.3), shade(col, 0.9 + rng() * 0.2));
      const obj = fk.build({ castShadow: false, receiveShadow: false, material: this.mat });
      this.group.add(obj);
      this.schools.push({ obj, a: rng() * Math.PI * 2, sp: (s % 2 ? -1 : 1) * (0.05 + rng() * 0.04), rx: ox + 4 + s * 2.5, rz: cz + 4 + s * 2.5, y: 1.2 + rng() * 2 });
    }

    // bubbles rising from the reef
    const nb = 80;
    const pos = new Float32Array(nb * 3);
    this.bubbleSeed = new Float32Array(nb * 3);
    for (let i = 0; i < nb; i++) {
      let x = 0, z = 0;
      do {
        const a = rng() * Math.PI * 2;
        x = Math.cos(a) * (ox + 2 + rng() * 10);
        z = cz + Math.sin(a) * (cz + 2 + rng() * 10);
      } while (!outside(x, z, 1));
      this.bubbleSeed.set([x, z, rng() * 12], i * 3);
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.bubbles = new THREE.Points(bg, this.bubbleMat);
    this.bubbles.frustumCulled = false;
    this.group.add(this.bubbles);
    this.update(0);
    return this.group;
  }

  private static normal(key: Side) {
    const n = { f: [0, 1], b: [0, -1], l: [-1, 0], r: [1, 0] }[key];
    return new THREE.Vector3(n[0], 0, n[1]);
  }

  /** Light under the sea to match the island's time of day. */
  setLook(l: OutsideLook) {
    const night = l.night;
    this.bgTop.set('#6fd0cf').lerp(new THREE.Color('#123257'), night);
    this.bgBot.set('#1f6f80').lerp(new THREE.Color('#06142a'), night);
    const key = this.bgTop.getHexString() + this.bgBot.getHexString();
    if (key !== this.bgKey) {
      this.bgKey = key;
      const g = this.bgCanvas.getContext('2d')!;
      const grad = g.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, '#' + this.bgTop.getHexString());
      grad.addColorStop(1, '#' + this.bgBot.getHexString());
      g.fillStyle = grad;
      g.fillRect(0, 0, 2, 256);
      this.bgTex.needsUpdate = true;
    }
    const fog = this.scene.fog as THREE.Fog;
    fog.color.set('#2f8f98').lerp(new THREE.Color('#0a2242'), night);
    (this.bedU.uTint.value as THREE.Color).set('#ffffff').lerp(new THREE.Color('#41557f'), night * 0.85);
    this.bedU.uSun.value = 1 - night;
    this.rayMat.opacity = 0.14 * (1 - night);
    this.mat.color.set('#ffffff').lerp(new THREE.Color('#3a4a78'), night * 0.8);
    this.pillarMat.color.set('#9aa3a0').lerp(new THREE.Color('#2e3b55'), night * 0.8);
  }

  update(dt: number, camera?: THREE.Camera) {
    this.t += dt;
    this.bedU.uTime.value = this.t;
    if (camera) {
      // pillars, and up close the tall weed and the stairs, step aside on the camera's side
      camera.getWorldDirection(this.look);
      const near = camera.position.y < 24;
      for (const s of this.tall) s.obj.visible = !((s.always || near) && s.n.dot(this.look) < -0.2);
      // the water closes in past the far side of the room, however far out the camera is
      const fog = this.scene.fog as THREE.Fog;
      const dist = camera.position.distanceTo(this.centre);
      fog.near = dist + 8;
      fog.far = dist + 70;
    }
    for (const s of this.schools) {
      s.a += s.sp * dt;
      s.obj.position.set(Math.cos(s.a) * s.rx, s.y + Math.sin(this.t * 0.7 + s.rx) * 0.3, this.centre.z + Math.sin(s.a) * s.rz);
      const vx = -Math.sin(s.a) * s.rx * s.sp, vz = Math.cos(s.a) * s.rz * s.sp;
      s.obj.rotation.y = Math.atan2(-vz, vx);
    }
    for (let i = 0; i < this.rays.length; i++) this.rays[i].rotation.z = 0.18 + Math.sin(this.t * 0.3 + i) * 0.05;
    if (this.bubbles) {
      const p = this.bubbles.geometry.attributes.position as THREE.BufferAttribute;
      const s = this.bubbleSeed;
      for (let i = 0; i < p.count; i++) {
        const y = (s[i * 3 + 2] + this.t * (0.8 + (i % 5) * 0.15)) % 12;
        p.setXYZ(i, s[i * 3] + Math.sin(this.t * 2 + i) * 0.08, FLOOR_Y + y, s[i * 3 + 1]);
      }
      p.needsUpdate = true;
    }
  }

  dispose() {
    const keep: THREE.Material[] = [this.mat, this.pillarMat, this.rayMat, this.bubbleMat, this.bedMat, SOLID_MAT, GLOW_MAT];
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh && !(o as THREE.Points).isPoints) return;
      m.geometry.dispose();
      if (!keep.includes(m.material as THREE.Material)) (m.material as THREE.Material).dispose();
    });
    this.group.clear();
    this.schools = [];
    this.rays = [];
    this.bubbles = null;
    this.tall = [];
  }
}
