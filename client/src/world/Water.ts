// Stylized shallow-sea water: depth-tinted and translucent (the sandy seabed and fish show
// through), animated caustics, lacy shoreline foam that surges in and out, and sun glitter. At
// night it glows wherever something bioluminescent swims beneath it (Glow.ts).

import * as THREE from 'three';
import type { BankDef } from './Seafloor';
import { SLOPE, WORLD } from './Terrain';
import type { IslandDef } from './islandField';
import { NIGHT, takeGlows } from './Glow';
import { SEA_TIME } from './Underwater';

const vertex = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const fragment = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uTime;
uniform sampler2D uDepth;
uniform float uWorld;
uniform vec3 uShallow;
uniform vec3 uMid;
uniform vec3 uDeep;
uniform vec3 uSunDir;
uniform vec3 uTint; // light on the water: white by day, dim blue at night (DayNight.ts)
uniform float uSpec;
// nearest islands out at sea: (x, z, radius, shelf width) and their coastline phases
uniform vec4 uIsl[ISLES];
uniform vec4 uIslP[ISLES];
// nearest shallow banks out at sea: (x, z, radius, top depth) and their edge phases (Seafloor.ts)
uniform vec4 uBank[BANKS];
uniform vec2 uBankP[BANKS];
// bioluminescence (Glow.ts): (x, z, radius, strength) and colour of the nearest glows, and how dark it is
uniform vec4 uGlow[GLOWS];
uniform vec3 uGlowC[GLOWS];
uniform float uNight;
varying vec3 vWorld;

vec2 h2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = h2(i).x, b = h2(i + vec2(1.0, 0.0)).x, c = h2(i + vec2(0.0, 1.0)).x, d = h2(i + vec2(1.0, 1.0)).x;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return s;
}
// x: distance to nearest animated cell point, y: distance to cell border (F2 - F1)
vec2 voronoi(vec2 x, float t) {
  vec2 n = floor(x), f = fract(x);
  float f1 = 8.0, f2 = 8.0;
  for (int j = -1; j <= 1; j++)
  for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 o = 0.5 + 0.45 * sin(t + 6.2831 * h2(n + g));
    float d = length(g + o - f);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
  }
  return vec2(f1, f2 - f1);
}

