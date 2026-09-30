// Diorama camera: a diagonal, low-ish angle (like the reference render: ~35° up, ~46° around)
// that follows the player in play mode and pans/zooms freely in build mode.

import * as THREE from 'three';
import { clamp, damp } from '../util/math';

export class CameraRig {
  camera = new THREE.PerspectiveCamera(40, 1, 0.5, 900);
  target = new THREE.Vector3();
  goal = new THREE.Vector3();
  dist = 30;
  goalDist = 30;
  pitch = THREE.MathUtils.degToRad(38);
  yaw = THREE.MathUtils.degToRad(46.5);
  goalYaw = this.yaw;
  minDist = 12;
  maxDist = 70;
  bound = 42; // far enough to pan out along a fully extended dock
  private w = 1;
  private h = 1;
  private ray = new THREE.Raycaster();

  resize(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 0.8 ? 50 : 36;
    this.camera.updateProjectionMatrix();
  }

  get fov() {
    return this.camera.fov;
  }

  /** Distance that fits a ground circle of `radius` around `center`. */
  frame(center: THREE.Vector3, radius: number, snap = false) {
    const t = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const dist = Math.max((radius * Math.sin(this.pitch) * 1.1) / t, radius / (t * this.camera.aspect));
    this.goal.copy(center);
    this.goalDist = clamp(dist, this.minDist, this.maxDist);
    if (snap) {
      this.target.copy(center);
      this.dist = this.goalDist;
    }
  }

  pan(dx: number, dy: number) {
    const wpp = (2 * this.dist * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / this.h;
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const k = 1 / Math.sin(this.pitch);
    this.goal.x = clamp(this.goal.x - (dx * cy + dy * sy * k) * wpp, -this.bound, this.bound);
    this.goal.z = clamp(this.goal.z - (-dx * sy + dy * cy * k) * wpp, -this.bound, this.bound);
  }

  zoom(factor: number) {
    this.goalDist = clamp(this.goalDist * factor, this.minDist, this.maxDist);
  }

  /** Swing the view a quarter turn around the target (smoothed in update). */
  rotate90() {
    this.goalYaw += Math.PI / 2;
  }

  update(dt: number) {
    this.yaw += (this.goalYaw - this.yaw) * damp(8, dt);
    this.target.lerp(this.goal, damp(5, dt));
    this.dist += (this.goalDist - this.dist) * damp(5, dt);
    const h = Math.cos(this.pitch) * this.dist;
    this.camera.position.set(this.target.x + Math.sin(this.yaw) * h, this.target.y + Math.sin(this.pitch) * this.dist, this.target.z + Math.cos(this.yaw) * h);
    this.camera.lookAt(this.target);
  }

  /** Point on the horizontal plane y under a screen pixel. */
  pick(px: number, py: number, y = 0): THREE.Vector3 | null {
    this.ray.setFromCamera(new THREE.Vector2((px / this.w) * 2 - 1, -(py / this.h) * 2 + 1), this.camera);
    const hit = new THREE.Vector3();
    return this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), hit);
  }

  /** Raycast against objects (for tapping tall buildings). */
  pickObjects(px: number, py: number, objects: THREE.Object3D[]) {
    this.ray.setFromCamera(new THREE.Vector2((px / this.w) * 2 - 1, -(py / this.h) * 2 + 1), this.camera);
    return this.ray.intersectObjects(objects, true)[0] ?? null;
  }

  project(p: THREE.Vector3, out: { x: number; y: number; visible: boolean }) {
    const v = p.clone().project(this.camera);
    out.x = (v.x * 0.5 + 0.5) * this.w;
    out.y = (-v.y * 0.5 + 0.5) * this.h;
    out.visible = v.z < 1 && v.x > -1.2 && v.x < 1.2 && v.y > -1.2 && v.y < 1.2;
    return out;
  }
}
