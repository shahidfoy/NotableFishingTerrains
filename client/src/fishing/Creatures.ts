// Sea creatures that need their own shape (crustaceans, jellies, cephalopods, rays, whales, sharks,
// the odd-shaped fish and the legends):
// Blender-built models in creatures.glb (tools/blender/creature_pack.py), normalised like the fish
// silhouette (head toward +z, length 1). Each moves its own way instead of the fish tail beat:
// squid and octopus trail their arms, whales beat their flukes up and down, rays and the turtle
// flap, a jelly pulses its bell, crabs and lobsters scuttle, an oarfish ripples its whole length.
// Species missing from the pack (or a pack that hasn't loaded) fall back to the fish silhouette.

import * as THREE from 'three';
import { baked, loadPack, ready } from '../world/Models';

export const CREATURES_URL = './models/creatures.glb';

type Motion = 'swim' | 'fluke' | 'flap' | 'pulse' | 'scuttle' | 'eel';
const MOTION: Record<string, Motion> = {
  shrimp: 'fluke', crab: 'scuttle', kingcrab: 'scuttle', lobster: 'scuttle', jelly: 'pulse',
  squid: 'swim', cuttle: 'swim', octopus: 'swim', kraken: 'swim', seakraken: 'swim',
  ray: 'flap', manta: 'flap', sirenray: 'flap', islandturtle: 'flap', narwhal: 'fluke', whitewhale: 'fluke',
  // fish too odd for the stock silhouette; the sunfish basks on its side and sculls its fins
  hammerhead: 'swim', whiteshark: 'swim', megalodon: 'swim', puffer: 'swim', lionfish: 'swim', angler: 'swim',
  sunfish: 'flap', oarfish: 'eel',
};
const STYLE: Record<Motion, number> = { swim: 0, fluke: 1, flap: 2, pulse: 3, scuttle: 4, eel: 5 };

export function preloadCreatures() {
  return loadPack(CREATURES_URL);
}

/** The model for a species (or a named part such as kraken_arm), once the pack has loaded. */
export function creatureGeometry(id: string): THREE.BufferGeometry | null {
  return baked(ready(CREATURES_URL), id);
}

/** True for species that have their own model rather than the fish silhouette. */
export function hasCreatureModel(id: string) {
  return id in MOTION && !!creatureGeometry(id);
}

export function motionStyle(id: string) {
  return STYLE[MOTION[id] ?? 'swim'];
}

/**
 * Adds creature motion to a material. `uSwim` is (phase, amplitude, turn) exactly as for the fish
 * (pass the same uniform to drive both); set `uStyle` from `motionStyle(id)`. Instanced meshes read a
 * per-instance `aSwim` attribute instead, like the fish school.
 */
export function creatureMotion<M extends THREE.Material>(mat: M, uSwim = { value: new THREE.Vector3(0, 0.08, 0) }) {
  const uStyle = { value: 0 };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSwim = uSwim;
    sh.uniforms.uStyle = uStyle;
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        #ifdef USE_INSTANCING
          attribute vec3 aSwim;
          #define CSW aSwim
        #else
          uniform vec3 uSwim;
          #define CSW uSwim
        #endif
        uniform float uStyle;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float ph = CSW.x, amp = CSW.y;
        if (uStyle < 0.5) {
          // arms and tail trail in a sideways wave
          float bend = smoothstep(0.3, -0.62, position.z);
          transformed.x += amp * (bend * bend - 0.06) * sin(ph + position.z * 5.5) + CSW.z * bend * bend;
        } else if (uStyle < 1.5) {
          // flukes beat up and down
          float bend = smoothstep(0.2, -0.55, position.z);
          transformed.y += amp * 1.3 * bend * bend * sin(ph * 0.7 + position.z * 4.0);
        } else if (uStyle < 2.5) {
          // wings (and flippers) flap, the wave running from the leading edge back
          float w = abs(position.x);
          transformed.y += amp * 3.0 * w * w * sin(ph * 0.5 - position.z * 3.0 - w * 2.0);
        } else if (uStyle < 3.5) {
          // the bell squeezes and relaxes, tentacles stream below it
          float bell = smoothstep(-0.02, 0.06, position.y);
          float p = sin(ph * 0.45);
          transformed.xz *= 1.0 - amp * 1.2 * p * bell;
          transformed.y += amp * 0.4 * p * bell;
          float hang = clamp(-position.y, 0.0, 1.0);
          transformed.x += amp * hang * 1.4 * sin(ph * 0.45 - position.y * 8.0);
        } else if (uStyle < 4.5) {
          // legs step in a ripple down each side
          float leg = smoothstep(0.1, 0.25, abs(position.x));
          transformed.y += amp * 0.5 * leg * sin(ph * 1.3 + position.z * 28.0 + sign(position.x) * 1.57);
        } else {
          // a long ribbon body undulating from head to tail
          float grow = 0.25 + 0.75 * smoothstep(0.5, -0.5, position.z);
          transformed.x += amp * 0.55 * grow * sin(ph * 0.8 + position.z * 14.0);
        }`,
      );
  };
  return { uSwim, uStyle };
}
