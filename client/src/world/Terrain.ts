// Open sea: a sandy seabed with a few reef shallows. One analytic height function drives the
// seabed mesh, the water depth texture, and gameplay queries so they always agree.

import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fbm, noise2, smoothstep } from '../util/math';
import { islandGround } from './islandField';
import { underwater } from './Underwater';

export const WORLD = 170; // size of the detailed seabed square (meters)

/** Reef shallows: where caustics show and a few special fish live. */
export const REEFS = [
  { x: -30, z: 16, r: 9, top: -1.3 },
  { x: 29, z: -22, r: 8, top: -1.1 },
  { x: 10, z: 36, r: 7, top: -1.6 },
  { x: -20, z: -34, r: 6, top: -1.8 },
];

export function terrainHeight(x: number, z: number): number {
  let h = -6.2 + fbm(x * 0.03, z * 0.03, 3) * 1.6 + fbm(x * 0.2, z * 0.2, 2) * 0.18;
  for (const r of REEFS) {
    const d = Math.hypot(x - r.x, z - r.z) / (r.r * (1 + fbm(x * 0.12 + r.x, z * 0.12, 2) * 0.35));
    const k = 1 - smoothstep(0.2, 1.15, d);
    if (k > 0) h = Math.max(h, h + (r.top - h) * k + fbm(x * 0.4, z * 0.4, 2) * 0.25 * k);
  }
  return h;
}

// ---------------------------------------------------------------- the deep (looks only)
// Gameplay treats all open water as about 6 m deep. What you *see* goes further: the home shelf
// ends at a wobbly, natural edge and slopes away into the deep, and so do the island shelves and
// the shallow banks out at sea (Seafloor.ts). The water turns opaque as that floor drops away, so
// shallow fades into deep wherever it happens instead of at a hard line.

/** Floor of the open ocean, metres (well past where the water hides it). */
export const ABYSS = -30;
/** How far a shelf takes to drop from its edge to the abyss. */
export const SLOPE = 28;
/** Radius of the home shelf at angle `th`: an irregular coastline of sand, never a square. */
export const homeShelfR = (th: number) => 56 + 4 * Math.sin(2 * th + 1.3) + 3 * Math.sin(3 * th + 4.1) + 1.5 * Math.sin(5 * th + 0.7);
const HOME_DROP = 20; // the home slope is a little steeper so it all fits inside the seabed square

/** The home seabed as drawn: the gameplay seabed on the shelf, sloping to the abyss beyond it. */
export function homeFloor(x: number, z: number) {
  const d = Math.hypot(x, z);
  const R = homeShelfR(Math.atan2(z, x)) + fbm(x * 0.05, z * 0.05, 2) * 4;
  const h = terrainHeight(x, z);
  if (d <= R - 4) return h;
  const k = smoothstep(R - 4, R + HOME_DROP, d);
  return h + (ABYSS - h) * k;
}

// ---------------------------------------------------------------- reef rocks
export interface RockDef { x: number; z: number; r: number; sy: number; lift: number; seed: number }

export const ROCKS: RockDef[] = [];
{
  let seed = 1;
  for (const reef of REEFS) {
    for (let k = 0; k < 6; k++) {
      const a = k * 2.3 + reef.x, d = reef.r * (0.15 + ((k * 37) % 10) / 14);
      const breach = k === 0;
      ROCKS.push({ x: reef.x + Math.cos(a) * d, z: reef.z + Math.sin(a) * d, r: breach ? 1.5 : 0.8 + (k % 3) * 0.4, sy: breach ? 1.7 : 0.8, lift: breach ? 0.3 : -0.2, seed: seed++ });
    }
  }
}

export const rockBase = (r: RockDef) => terrainHeight(r.x, r.z) - r.r * 0.35 + r.lift;

function rockSurface(x: number, z: number) {
  let best = -Infinity;
  for (const r of ROCKS) {
    const d = Math.hypot(x - r.x, z - r.z) / (r.r * 1.02);
    if (d < 1) best = Math.max(best, rockBase(r) + r.r * r.sy * Math.sqrt(1 - d * d));
  }
  return best;
}

