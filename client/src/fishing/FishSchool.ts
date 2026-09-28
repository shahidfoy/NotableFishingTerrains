// Ambient fish: dark silhouettes drifting under the translucent water, one instanced draw call.
// The fishing controller can "recruit" the nearest fish to swim up and nibble the bait.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { damp } from '../util/math';
import { groundHeight } from '../world/Terrain';

export function fishGeometry() {
  const body = new THREE.SphereGeometry(0.5, 12, 8);
  body.scale(0.26, 0.15, 1);
  const tail = new THREE.ConeGeometry(0.2, 0.34, 4);
  tail.rotateX(-Math.PI / 2);
  tail.scale(1, 0.25, 1);
  tail.translate(0, 0, -0.6);
  const finL = new THREE.ConeGeometry(0.1, 0.25, 3);
  finL.rotateZ(Math.PI / 2);
  finL.scale(1, 0.2, 1);
  finL.translate(0.18, 0, 0.05);
  const finR = finL.clone();
  finR.scale(-1, 1, 1);
  const g = mergeGeometries([body, tail, finL, finR].map((x) => (x.deleteAttribute('uv'), x.index ? x.toNonIndexed() : x)));
  return g;
}

type Mode = 'wander' | 'attract' | 'flee' | 'hidden';
interface Fish { pos: THREE.Vector3; vel: THREE.Vector3; target: THREE.Vector3; speed: number; scale: number; phase: number; mode: Mode; timer: number; depth: number }

export class FishSchool {
  mesh: THREE.InstancedMesh;
  private fish: Fish[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private t = 0;

  constructor(count = 42) {
    this.mesh = new THREE.InstancedMesh(fishGeometry(), new THREE.MeshBasicMaterial({ color: '#12404c', transparent: true, opacity: 0.5, depthWrite: false }), count);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1; // after the water so silhouettes read through it
    for (let i = 0; i < count; i++) {
      const pos = this.randomSpot(new THREE.Vector3());
      this.fish.push({ pos, vel: new THREE.Vector3(), target: this.randomSpot(new THREE.Vector3()), speed: 0.6 + Math.random() * 0.8, scale: 0.55 + Math.random() * 0.5, phase: Math.random() * 10, mode: 'wander', timer: 0, depth: -0.35 - Math.random() * 0.5 });
    }
  }

  /** Random point in water deep enough for fish, biased toward the fishing grounds. */
  private randomSpot(out: THREE.Vector3) {
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2, r = (Math.random() < 0.75 ? 6 : 14) + Math.random() * 18;
      out.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      if (groundHeight(out.x, out.z) < -1.0) return out;
    }
    return out.set(0, 0, 14);
  }

  /** Nearest wandering fish within `maxDist`, sent to `at`. Returns its index or -1. */
  attract(at: THREE.Vector3, maxDist = 14) {
    let best = -1, bd = maxDist;
    this.fish.forEach((f, i) => {
      if (f.mode !== 'wander') return;
      const d = Math.hypot(f.pos.x - at.x, f.pos.z - at.z);
      if (d < bd) (bd = d), (best = i);
    });
    if (best >= 0) {
      const f = this.fish[best];
      f.mode = 'attract';
      f.target.set(at.x, 0, at.z);
    }
    return best;
  }

  /** Position of fish i (for the controller to know when it arrived). */
  pos(i: number) {
    return this.fish[i].pos;
  }

  flee(i: number, from: THREE.Vector3) {
    const f = this.fish[i];
    if (!f) return;
    f.mode = 'flee';
    f.timer = 2.5;
    const dir = new THREE.Vector3().subVectors(f.pos, from).setY(0).normalize();
    f.target.copy(f.pos).addScaledVector(dir, 12);
  }

  hide(i: number) {
    if (this.fish[i]) this.fish[i].mode = 'hidden';
  }

  respawn(i: number) {
    const f = this.fish[i];
    if (!f) return;
    this.randomSpot(f.pos);
    f.mode = 'wander';
    this.randomSpot(f.target);
  }

  update(dt: number) {
    this.t += dt;
    const desired = new THREE.Vector3();
    this.fish.forEach((f, i) => {
      if (f.mode === 'hidden') {
        this.m.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.m);
        return;
      }
      const toT = desired.subVectors(f.target, f.pos).setY(0);
      const dist = toT.length();
      let speed = f.speed;
      if (f.mode === 'attract') speed = dist < 0.6 ? 0 : Math.min(1.4, dist * 0.8);
      if (f.mode === 'flee') {
        speed = 4;
        f.timer -= dt;
        if (f.timer <= 0) (f.mode = 'wander'), this.randomSpot(f.target);
      }
      if (f.mode === 'wander' && dist < 1.2) this.randomSpot(f.target);
      if (dist > 0.001) toT.multiplyScalar(speed / dist);
      f.vel.lerp(toT, damp(f.mode === 'flee' ? 6 : 1.6, dt));
      f.pos.addScaledVector(f.vel, dt);
      f.pos.y = f.depth;
      const sp = f.vel.length();
      let yaw = Math.atan2(f.vel.x, f.vel.z);
      if (sp < 0.05 && f.mode === 'attract') yaw = Math.atan2(f.target.x - f.pos.x, f.target.z - f.pos.z);
      yaw += Math.sin(this.t * (6 + sp * 8) + f.phase) * (0.08 + sp * 0.06);
      this.e.set(0, yaw, 0);
      this.q.setFromEuler(this.e);
      this.m.compose(f.pos, this.q, new THREE.Vector3(f.scale, f.scale, f.scale));
      this.mesh.setMatrixAt(i, this.m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