void main() {
  vec2 p = vWorld.xz;
  vec4 tex = texture2D(uDepth, p / uWorld + 0.5);
  // two depths: the gameplay one (open water counts as 6 m) for the surf, and the depth of the
  // floor as drawn (which drops away to the abyss) for colour and clarity
  float depth = tex.r * 6.0;
  float vdepth = tex.g * 32.0;
  // beyond the detailed home seabed it is open ocean
  vec2 edge2 = abs(p) - (uWorld * 0.5 - 6.0);
  float open = clamp(max(edge2.x, edge2.y) / 6.0, 0.0, 1.0);
  depth = mix(depth, 6.0, open);
  vdepth = mix(vdepth, 32.0, open);
  // island shelves: the same coastline and slope as islandField.ts, so foam hugs the beach
  for (int i = 0; i < ISLES; i++) {
    vec4 is = uIsl[i];
    if (is.z <= 0.0) continue;
    vec2 d = p - is.xy;
    float dist = length(d);
    if (dist > is.z * 1.42 + is.w + SLOPE) continue;
    float th = atan(d.y, d.x);
    vec4 ph = uIslP[i];
    float R = is.z * (1.0 + 0.15 * sin(th + ph.x) + 0.13 * sin(2.0 * th + ph.y) + 0.08 * sin(3.0 * th + ph.z) + 0.06 * sin(5.0 * th + ph.w));
    float shelf = 6.0 * pow(clamp((dist - R) / is.w, 0.0, 1.0), 0.8);
    depth = min(depth, shelf);
    // past the shelf the floor keeps sloping down to the abyss
    vdepth = min(vdepth, shelf + 24.0 * smoothstep(0.0, SLOPE, dist - R - is.w));
  }
  // banks: a flat top a few metres down, its rim sloping away
  for (int i = 0; i < BANKS; i++) {
    vec4 b = uBank[i];
    if (b.z <= 0.0) continue;
    vec2 d = p - b.xy;
    float dist = length(d);
    if (dist > b.z * 1.3 + SLOPE) continue;
    float th = atan(d.y, d.x);
    float R = b.z * (1.0 + 0.18 * sin(2.0 * th + uBankP[i].x) + 0.1 * sin(3.0 * th + uBankP[i].y));
    float top = b.w + 1.2 * smoothstep(R * 0.55, R, dist);
    vdepth = min(vdepth, top + (30.0 - top) * smoothstep(0.0, SLOPE, dist - R));
  }
  float dn = clamp(vdepth / 5.0, 0.0, 1.0);
  vec2 wob = vec2(fbm(p * 0.12 + uTime * 0.05), fbm(p * 0.12 - uTime * 0.04 + 7.3)) - 0.5;

  // body color by depth
  vec3 col = mix(uShallow, uMid, smoothstep(0.0, 0.45, dn));
  col = mix(col, uDeep, smoothstep(0.35, 1.0, dn));
  col = mix(col, uDeep * 0.84, smoothstep(8.0, 22.0, vdepth)); // the deep reads darker
  col *= 0.96 + 0.08 * fbm(p * 0.04 + uTime * 0.01);

  // caustic web, strongest in the shallows
  vec2 cp = p * 0.34 + wob * 1.4;
  float c1 = 1.0 - smoothstep(0.0, 0.085, voronoi(cp, uTime * 0.9).y);
  float c2 = 1.0 - smoothstep(0.0, 0.07, voronoi(cp * 0.63 + 3.1, uTime * 0.6 + 2.0).y);
  float caust = max(c1 * 0.8, c2 * 0.6) * (1.0 - smoothstep(0.02, 0.8, dn));
  col += caust * vec3(0.55, 0.8, 0.72) * 0.18; // the seabed carries the strong caustics now

  // soft broad ripples on the surface
  float rip = vnoise(p * 0.45 + wob * 3.0 + vec2(uTime * 0.12, -uTime * 0.08));
  col += smoothstep(0.62, 0.9, rip) * 0.035;

  col *= uTint;

  // sun (or moon) glitter: sparkles concentrated where the light reflects toward the camera
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 N = normalize(vec3(wob.x * 0.35, 1.0, wob.y * 0.35));
  float spec = pow(max(dot(reflect(-uSunDir, N), V), 0.0), 60.0);
  float g1 = vnoise(p * 4.5 + wob * 6.0 + vec2(uTime * 1.1, uTime * 0.5));
  float g2 = vnoise(p * 6.1 - wob * 5.0 - vec2(uTime * 0.6, uTime * 0.9) + 5.0);
  float gg = g1 * g2 * 1.75;
  float glint = smoothstep(0.955, 1.0, gg) * spec * 2.0;
  col += min(glint, 1.0) * 0.85 * uSpec * mix(uTint, vec3(1.0), 0.5);
  col += spec * 0.08 * uSpec * uTint;

  // lacy shore foam that surges back and forth
  float n = fbm(p * 0.45 + vec2(uTime * 0.03, 0.0));
  float surge = 0.5 + 0.5 * sin(uTime * 0.55 + n * 3.0);
  float edge = 0.14 + 0.28 * surge;
  float dd = depth + (n - 0.5) * 0.22;
  float band = 1.0 - smoothstep(edge - 0.015, edge, dd);
  float cell = voronoi(p * 1.5 + wob, uTime * 0.35).x;
  float holeT = mix(0.0, 0.5, smoothstep(0.0, edge, dd));
  float lace = band * smoothstep(holeT, holeT + 0.05, cell);
  float solid = 1.0 - smoothstep(0.04, 0.09, dd);
  float rim = (1.0 - smoothstep(0.0, 0.035, abs(dd - edge))) * step(0.12, cell);
  // a fading second wave left behind as the surge retreats
  float trail = (1.0 - smoothstep(0.0, 0.03, abs(dd - edge - 0.18))) * step(0.3, cell) * (1.0 - surge) * 0.8;
  float foam = clamp(max(max(solid, lace), max(rim, trail)), 0.0, 1.0);
  foam *= step(0.005, depth + 0.02);

  // clear enough to see the seabed and its reef, closing up to deep blue as the floor drops
  // away: every shallow fades into the deep the same way, wherever it is
  float alpha = mix(0.34, 0.6, smoothstep(0.0, 1.0, dn));
  alpha = mix(alpha, 0.97, smoothstep(6.0, 16.0, vdepth));
  alpha = max(alpha, spec * 0.25);
  col = mix(col, uTint, foam * 0.95);
  alpha = max(alpha, foam * 0.97);

  // night: light pooling in the water over anything that glows, shimmering through the ripples,
  // and specks of plankton that wink on in the dark, thickest where something is glowing
  if (uNight > 0.01) {
    vec3 glow = vec3(0.0);
    for (int i = 0; i < GLOWS; i++) {
      vec4 g = uGlow[i];
      if (g.w <= 0.0) continue;
      vec2 d = p - g.xy;
      float q = dot(d, d) / (g.z * g.z);
      if (q >= 1.0) continue;
      float f = 1.0 - q;
      glow += uGlowC[i] * g.w * f * f;
    }
    glow *= 0.6 + 0.8 * vnoise(p * 1.7 + wob * 4.0 + vec2(uTime * 0.5, -uTime * 0.35));
    float lit = min(1.0, dot(glow, vec3(0.33)));
    float speck = smoothstep(0.86, 1.0, vnoise(p * 6.0 + wob * 3.0 + vec2(uTime * 0.4, -uTime * 0.3)));
    speck *= 0.15 + 0.85 * smoothstep(0.45, 0.8, vnoise(p * 0.6 - uTime * 0.12)) + 2.5 * lit;
    vec3 hue = glow / max(0.001, max(glow.r, max(glow.g, glow.b)));
    vec3 plankton = mix(vec3(0.3, 0.95, 1.0), hue, min(1.0, lit * 3.0)) * speck * 0.9;
    col += (glow + plankton) * uNight;
    alpha = max(alpha, min(0.95, (lit * 0.9 + speck * 0.3) * uNight));
  }

  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const ISLES = 8;
const NBANKS = 6;
const GLOWS = 20;

export class Water {
  mesh: THREE.Mesh;
  private uniforms: Record<string, THREE.IUniform>;
  private isl = Array.from({ length: ISLES }, () => new THREE.Vector4(0, 0, 0, 1));
  private islP = Array.from({ length: ISLES }, () => new THREE.Vector4());
  private bank = Array.from({ length: NBANKS }, () => new THREE.Vector4(0, 0, 0, 0));
  private bankP = Array.from({ length: NBANKS }, () => new THREE.Vector2());
  private glow = Array.from({ length: GLOWS }, () => new THREE.Vector4());
  private glowC = Array.from({ length: GLOWS }, () => new THREE.Color());

  constructor(depthTex: THREE.Texture, sunDir: THREE.Vector3) {
    this.uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uDepth: { value: null },
        uWorld: { value: WORLD },
        uShallow: { value: new THREE.Color('#9be8d6') },
        uMid: { value: new THREE.Color('#62cbc6') },
        uDeep: { value: new THREE.Color('#44adb5') },
        uSunDir: { value: new THREE.Vector3() },
        uTint: { value: new THREE.Color('#ffffff') },
        uSpec: { value: 1 },
      },
    ]);
    this.uniforms.uDepth.value = depthTex;
    this.uniforms.uSunDir.value = sunDir.clone();
    this.uniforms.uIsl = { value: this.isl };
    this.uniforms.uIslP = { value: this.islP };
    this.uniforms.uBank = { value: this.bank };
    this.uniforms.uBankP = { value: this.bankP };
    this.uniforms.uGlow = { value: this.glow };
    this.uniforms.uGlowC = { value: this.glowC };
    this.uniforms.uNight = { value: 0 };
    const mat = new THREE.ShaderMaterial({
      defines: { ISLES, BANKS: NBANKS, GLOWS, SLOPE: SLOPE.toFixed(1) },
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    const geo = new THREE.PlaneGeometry(900, 900, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.renderOrder = -1; // first among transparents; ripples/particles draw on top
  }

  /** The colour open deep water shows under the current light: the deep floor fades to exactly
   *  this (Underwater.ts), so where the water closes up you can't see where the floor is. */
  deepColor(out = new THREE.Color()) {
    return out.copy(this.uniforms.uDeep.value as THREE.Color).multiplyScalar(0.84).multiply(this.uniforms.uTint.value as THREE.Color);
  }

  /** The light on the water (DayNight.ts): its tint, where it comes from, and how bright the glitter is. */
  setLight(tint: THREE.Color, dir: THREE.Vector3, spec: number) {
    (this.uniforms.uTint.value as THREE.Color).copy(tint);
    (this.uniforms.uSunDir.value as THREE.Vector3).copy(dir);
    this.uniforms.uSpec.value = spec;
  }

  /** The plane follows the camera (the shader works in world space, so it stays seamless) and
   *  picks up the nearest islands for their lagoons and surf. */
  update(t: number, center?: THREE.Vector3, islands: readonly IslandDef[] = [], banks: readonly BankDef[] = []) {
    for (let i = 0; i < NBANKS; i++) {
      const b = banks[i];
      if (b) {
        this.bank[i].set(b.x, b.z, b.r, -b.top);
        this.bankP[i].set(b.ph[0], b.ph[1]);
      } else this.bank[i].set(0, 0, 0, 0);
    }
    this.uniforms.uTime.value = t;
    SEA_TIME.value = t;
    if (center) this.mesh.position.set(Math.round(center.x), 0, Math.round(center.z));
    // the glows nearest the camera's focus light the water this frame
    this.uniforms.uNight.value = NIGHT.value;
    const glows = takeGlows(center?.x ?? 0, center?.z ?? 0, GLOWS);
    for (let i = 0; i < GLOWS; i++) {
      const g = glows[i];
      if (g) {
        this.glow[i].set(g.x, g.z, g.r, g.i);
        this.glowC[i].copy(g.c);
      } else this.glow[i].w = 0;
    }
    for (let i = 0; i < ISLES; i++) {
      const isl = islands[i];
      if (isl) {
        this.isl[i].set(isl.x, isl.z, isl.r, isl.skirt);
        this.islP[i].set(isl.ph[0], isl.ph[1], isl.ph[2], isl.ph[3]);
      } else this.isl[i].set(0, 0, 0, 1);
    }
  }
}
