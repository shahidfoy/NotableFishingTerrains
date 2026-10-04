// Hand-made glTF models built in Blender (tools/blender/*.py) that stand in for procedural ones.
// They carry baked vertex colors, so they render with the same SOLID_MAT / GLOW_MAT as everything
// the Kit builds. Loading is lazy and optional: until a pack arrives (or if it fails), callers keep
// their procedural fallback.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLOW_MAT, SOLID_MAT } from './Kit';

export type Pack = Map<string, THREE.Object3D>;
const packs = new Map<string, Promise<Pack | null>>();
const loaded = new Map<string, Pack>();

/** Load a model pack once; resolves to its top-level nodes by name, or null if it can't load. */
export function loadPack(url: string): Promise<Pack | null> {
  let p = packs.get(url);
  if (!p) {
    p = (async () => {
      try {
        const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
        const gltf = await new GLTFLoader().loadAsync(url);
        gltf.scene.updateMatrixWorld(true);
        const out: Pack = new Map();
        for (const node of gltf.scene.children) {
          node.traverse((o) => {
            const m = o as THREE.Mesh;
            if (!m.isMesh) return;
            const glow = (m.material as THREE.Material).name === 'glow';
            m.material = glow ? GLOW_MAT : SOLID_MAT;
            m.castShadow = !glow;
            m.receiveShadow = !glow;
          });
          out.set(node.name, node);
        }
        loaded.set(url, out);
        return out;
      } catch (e) {
        console.warn(`Model pack ${url} failed to load, keeping procedural models`, e);
        return null;
      }
    })();
    packs.set(url, p);
  }
  return p;
}

/** The pack if it has finished loading, for code that builds synchronously. */
export function ready(url: string): Pack | null {
  return loaded.get(url) ?? null;
}

/** A fresh instance of a model. Geometry is shared with the pack, so never dispose it. */
export function instance(pack: Pack | null, name: string): THREE.Object3D | null {
  const src = pack?.get(name);
  if (!src) return null;
  const o = src.clone();
  o.traverse((c) => (c.userData.shared = true));
  return o;
}

/** Names in the pack starting with `prefix` (palm_0, palm_1, ...). */
export function variants(pack: Pack | null, prefix: string): string[] {
  if (!pack) return [];
  let byPrefix = variantCache.get(pack);
  if (!byPrefix) variantCache.set(pack, (byPrefix = new Map()));
  let names = byPrefix.get(prefix);
  if (!names) byPrefix.set(prefix, (names = [...pack.keys()].filter((n) => n.startsWith(prefix)).sort()));
  return names;
}
const variantCache = new WeakMap<Pack, Map<string, string[]>>();

const bakedCache = new WeakMap<THREE.Object3D, THREE.BufferGeometry>();

/**
 * One plain geometry for a model: float position / normal / color, non-indexed, with the node's
 * transform (including the dequantisation offset and scale) baked in. This is what the Kit merges
 * into its meshes and what a single swim-animated mesh needs. Unlit "glow" parts are left out.
 * Shared and cached: never dispose it.
 */
export function baked(pack: Pack | null, name: string): THREE.BufferGeometry | null {
  const node = pack?.get(name);
  if (!node) return null;
  const hit = bakedCache.get(node);
  if (hit) return hit;
  const rootInv = new THREE.Matrix4().copy(node.parent!.matrixWorld).invert();
  const parts: THREE.BufferGeometry[] = [];
  node.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.material === GLOW_MAT) return;
    const src = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
    const g = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3]] as const) {
      const a = src.getAttribute(name);
      if (!a) continue;
      const out = new Float32Array(a.count * size);
      for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) out[i * size + c] = a.getComponent(i, c);
      g.setAttribute(name, new THREE.BufferAttribute(out, size));
    }
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(rootInv, m.matrixWorld));
    parts.push(g);
  });
  const geo = parts.length === 1 ? parts[0] : mergeGeometries(parts);
  if (!geo) return null;
  bakedCache.set(node, geo);
  return geo;
}
