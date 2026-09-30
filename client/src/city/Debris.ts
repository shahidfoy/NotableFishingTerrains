// Raft-style flotsam: planks, driftwood, fronds, barrels and crates drift past on the current.
// Hook them with the rod, or build Debris Nets to catch them automatically.

import * as THREE from 'three';
import { DEBRIS } from '../data/content';
import { Kit } from '../world/Kit';
import { C } from './props';

export interface Drift { id: number; type: string; obj: THREE.Group; pos: THREE.Vector3; spin: number; phase: number; held: boolean; gone: boolean }

const CURRENT = new THREE.Vector3(1, 0, 0.35).normalize();
const SPEED = 0.75;
const MAX = 9;

function model(type: string) {
  const k = new Kit();
  switch (type) {
    case 'plank':
      k.box(1.3, 0.1, 0.28, C.wood, { z: -0.18, ry: 0.1 });
      k.box(1.1, 0.1, 0.28, '#b48a5e', { z: 0.18, ry: -0.08 });
      break;
    case 'logs':
      k.cyl(0.16, 0.18, 1.6, '#8a6a48', { rz: Math.PI / 2, z: -0.2 }, 8);
      k.cyl(0.14, 0.15, 1.3, '#9c7a55', { rz: Math.PI / 2, z: 0.15, ry: 0.3 }, 8);
      break;
    case 'fronds':
      for (let i = 0; i < 4; i++) k.box(1.2, 0.03, 0.32, i % 2 ? C.leaf : C.leafLight, { ry: i * 0.5, y: i * 0.02 });
      break;
    case 'kelp':
      for (let i = 0; i < 6; i++) {
        const a = i * 1.05;
        k.box(1.5, 0.03, 0.22, i % 2 ? '#4f7f3f' : '#6e9f4a', { ry: a, y: i * 0.015, x: Math.cos(a) * 0.2, z: Math.sin(a) * 0.2 });
      }
      for (let i = 0; i < 3; i++) k.sphere(0.09, '#c8d26a', { x: (i - 1) * 0.35, y: 0.06, z: (i % 2 ? 0.2 : -0.2) }, 6, 5);
      break;
    case 'barrel':
      k.cyl(0.32, 0.32, 0.9, '#3f7f93', { rz: Math.PI / 2 }, 12);
      for (const x of [-0.3, 0.3]) k.cyl(0.335, 0.335, 0.06, C.metalDark, { x, rz: Math.PI / 2 }, 12);
      break;
    case 'buoy':
      k.sphere(0.34, '#e0503f', { y: 0.05, sy: 1.1 }, 12, 8);
      k.cyl(0.05, 0.05, 0.5, C.metalDark, { y: 0.45 }, 6);
      k.sphere(0.09, '#f2efe6', { y: 0.72 }, 8, 6, true);
      k.cyl(0.36, 0.36, 0.06, '#f2efe6', { y: 0.0 }, 12);
      break;
    case 'chest':
      k.box(0.85, 0.5, 0.55, '#6f4b31', { y: 0.1 });
      k.add(new THREE.CylinderGeometry(0.28, 0.28, 0.85, 12, 1, false, 0, Math.PI), '#8a5a3c', { y: 0.35, rz: Math.PI / 2, ry: Math.PI / 2, sz: 0.65 });
      for (const x of [-0.3, 0.3]) k.box(0.08, 0.6, 0.58, '#c9a227', { x, y: 0.18 });
      k.box(0.16, 0.2, 0.08, '#e8c65c', { y: 0.2, z: 0.29 }, true);
      break;
    default:
      k.box(0.7, 0.55, 0.7, C.woodLight, { y: 0.1 });
      k.box(0.72, 0.1, 0.72, '#9c7a55', { y: 0.3 });
      k.box(0.72, 0.1, 0.72, '#9c7a55', { y: -0.05 });
  }
  return k.build();
}

export class DebrisField {
  group = new THREE.Group();
  items: Drift[] = [];
  private nextId = 1;
  private spawnT = 0;

  constructor(private baseRadius: () => number) {
    for (let i = 0; i < 6; i++) this.spawn(Math.random() * 1.4 - 0.9);
  }

  /** `along` in [-1, 1] pre-places debris along the current so the sea isn't empty at start. */
  private spawn(along = -1) {
    const r = DEBRIS.reduce((s, d) => s + d.weight, 0) * Math.random();
    let acc = 0;
    const def = DEBRIS.find((d) => (acc += d.weight) >= r) ?? DEBRIS[0];
    const side = new THREE.Vector3(-CURRENT.z, 0, CURRENT.x);
    const lateral = (Math.random() - 0.5) * 2 * (this.baseRadius() + 7);
    const pos = CURRENT.clone().multiplyScalar(along * 45).addScaledVector(side, lateral);
    const obj = model(def.id);
    obj.position.copy(pos);
    this.group.add(obj);
    this.items.push({ id: this.nextId++, type: def.id, obj, pos, spin: (Math.random() - 0.5) * 0.3, phase: Math.random() * 10, held: false, gone: false });
  }

  nearest(p: THREE.Vector3, maxDist: number) {
    let best: Drift | null = null, bd = maxDist;
    for (const d of this.items) {
      if (d.held || d.gone) continue;
      const dist = Math.hypot(d.pos.x - p.x, d.pos.z - p.z);
      if (dist < bd) (bd = dist), (best = d);
    }
    return best;
  }

  remove(d: Drift) {
    d.gone = true;
    this.group.remove(d.obj);
    d.obj.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.items = this.items.filter((x) => x !== d);
  }

  update(dt: number, t: number) {
    this.spawnT -= dt;
    if (this.spawnT <= 0 && this.items.length < MAX) {
      this.spawn();
      this.spawnT = 3 + Math.random() * 4;
    }
    const R = this.baseRadius() + 1.5;
    for (const d of [...this.items]) {
      if (!d.held) {
        d.pos.addScaledVector(CURRENT, SPEED * dt);
        // flow around the platform instead of through its pillars
        const r = Math.hypot(d.pos.x, d.pos.z);
        if (r < R) d.pos.multiplyScalar(1 + (R - r) * 0.5 * dt / Math.max(r, 0.1));
        if (d.pos.dot(CURRENT) > 55) {
          this.remove(d);
          continue;
        }
      }
      d.obj.position.set(d.pos.x, 0.02 + Math.sin(t * 1.6 + d.phase) * 0.05, d.pos.z);
      d.obj.rotation.set(Math.sin(t * 1.2 + d.phase) * 0.06, d.obj.rotation.y + d.spin * dt, Math.sin(t * 1.4 + d.phase) * 0.05);
    }
  }
}
