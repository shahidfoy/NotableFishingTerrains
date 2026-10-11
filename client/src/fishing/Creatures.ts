// Sea creatures that need their own shape (crustaceans, jellies, cephalopods, rays, whales, sharks,
// the odd-shaped fish and the legends): Blender-built models in creatures.glb
// (tools/blender/creature_pack.py), normalised like the fish (head toward +z, length 1).
// Everything in the water moves through one vertex shader with a style per animal: fish beat their
// tails, whales their flukes; squid and octopus jet (the mantle squeezes, arms snap together and
// trail); stingrays and flounder roll a wave along their margins while mantas flap; turtles row with
// their front flippers; a jelly squeezes fast and relaxes slow; crabs step; an oarfish ripples its
// whole length. The same motion drives the painted hooked catch and the silhouettes underwater.

import * as THREE from 'three';
import { baked, loadPack, ready } from '../world/Models';

export const CREATURES_URL = './models/creatures.glb';

export const STYLE = { swim: 0, fluke: 1, flap: 2, pulse: 3, scuttle: 4, eel: 5, jet: 6, undulate: 7, paddle: 8 } as const;
type Motion = keyof typeof STYLE;
const MOTION: Record<string, Motion> = {
  shrimp: 'fluke', crab: 'scuttle', kingcrab: 'scuttle', lobster: 'scuttle', jelly: 'pulse',
  squid: 'jet', cuttle: 'jet', octopus: 'jet', kraken: 'jet', seakraken: 'jet', kraken_body: 'jet',
  ray: 'undulate', manta: 'flap', sirenray: 'flap', islandturtle: 'paddle', narwhal: 'fluke', whitewhale: 'fluke',
  // fish too odd for the stock silhouette; the sunfish basks on its side and sculls its fins
  hammerhead: 'swim', whiteshark: 'swim', megalodon: 'swim', puffer: 'swim', lionfish: 'swim', angler: 'swim',
  sunfish: 'flap', oarfish: 'eel',
};

/** The colour of a shadow under the water, and the water it fades into as it goes deeper. */
export const SILHOUETTE = '#12404c';
const WATER = '#2b8f99';

export function preloadCreatures() {
  return loadPack(CREATURES_URL);
}

/** The model for a species (or a named part such as kraken_arm), once the pack has loaded. */
export function creatureGeometry(id: string): THREE.BufferGeometry | null {
  return baked(ready(CREATURES_URL), id);
}

/** True for species that have their own model rather than a fish outline. */
export function hasCreatureModel(id: string) {
  return id in MOTION && !!creatureGeometry(id);
}

export function motionStyle(id: string) {
  return STYLE[MOTION[id] ?? 'swim'];
}

/**
 * How hard a creature is pushing at this point in its body cycle, as a speed multiplier: a jelly
 * moves while its bell squeezes, a squid darts on each jet. Matches the timing in the shader.
 */
export function thrust(style: number, phase: number) {
  if (style === STYLE.pulse) return 0.2 + 1.7 * Math.max(0, Math.sin(phase * 0.45)) ** 1.5;
  if (style === STYLE.jet) return 0.25 + 2.4 * Math.max(0, Math.sin(phase * 0.5)) ** 3;
  return 1;
}

const DECLARE = `
#ifdef USE_INSTANCING
  attribute vec3 aSwim;
  #define CSW aSwim
#else
  uniform vec3 uSwim;
  #define CSW uSwim
#endif
uniform float uStyle;`;

