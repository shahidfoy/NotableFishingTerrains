// What makes things under the surface look underwater: dancing caustics of sunlight, and colour
// that fades into the sea's blue-green the deeper it sits. The water on top is fairly clear, so
// this is what sells the depth. Patched into the seabed, reef rocks, corals, plants and island
// shelves; plants also sway in the swell (per-vertex `aSway`: metres at that vertex, phase).

import * as THREE from 'three';

/** Shared clock for every underwater material; the Water ticks it. */
export const SEA_TIME = { value: 0 };
/** The colour things fade toward with depth (the deep water's own colour, a little darker). */
export const SEA_DEEP_DAY = '#399198'; // the open water's deep colour by day (Water.deepColor)
const SEA_DEEP = { value: new THREE.Color(SEA_DEEP_DAY) };
/** Darken the deep toward night (DayNight.ts). */
export function setSeaDeep(c: THREE.Color) {
  SEA_DEEP.value.copy(c);
}

/** Hash, value noise and an animated Voronoi edge field, shared with the water surface shader. */
export const SEA_NOISE_GLSL = /* glsl */ `
vec2 seaH2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}
float seaNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = seaH2(i).x, b = seaH2(i + vec2(1.0, 0.0)).x, c = seaH2(i + vec2(0.0, 1.0)).x, d = seaH2(i + vec2(1.0, 1.0)).x;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
// distance to the nearest edge between animated cells (F2 - F1)
float seaCells(vec2 x, float t) {
  vec2 n = floor(x), f = fract(x);
  float f1 = 8.0, f2 = 8.0;
  for (int j = -1; j <= 1; j++)
  for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 o = 0.5 + 0.45 * sin(t + 6.2831 * seaH2(n + g));
    float d = length(g + o - f);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
  }
  return f2 - f1;
}
`;

/**
 * Turn a MeshStandardMaterial into an underwater one. `sway` reads the `aSway` attribute and bends
 * the vertices with the swell; `ripples` draws faint sand ripples (for the open seabed).
 */
export function underwater<M extends THREE.MeshStandardMaterial>(mat: M, opts: { sway?: boolean; ripples?: boolean } = {}) {
  mat.defines = { ...mat.defines, ...(opts.sway ? { SEA_SWAY: '' } : {}), ...(opts.ripples ? { SEA_RIPPLES: '' } : {}) };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSeaTime = SEA_TIME;
    sh.uniforms.uSeaDeep = SEA_DEEP;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uSeaTime;
varying vec3 vSeaW;
varying float vSeaUp;
#ifdef SEA_SWAY
attribute vec2 aSway;
#endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef SEA_SWAY
{
  vec3 wp = (modelMatrix * vec4(transformed, 1.0)).xyz;
  // a slow swell that rolls across the bed, plus a quicker flutter at the tips
  float ph = aSway.y + dot(wp.xz, vec2(0.11, 0.07));
  transformed.x += aSway.x * (sin(uSeaTime * 0.9 + ph) + 0.25 * sin(uSeaTime * 2.3 + ph * 2.0));
  transformed.z += aSway.x * 0.7 * cos(uSeaTime * 0.75 + ph * 1.3);
}
#endif`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vSeaW = (modelMatrix * vec4(transformed, 1.0)).xyz;
vSeaUp = normalize(mat3(modelMatrix) * objectNormal).y;`)
      // Fog only the stretch of the view above the water. The rest of the way down, the water
      // column does the hiding. Otherwise a deep floor sits so far from the camera that it fades
      // to the pale horizon and looks lighter than the water over it.
      .replace('#include <fog_vertex>', `#include <fog_vertex>
#ifdef USE_FOG
if (vSeaW.y < 0.0 && cameraPosition.y > 0.0) vFogDepth *= clamp(cameraPosition.y / (cameraPosition.y - vSeaW.y), 0.0, 1.0);
#endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uSeaTime;
uniform vec3 uSeaDeep;
varying vec3 vSeaW;
varying float vSeaUp;
${SEA_NOISE_GLSL}`)
      .replace('#include <opaque_fragment>', `{
  float seaD = -vSeaW.y;
  if (seaD > 0.0) {
    vec2 p = vSeaW.xz;
    vec2 wob = vec2(seaNoise(p * 0.15 + uSeaTime * 0.06), seaNoise(p * 0.15 - uSeaTime * 0.05 + 7.3)) - 0.5;
#ifdef SEA_RIPPLES
    // sand ripples: long wavy crests, broken up by noise
    float rp = sin(dot(p, vec2(1.9, 0.8)) + seaNoise(p * 0.35) * 5.0);
    outgoingLight *= 1.0 + 0.07 * smoothstep(0.55, 1.0, rp) - 0.04 * smoothstep(0.2, -0.8, rp);
#endif
    // caustics: sunlight focused by the waves, brightest in the shallows and on what faces up
    vec2 cp = p * 0.42 + wob * 1.6;
    float c1 = 1.0 - smoothstep(0.0, 0.1, seaCells(cp, uSeaTime * 0.9));
    float c2 = 1.0 - smoothstep(0.0, 0.08, seaCells(cp * 0.67 + 3.1, uSeaTime * 0.65 + 2.0));
    float up = clamp(vSeaUp * 0.5 + 0.5, 0.0, 1.0);
    // (eased in over the first half metre so the beach shallows aren't one bright web)
    float caust = max(c1 * 0.85, c2 * 0.65) * smoothstep(0.0, 0.6, seaD) * (1.0 - smoothstep(0.3, 8.0, seaD)) * mix(0.35, 1.0, up);
    outgoingLight += diffuseColor.rgb * caust * vec3(0.75, 1.0, 0.92) * 0.55;
    // colour lost to the water column: reds go first, then everything fades to the deep's blue-green
    outgoingLight *= mix(vec3(1.0), vec3(0.8, 0.95, 0.97), smoothstep(0.0, 6.0, seaD));
    // and the deeper it lies, the more it sinks into the same deep teal the water shows, so a
    // deep floor and the open water around it read as one sea
    // (all the way by 20 m, where the water itself has closed up)
    float absorb = max(smoothstep(0.0, 12.0, seaD) * 0.3, smoothstep(2.0, 20.0, seaD));
    outgoingLight = mix(outgoingLight, uSeaDeep, absorb);
  }
}
#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => `underwater:${opts.sway ? 1 : 0}${opts.ripples ? 1 : 0}`;
  return mat;
}
