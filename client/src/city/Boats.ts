// Player-owned boats roaming the waters around the base (the visual side of the material hauls
// they bring home), plus a few seagulls for life. Each boat steers like a little autonomous
// vessel: it picks a spot out on the water, sails there with a limited turn rate, keeps clear of
// the base, and gives way to the other boats (turning to starboard and easing off when one is ahead).

import * as THREE from 'three';
import { Store } from '../state/Store';
import { Particles } from '../world/Effects';
import { Kit, disposeGroup } from '../world/Kit';
import { buildBoat } from './boatModels';

interface Sailing {
  id: string;
  key: string;
  obj: THREE.Group;
  length: number;
  x: number;
  z: number;
  /** Direction of travel on the water: forward is (cos dir, sin dir) in x/z. */
  dir: number;
  /** Current and cruising speed, m/s. */
  speed: number;
  cruise: number;
  /** Where it is heading, and how long it has been trying to get there. */
  goalX: number;
  goalZ: number;
  goalT: number;
  /** Smoothed turn rate, for leaning into turns. */
  yawRate: number;
  wobble: number;
  wakeT: number;
}

/** How far past the base's keep-out ring the boats roam. */
const ROAM = 42;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Boats {
  group = new THREE.Group();
  private list: Sailing[] = [];

  /** `extent` is how far the base (docks and moored ship included) reaches; boats stay outside it. */
  constructor(private store: Store, private particles: Particles, private extent: () => number) {
    this.sync();
  }

  /** Closest a boat's hull should come to the base centre. */
  private get inner() {
    return Math.max(24, this.extent() + 4);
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
        // spread new boats around the base, each already under way on a tangent
        const a = Math.PI / 2 + i * 2.4;
        const r = this.inner + 6 + (i % 4) * 7;
        s = { id: b.id, key, obj: model.group, length: model.length, x: Math.cos(a) * r, z: Math.sin(a) * r, dir: a + Math.PI / 2, speed: 0, cruise: 0, goalX: 0, goalZ: 0, goalT: 0, yawRate: 0, wobble: Math.random() * 10, wakeT: 0 };
        this.pickGoal(s);
        this.list.push(s);
      }
      s.cruise = 3.2 + b.level * 0.35;
      this.group.add(s.obj);
    });
  }

  /** A fresh spot on the water, roughly ahead and out of the base's way, so routes wander naturally. */
  private pickGoal(s: Sailing) {
    const inner = this.inner;
    const here = Math.atan2(s.z, s.x);
    // carry on around in whichever way the boat is already going, with plenty of variety
    const around = Math.sign(Math.sin(s.dir - here)) || 1;
    const a = here + around * (0.5 + Math.random() * 1.1) + (Math.random() - 0.5) * 0.6;
    const r = inner + 6 + Math.random() * ROAM;
    s.goalX = Math.cos(a) * r;
    s.goalZ = Math.sin(a) * r;
    s.goalT = 0;
  }

  update(dt: number, t: number) {
    const inner = this.inner;
    for (const s of this.list) {
      const fx = Math.cos(s.dir), fz = Math.sin(s.dir);
      const rx = -fz, rz = fx; // starboard

      s.goalT += dt;
      let gx = s.goalX - s.x, gz = s.goalZ - s.z;
      const gd = Math.hypot(gx, gz);
      if (gd < 6 + s.length || s.goalT > 45) this.pickGoal(s);
      // steering: a pull toward the goal plus pushes away from the base and the other boats
      let dx = gx / (gd || 1), dz = gz / (gd || 1);
      let ease = 1;

      // the base: look ahead along the bow, and swing around it rather than into it
      const look = 5 + s.speed * 2 + s.length;
      const ax = s.x + fx * look, az = s.z + fz * look;
      const ar = Math.hypot(ax, az), r = Math.hypot(s.x, s.z);
      const guard = inner + s.length * 0.5 + 3;
      if (ar < guard) {
        const k = (guard - ar) / guard;
        const nx = ax / (ar || 1), nz = az / (ar || 1);
        // tangent in the direction the boat is already turning around the base
        const side = Math.sign(fx * -nz + fz * nx) || 1;
        dx += (nx * 2 + -nz * side * 2.5) * k * 3;
        dz += (nz * 2 + nx * side * 2.5) * k * 3;
      }
      if (r < inner) {
        dx += (s.x / (r || 1)) * 4;
        dz += (s.z / (r || 1)) * 4;
      }

      // other boats: keep a berth, and give way to anything crossing ahead
      for (const o of this.list) {
        if (o === s) continue;
        const ox = o.x - s.x, oz = o.z - s.z;
        const d = Math.hypot(ox, oz);
        const room = (s.length + o.length) * 0.5 + 4;
        if (d < room * 1.6 && d > 1e-3) {
          const k = (1 - d / (room * 1.6)) * 2.5;
          dx -= (ox / d) * k;
          dz -= (oz / d) * k;
        }
        // predict the closest approach over the next few seconds
        const vx = Math.cos(o.dir) * o.speed - fx * s.speed, vz = Math.sin(o.dir) * o.speed - fz * s.speed;
        const vv = vx * vx + vz * vz;
        const tc = vv > 1e-4 ? -(ox * vx + oz * vz) / vv : 0;
        if (tc > 0 && tc < 5) {
          const cx = ox + vx * tc, cz = oz + vz * tc;
          if (Math.hypot(cx, cz) < room) {
            const ahead = ox * fx + oz * fz;
            const urgency = 1 - tc / 5;
            // rules of the road: alter course to starboard
            dx += rx * urgency * 2.2;
            dz += rz * urgency * 2.2;
            // the boat with the other on its starboard bow gives way: it also slows down
            if (ahead > 0 && ox * rx + oz * rz > -room * 0.5) ease = Math.min(ease, 0.35 + 0.65 * (1 - urgency));
          }
        }
      }

      // turn toward the blended heading at a hull-limited rate; slow for sharp turns
      const want = Math.atan2(dz, dx);
      const diff = wrap(want - s.dir);
      const maxTurn = 0.9 - Math.min(0.45, s.length * 0.04);
      const turn = THREE.MathUtils.clamp(diff, -maxTurn * dt, maxTurn * dt);
      s.dir = wrap(s.dir + turn);
      s.yawRate += (turn / Math.max(dt, 1e-4) - s.yawRate) * Math.min(1, dt * 3);
      const target = s.cruise * ease * (1 - 0.55 * Math.min(1, Math.abs(diff) / Math.PI));
      s.speed += (target - s.speed) * Math.min(1, dt * (target < s.speed ? 1.6 : 0.6));
      s.x += Math.cos(s.dir) * s.speed * dt;
      s.z += Math.sin(s.dir) * s.speed * dt;
    }

    // a last guard so hulls never overlap, whatever the steering did
    for (let i = 0; i < this.list.length; i++) {
      const a = this.list[i];
      for (let j = i + 1; j < this.list.length; j++) {
        const b = this.list[j];
        const ox = b.x - a.x, oz = b.z - a.z;
        const d = Math.hypot(ox, oz) || 1e-3;
        const min = (a.length + b.length) * 0.42 + 0.8;
        if (d < min) {
          const p = (min - d) / 2;
          a.x -= (ox / d) * p; a.z -= (oz / d) * p;
          b.x += (ox / d) * p; b.z += (oz / d) * p;
        }
      }
    }

    for (const s of this.list) {
      const r = Math.hypot(s.x, s.z);
      const floor = inner - 2;
      if (r < floor) {
        s.x *= floor / (r || 1);
        s.z *= floor / (r || 1);
      }
      const { x, z } = s;
      const heading = -s.dir;
      const lean = THREE.MathUtils.clamp(-s.yawRate * s.speed * 0.03, -0.12, 0.12);
      s.obj.position.set(x, 0.3 + Math.sin(t * 1.7 + s.wobble) * 0.06, z);
      s.obj.rotation.set(Math.sin(t * 1.3 + s.wobble) * 0.04 + lean, heading, Math.sin(t * 1.1 + s.wobble) * 0.03, 'YXZ');

      s.wakeT += dt;
      if (s.wakeT > 0.05 && s.speed > 0.6) {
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