const MOVE = `
float ph = CSW.x, amp = CSW.y;
if (uStyle < 0.5) {
  // tail beat: a wave travels back along the body, growing toward the tail; the head counter-swings
  float bend = smoothstep(0.3, -0.62, position.z);
  transformed.x += amp * (bend * bend - 0.06) * sin(ph + position.z * 5.5) + CSW.z * bend * bend;
} else if (uStyle < 1.5) {
  // flukes beat up and down, the head rocking a little the other way
  float bend = smoothstep(0.2, -0.55, position.z);
  transformed.y += amp * 1.3 * bend * bend * sin(ph * 0.7 + position.z * 4.0) - amp * 0.12 * sin(ph * 0.7 + 1.2);
  transformed.x += CSW.z * bend * bend;
} else if (uStyle < 2.5) {
  // wings beat with the tips lagging behind, the body riding opposite each stroke
  float w = abs(position.x);
  transformed.y += amp * 3.0 * w * w * sin(ph * 0.5 - w * 2.5 - position.z * 1.5) - amp * 0.25 * sin(ph * 0.5);
} else if (uStyle < 3.5) {
  // the bell squeezes quickly and relaxes slowly; tentacles stream and sway below
  float bell = smoothstep(-0.02, 0.06, position.y);
  float s = sin(ph * 0.45);
  float c = s > 0.0 ? pow(s, 0.6) : s * 0.35;
  transformed.xz *= 1.0 - amp * 1.4 * c * bell;
  transformed.y += amp * 0.5 * c * bell;
  float hang = clamp(-position.y, 0.0, 1.0);
  transformed.x += amp * hang * 1.4 * sin(ph * 0.45 - position.y * 8.0);
  transformed.z += amp * hang * 0.8 * cos(ph * 0.45 - position.y * 6.0);
} else if (uStyle < 4.5) {
  // legs step in a ripple down each side
  float leg = smoothstep(0.1, 0.25, abs(position.x));
  transformed.y += amp * 0.5 * leg * sin(ph * 1.3 + position.z * 28.0 + sign(position.x) * 1.57);
} else if (uStyle < 5.5) {
  // a long ribbon body undulating from head to tail
  float grow = 0.25 + 0.75 * smoothstep(0.5, -0.5, position.z);
  transformed.x += amp * 0.55 * grow * sin(ph * 0.8 + position.z * 14.0) + CSW.z * grow;
} else if (uStyle < 6.5) {
  // jet: the mantle squeezes, the arms snap together and trail, the fins flutter
  float c = max(0.0, sin(ph * 0.5));
  float arms = smoothstep(-0.02, -0.3, position.z);
  float mantle = smoothstep(0.0, 0.3, position.z);
  transformed.xy *= 1.0 - arms * amp * 3.0 * c - mantle * amp * 0.9 * c;
  transformed.x += arms * (amp * 0.6 * sin(ph + position.z * 9.0) + CSW.z);
  float fin = smoothstep(0.08, 0.2, abs(position.x)) * mantle;
  transformed.y += fin * amp * 0.8 * sin(ph * 2.2 + position.z * 18.0);
} else if (uStyle < 7.5) {
  // a wave rolls back along the margins of the disc; the tail trails
  float w = smoothstep(0.03, 0.3, abs(position.x));
  transformed.y += amp * 1.5 * w * sin(ph * 0.8 + position.z * 10.0);
  float tail = smoothstep(-0.25, -0.5, position.z);
  transformed.x += tail * (amp * 0.6 * sin(ph * 0.8 + position.z * 6.0) + CSW.z);
} else {
  // rowing: big sweeping strokes from the front flippers, small kicks from the rear
  float ax = abs(position.x);
  float fw = smoothstep(0.12, 0.3, ax);
  float front = smoothstep(-0.05, 0.05, position.z);
  float s = ph * 0.5;
  transformed.y += fw * ax * amp * (front * 2.4 * sin(s) + (1.0 - front) * 0.9 * sin(s + 1.6));
  transformed.z += fw * ax * amp * front * 1.4 * cos(s);
}`;

/**
 * Adds creature motion to a material. `uSwim` is (phase, amplitude, turn) exactly as for the fish
 * (pass the same uniform to drive both); set `uStyle` from `motionStyle(id)`. Instanced meshes read a
 * per-instance `aSwim` attribute instead.
 */
export function creatureMotion<M extends THREE.Material>(mat: M, uSwim = { value: new THREE.Vector3(0, 0.08, 0) }) {
  const uStyle = { value: 0 };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSwim = uSwim;
    sh.uniforms.uStyle = uStyle;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>${DECLARE}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${MOVE}`);
  };
  return { uSwim, uStyle };
}

/**
 * A shadow seen through the water: the animal's motion, soft edges where its body turns away from
 * the eye, a shimmer from the waves overhead, and the deeper it swims the fainter and more
 * water-coloured it gets. For instanced meshes (per-instance `aSwim`) or single ones (`uSwim`).
 * With `glow` it is lit from within instead: it pulses with its body rhythm and stays bright deep down.
 */
export function silhouetteMaterial(style: number, uTime: { value: number }, color = SILHOUETTE, opacity = 0.5, glow = false) {
  // a glowing creature adds its light instead of darkening the water, and fog doesn't grey it out
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending, fog: !glow });
  const uStyle = { value: style };
  const uSwim = { value: new THREE.Vector3(0, 0.08, 0) };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSwim = uSwim;
    sh.uniforms.uStyle = uStyle;
    sh.uniforms.uTime = uTime;
    sh.uniforms.uWater = { value: new THREE.Color(WATER) };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>${DECLARE}
uniform float uTime;
varying float vSilDepth;
varying float vSilFacing;
varying float vSilPulse;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${MOVE}
transformed.x += 0.012 * sin(uTime * 1.9 + position.z * 4.0 + position.x * 3.0);
transformed.z += 0.01 * cos(uTime * 1.5 + position.x * 4.0);`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
#ifdef USE_INSTANCING
  mat4 silM = modelMatrix * instanceMatrix;
#else
  mat4 silM = modelMatrix;
#endif
vec4 silW = silM * vec4(transformed, 1.0);
vSilDepth = silW.y;
vSilPulse = 0.75 + 0.25 * sin(CSW.x * 0.45 + uTime * 0.7);
vSilFacing = abs(dot(normalize(mat3(silM) * normal), normalize(cameraPosition - silW.xyz)));`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uWater;
varying float vSilDepth;
varying float vSilFacing;
varying float vSilPulse;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float silDeep = clamp((-vSilDepth - 0.4) / 3.0, 0.0, 1.0);
#ifdef SIL_GLOW
// lit from within: brightest through the thick of the body, pulsing, a soft rim where it turns away
diffuseColor.rgb *= vSilPulse * (0.55 + 0.75 * smoothstep(0.1, 0.9, vSilFacing));
diffuseColor.a *= mix(1.0, 0.7, silDeep);
#else
diffuseColor.a *= smoothstep(0.02, 0.45, vSilFacing) * mix(1.0, 0.4, silDeep);
diffuseColor.rgb = mix(diffuseColor.rgb, uWater, silDeep * 0.55);
#endif`);
  };
  if (glow) mat.defines = { SIL_GLOW: '' };
  return { mat, uStyle, uSwim };
}
