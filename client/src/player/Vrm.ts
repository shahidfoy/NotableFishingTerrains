// Optional hand-made avatars that replace the procedural character:
//   public/models/player.vrm — anime avatar (e.g. VRoid Studio): MToon shading + hair physics
//   public/models/player.glb — any rigged glTF (e.g. Mixamo) with clips named idle / walk / fish
// Loaders are code-split, so they cost nothing when no file exists.

import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';

export const VRM_URL = './models/player.vrm';
export const GLB_URL = './models/player.glb';

export type CustomAvatar = { kind: 'vrm'; vrm: VRM } | { kind: 'glb'; scene: THREE.Object3D; clips: THREE.AnimationClip[] };

/** Fetch a binary glTF, or null if missing (dev servers answer unknown paths with index.html). */
async function fetchGlb(url: string) {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return buf.byteLength > 1024 && new TextDecoder().decode(new Uint8Array(buf, 0, 4)) === 'glTF' ? buf : null;
  } catch {
    return null;
  }
}

function prepMeshes(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
    }
  });
}

export async function loadCustomAvatar(): Promise<CustomAvatar | null> {
  try {
    const vrmBuf = await fetchGlb(VRM_URL);
    const glbBuf = vrmBuf ? null : await fetchGlb(GLB_URL);
    if (!vrmBuf && !glbBuf) return null;
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const loader = new GLTFLoader();
    if (vrmBuf) {
      const { VRMLoaderPlugin, VRMUtils } = await import('@pixiv/three-vrm');
      loader.register((parser) => new VRMLoaderPlugin(parser));
      const gltf = await loader.parseAsync(vrmBuf, '');
      const vrm = gltf.userData.vrm as VRM | undefined;
      if (!vrm) return null;
      VRMUtils.removeUnnecessaryVertices(gltf.scene);
      VRMUtils.rotateVRM0(vrm); // VRM 0.x faces -Z; make every model face +Z like our rig
      prepMeshes(vrm.scene);
      return { kind: 'vrm', vrm };
    }
    const gltf = await loader.parseAsync(glbBuf!, '');
    prepMeshes(gltf.scene);
    return { kind: 'glb', scene: gltf.scene, clips: gltf.animations };
  } catch (e) {
    console.warn('Custom avatar failed to load, using the built-in character', e);
    return null;
  }
}
