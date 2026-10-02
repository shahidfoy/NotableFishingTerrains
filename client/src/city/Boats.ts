// Player-owned boats working salvage loops around the base (the visual side of the material
// hauls they bring home), plus a few seagulls for life.

import * as THREE from 'three';
import { Store } from '../state/Store';
import { Particles } from '../world/Effects';
import { Kit, disposeGroup } from '../world/Kit';
import { buildBoat } from './boatModels';

interface Sailing { id: string; key: string; obj: THREE.Group; length: number; radius: number; speed: number; lane: number; angle: number; wobble: number; wakeT: number }

const ROUTES = [26, 32, 38, 44, 50, 56];

export class Boats {
  group = new THREE.Group();
  private list: Sailing[] = [];

  /** `extent` is how far the base (docks included) reaches, so boats loop outside all of it. */
  constructor(private store: Store, private particles: Particles, private extent: () => number) {
    this.sync();
  }

  /** Radius of a boat's loop: its usual lane, or just outside the base when a dock reaches further. */
  private laneRadius(lane: number) {
    return Math.max(ROUTES[lane % ROUTES.length], this.extent() + 7 + (lane % ROUTES.length) * 3);
  }

  /** Where a boat currently is, so its haul can float above it. */
  positionOf(id: string): THREE.Vector3 | null {
    const s = this.list.find((x) => x.id === id);
    return s ? s.obj.position.clone() : null;
  }

  sync() {
    const boats = this.store.data.boats;
    for (const s of [...this.list]) {
      if (!boats.find((b) => b.id === s.id)) {
        this.group.remove(s.obj);
        disposeGroup(s.obj);
        this.list.splice(this.list.indexOf(s), 1);
      }
    }
    boats.forEach((b, i) => {
      const key = `${b.level}:${b.pal}`;
      let s = this.list.find((x) => x.id === b.id);
      if (s && s.key === key) return;
      const model = buildBoat(b.level, b.pal);
      if (s) {
        this.group.remove(s.obj);
        disposeGroup(s.obj);
        s.obj = model.group;
        s.key = key;
        s.length = model.length;
      } else {
        s = { id: b.id, key, obj: model.group, length: model.length, radius: this.laneRadius(i), lane: i, speed: 0, angle: Math.PI / 2 + i * 1.7, wobble: Math.random() * 10, wakeT: 0 };
        this.list.push(s);
      }
      s.speed = (3.2 + b.level * 0.35) * (i % 2 ? -1 : 1); // metres per second along the loop
      this.group.add(s.obj);
    });
  }

  update(dt: number, t: number) {
    for (const s of this.list) {
      // drift toward the lane radius, and slow the turn as the loop widens so the boat's speed stays put
      s.radius += (this.laneRadius(s.lane) - s.radius) * Math.min(1, dt * 0.6);
      s.angle += (s.speed / s.radius) * dt;
      const r = s.radius + Math.sin(s.angle * 3 + s.wobble) * 2.5;
      const x = Math.cos(s.angle) * r, z = Math.sin(s.angle) * r;
      // heading = derivative of the path
      const a2 = s.angle + Math.sign(s.speed) * 0.01;
      const r2 = s.radius + Math.sin(a2 * 3 + s.wobble) * 2.5;
      const dx = Math.cos(a2) * r2 - x, dz = Math.sin(a2) * r2 - z;
      const heading = Math.atan2(-dz, dx);
      s.obj.position.set(x, 0.3 + Math.sin(t * 1.7 + s.wobble) * 0.06, z);
      s.obj.rotation.set(Math.sin(t * 1.3 + s.wobble) * 0.04, heading, Math.sin(t * 1.1 + s.wobble) * 0.03, 'YXZ');

      s.wakeT += dt;
      if (s.wakeT > 0.05) {
        s.wakeT = 0;
        const fx = Math.cos(heading), fz = -Math.sin(heading);
        const sx = -fz, sz = fx;
        const bx = x - fx * s.length * 0.5, bz = z - fz * s.length * 0.5;
        for (const side of [-1, 1]) {
          this.particles.emit({ x: bx + sx * side * 0.3, y: 0.05, z: bz + sz * side * 0.3, vx: sx * side * 0.9 - fx * 0.3, vy: 0, vz: sz * side * 0.9 - fz * 0.3, life: 2.2, size: 0.45, grow: 0.5, drag: 0.8, alpha: 0.45 });
        }
        this.particles.emit({ x: bx, y: 0.05, z: bz, vx: -fx * 0.4, vz: -fz * 0.4, life: 1.6, size: 0.7, grow: 0.8, drag: 1, alpha: 0.5 });
        const bowX = x + fx * s.length * 0.45, bowZ = z + fz * s.length * 0.45;
        if (Math.random() < 0.5) this.particles.emit({ x: bowX, y: 0.05, z: bowZ, vx: sx * (Math.random() - 0.5) * 2, vz: sz * (Math.random() - 0.5) * 2, life: 0.8, size: 0.3, grow: 0.3, alpha: 0.6 });
      }
    }
  }
}

export class Birds {
  group = new THREE.Group();
  private birds: { obj: THREE.Group; wingL: THREE.Object3D; wingR: THREE.Object3D; r: number; h: number; speed: number; phase: number; cx: number; cz: number }[] = [];

  constructor(count = 6) {
    for (let i = 0; i < count; i++) {
      const obj = new THREE.Group();
      const body = new Kit();
      body.sphere(0.18, '#f4f2ec', { sz: 2.2 }, 8, 6);
      body.cone(0.07, 0.18, '#e8b84a', { z: 0.45, rx: Math.PI / 2 }, 5);
      obj.add(body.build());
      const mkWing = (s: number) => {
        const pivot = new THREE.Group();
        const k = new Kit();
        k.box(0.8, 0.03, 0.3, '#f4f2ec', { x: s * 0.4 });
        k.box(0.3, 0.035, 0.26, '#5a6467', { x: s * 0.85 });
        pivot.add(k.build());
        obj.add(pivot);
        return pivot;
      };
      const wingL = mkWing(-1), wingR = mkWing(1);
      this.group.add(obj);
      this.birds.push({ obj, wingL, wingR, r: 8 + Math.random() * 14, h: 10 + Math.random() * 7, speed: 0.25 + Math.random() * 0.2, phase: Math.random() * 10, cx: (Math.random() - 0.5) * 10, cz: (Math.random() - 0.5) * 10 });
    }
  }

  update(t: number) {
    for (const b of this.birds) {
      const a = t * b.speed + b.phase;
      b.obj.position.set(b.cx + Math.cos(a) * b.r, b.h + Math.sin(a * 2) * 0.6, b.cz + Math.sin(a) * b.r);
      b.obj.rotation.set(0, -a, 0.35);
      const flap = Math.sin(t * 7 + b.phase) * (Math.sin(t * 0.5 + b.phase) > 0.3 ? 0.55 : 0.08);
      b.wingL.rotation.z = flap;
      b.wingR.rotation.z = -flap;
    }
  }
}
