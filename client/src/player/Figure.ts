// A character walking about the base under the game's control: one of the residents. Same body
// as the player (Avatar.ts, dressed from a Look) and the same walk cycle, plus a resting rod for
// when they stop to fish off the dock. Lighter than Player: no custom models, no aiming.

import * as THREE from 'three';
import { damp } from '../util/math';
import { Kit } from '../world/Kit';
import type { Look } from '../data/residents';
import { Limb, buildAvatar } from './Avatar';
import { hatModel } from './Player';

export class Figure {
  group = new THREE.Group();
  private body = new THREE.Group();
  private legs: Limb[];
  private arms: Limb[];
  private rod = new THREE.Group();
  facing = Math.random() * Math.PI * 2;
  private goalFacing = this.facing;
  private path: THREE.Vector3[] = [];
  private onArrive: (() => void) | null = null;
  private speed = 0;
  private walkPhase = Math.random() * 6;
  private t = Math.random() * 10;
  fishing = false;
  /** Walking pace, m/s. */
  pace = 1.7;

  constructor(public look: Look) {
    const av = buildAvatar(look);
    this.legs = av.legs;
    this.arms = av.arms;
    this.body.add(av.body);
    if (look.headwear) {
      const hat = new THREE.Group();
      hat.position.set(0, av.head.y, 0.005 + av.head.z);
      hat.scale.setScalar(av.head.s);
      hat.add(hatModel(look.headwear));
      this.body.add(hat);
    }
    const rk = new Kit();
    rk.cyl(0.03, 0.035, 0.5, '#6b4a2b', { rx: Math.PI / 2 }, 8);
    rk.cyl(0.018, 0.026, 2.6, '#caa36a', { z: 1.5, rx: Math.PI / 2 }, 6);
    this.rod.add(rk.build());
    this.rod.position.set(0.05, 1.02 * av.scale, 0.3);
    this.rod.rotation.x = -0.55;
    this.rod.visible = false;
    this.body.add(this.rod);
    this.group.add(this.body);
    this.group.traverse((o) => ((o as THREE.Mesh).isMesh ? ((o.castShadow = true), (o.receiveShadow = true)) : 0));
  }

  get position() {
    return this.group.position;
  }
  get walking() {
    return this.path.length > 0;
  }

  walk(path: THREE.Vector3[], onArrive?: () => void) {
    this.path = path.map((p) => p.clone());
    this.onArrive = onArrive ?? null;
    this.fishing = false;
    if (!this.path.length) this.arrive();
  }

  stop() {
    this.path = [];
    this.onArrive = null;
  }

  lookAt(x: number, z: number) {
    this.goalFacing = Math.atan2(x - this.position.x, z - this.position.z);
  }

  private arrive() {
    const cb = this.onArrive;
    this.onArrive = null;
    cb?.();
  }

  update(dt: number, heightAt: (x: number, z: number) => number) {
    this.t += dt;
    const pos = this.group.position;
    let vx = 0, vz = 0;
    if (this.path.length) {
      const next = this.path[0];
      const d = Math.hypot(next.x - pos.x, next.z - pos.z);
      if (d < 0.1) {
        this.path.shift();
        if (!this.path.length) this.arrive();
      } else {
        const v = Math.min(this.pace, d * 6) / d;
        vx = (next.x - pos.x) * v;
        vz = (next.z - pos.z) * v;
        pos.x += vx * dt;
        pos.z += vz * dt;
        this.goalFacing = Math.atan2(vx, vz);
      }
    }
    pos.y = heightAt(pos.x, pos.z);
    this.speed += (Math.hypot(vx, vz) - this.speed) * damp(10, dt);
    let dy = this.goalFacing - this.facing;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.facing += dy * damp(8, dt);
    this.group.rotation.y = this.facing;

    const walking = this.speed > 0.15;
    this.walkPhase += dt * (walking ? this.speed * 3.2 : 0);
    const amp = walking ? Math.min(0.6, this.speed * 0.28) : 0;
    this.legs.forEach((l, i) => {
      const ph = this.walkPhase + i * Math.PI;
      l.root.rotation.x = Math.sin(ph) * amp;
      l.joint.rotation.x = Math.max(0, Math.cos(ph)) * amp * 1.3;
    });
    this.rod.visible = this.fishing && !walking;
    if (this.rod.visible) {
      // both hands forward on the grip, the rod bobbing gently
      this.rod.rotation.x = -0.55 + Math.sin(this.t * 1.3) * 0.03;
      this.arms.forEach((a, i) => {
        a.root.rotation.set(-0.95, 0, (i ? 1 : -1) * -0.25);
        a.joint.rotation.x = -0.5;
      });
    } else {
      this.arms.forEach((a, i) => {
        const sw = Math.sin(this.walkPhase + i * Math.PI) * amp * 0.9;
        a.root.rotation.set(-sw, 0, (i ? 1 : -1) * 0.1);
        a.joint.rotation.x = -0.25 - Math.max(0, -sw) * 0.6;
      });
    }
    this.body.position.y = walking ? Math.abs(Math.sin(this.walkPhase)) * 0.045 : Math.sin(this.t * 1.7) * 0.008;
    this.body.rotation.x = walking ? 0.05 : 0;
  }

  dispose() {
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
  }
}