/** Seabed (or dry land) height anywhere: the home reefs and rocks, plus the islands out at sea. */
export function groundHeight(x: number, z: number) {
  return Math.max(terrainHeight(x, z), rockSurface(x, z), islandGround(x, z));
}
export const waterDepth = (x: number, z: number) => Math.max(0, -groundHeight(x, z));

export function createRocks(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  for (const r of ROCKS) {
    let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, 3);
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    g = mergeVertices(g);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
      const k = 1 + noise2(vx * 1.3 + r.seed * 3, vz * 1.3 + vy, r.seed) * 0.16 + noise2(vx * 3 + vy, vz * 3, r.seed + 9) * 0.05;
      pos.setXYZ(i, vx * k, Math.max(vy * k, -0.6), vz * k);
    }
    g.computeVertexNormals();
    g.applyMatrix4(new THREE.Matrix4().compose(
      new THREE.Vector3(r.x, rockBase(r), r.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r.seed * 1.7, 0)),
      new THREE.Vector3(r.r * 1.05, r.r * r.sy, r.r * 0.95),
    ));
    parts.push(g);
  }
  const mesh = new THREE.Mesh(mergeGeometries(parts), underwater(new THREE.MeshStandardMaterial({ color: '#b9c2b8', roughness: 0.92 })));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// ---------------------------------------------------------------- seabed mesh
// The seabed keeps its own colours (pale sand, darker under seagrass and kelp); the water and the
// underwater shading (Underwater.ts) supply the blue, so nothing here has to fake depth.
const SAND = new THREE.Color('#ecdcae');
const DEEP = new THREE.Color('#c9c29a');
const WET = new THREE.Color('#bfae86');
const WEED = new THREE.Color('#8fa56a');
const GROVE = new THREE.Color('#8c8a5e');
const ABYSS_SAND = new THREE.Color('#8f8c74');

export function createTerrain(): THREE.Mesh {
  const seg = 200;
  const geo = new THREE.PlaneGeometry(WORLD, WORLD, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = homeFloor(x, z);
    pos.setY(i, h);
    c.copy(SAND).lerp(DEEP, smoothstep(1, 6, -h));
    c.lerp(ABYSS_SAND, smoothstep(7, 20, -h)); // darker silt down the drop-off
    // drifts of darker, coarser sand
    c.lerp(WET, smoothstep(0.1, 0.6, noise2(x * 0.06, z * 0.06, 5)) * 0.7);
    // the floor of the seagrass meadows and kelp groves (same noise as Reef.ts lays them out with)
    c.lerp(WEED, smoothstep(0.1, 0.45, noise2(x * 0.045, z * 0.045, 21)) * 0.55);
    if (-h > 4) c.lerp(GROVE, smoothstep(0.22, 0.5, noise2(x * 0.035, z * 0.035, 33)) * 0.6);
    const w = noise2(x * 0.3, z * 0.3, 11);
    if (h > -3 && w > 0.2) c.lerp(WEED, Math.min(1, (w - 0.2) * 2));
    c.multiplyScalar(0.93 + 0.12 * noise2(x * 0.7, z * 0.7, 3));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, underwater(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97 }), { ripples: true }));
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * The ocean bottom under everything: one wide plane at the abyss that follows the camera like the
 * water does. Shelves, island slopes and banks all run down onto it, so there is a floor under
 * every part of the sea and no edge where the shallows simply stop.
 */
export function createAbyss(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(1600, 1600, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, underwater(new THREE.MeshStandardMaterial({ color: ABYSS_SAND, roughness: 1 })));
  mesh.position.y = ABYSS - 0.3;
  mesh.receiveShadow = false;
  return mesh;
}

/** Depth (meters/6) in R, sampled by the water shader for foam; the drawn floor's depth (meters/32)
 *  in G, for its colour and how clear it is. */
export function createDepthTexture(n = 320): THREE.DataTexture {
  const data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n - 0.5) * WORLD;
      const z = ((j + 0.5) / n - 0.5) * WORLD;
      const k = (j * n + i) * 4;
      data[k] = Math.round(Math.min(1, waterDepth(x, z) / 6) * 255);
      data[k + 1] = Math.round(Math.min(1, Math.max(0, -homeFloor(x, z)) / 32) * 255);
      data[k + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
