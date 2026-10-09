// The player: a wandering swordsman (inspired by the brief: red short-sleeve
// jinbei, baggy navy shorts, wrist tattoos, geta, sword on the back) under a woven bamboo hat.
// The body comes from Avatar.ts (anime toon style) or, if present, a VRM file (Vrm.ts).
// Walks the deck/stairs/dock (tap-to-move or WASD) and holds a rod that bends under load.

import * as THREE from 'three';
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';
import { DECK_Y } from '../data/grid';
import { clamp, damp, lerp } from '../util/math';
import { Kit } from '../world/Kit';
import type { Look } from '../data/residents';
import { ROD_SKINS, ROD_SKIN_BY_ID } from '../data/rodSkins';
import { Limb, buildAvatar, buildHat } from './Avatar';
import { buildHatModel } from './Hats';

/** Woven bamboo texture with green leaf motifs, like the reference hat. */
function hatTexture() {
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#d9cd9f';
  g.fillRect(0, 0, S, S);
  const cell = 16;
  for (let y = 0; y < S; y += cell / 2) {
    for (let x = 0; x < S; x += cell) {
      const odd = ((x / cell) + Math.floor(y / (cell / 2))) % 2 === 0;
      const l = 78 + Math.random() * 8 + (odd ? 4 : -4);
      g.fillStyle = `hsl(48, 38%, ${l}%)`;
      g.save();
      g.translate(x + (odd ? cell / 4 : 0), y);
      g.transform(1, 0, odd ? 0.5 : -0.5, 1, 0, 0);
      g.fillRect(0, 0, cell - 2, cell / 2 - 1.5);
      g.restore();
    }
  }
  const grad = g.createLinearGradient(0, 0, 0, S);
  grad.addColorStop(0, 'rgba(120,100,60,0.25)');
  grad.addColorStop(0.35, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  g.strokeStyle = '#6f8f4a';
  g.fillStyle = '#7d9c52';
  g.lineWidth = 3;
  for (const [cx, cy, s] of [[90, 330, 1], [300, 360, 1.2], [440, 300, 0.9]] as const) {
    g.beginPath();
    g.moveTo(cx, cy + 90 * s);
    g.quadraticCurveTo(cx + 10 * s, cy, cx - 6 * s, cy - 70 * s);
    g.stroke();
    for (let k = 0; k < 9; k++) {
      const t = k / 9;
      const px = cx + (1 - t) * 8 * s - 4, py = cy + 80 * s - t * 150 * s;
      for (const side of [-1, 1]) {
        g.beginPath();
        g.ellipse(px + side * 12 * s * (1 - t * 0.5), py - 6, 13 * s * (1 - t * 0.5), 3.5 * s, side * -0.6, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

let bambooTex: THREE.Texture | null = null;
/** A hat model in head space (origin at the head centre), by id. */
export function hatModel(id: string) {
  let model = buildHatModel(id);
  if (!model) {
    model = buildHat((bambooTex ??= hatTexture())); // bamboo is authored 1.66 m up in body space
    model.position.y = -1.66;
  }
  model.traverse((o) => ((o as THREE.Mesh).isMesh ? (o.castShadow = true) : 0));
  return model;
}

export class Player {
  group = new THREE.Group();
  private body = new THREE.Group();
  private legs: Limb[] = [];
  private arms: Limb[] = [];
  /** Head-space holder (origin = head centre); the current hat model is its only child. */
  private hat = new THREE.Group();
  private hatId = '';
  private avatar: THREE.Group;
  /** The built-in body's height factor (its limbs live inside that scale). */
  private avScale = 1;
  private vrm: VRM | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private actions: Partial<Record<'idle' | 'walk' | 'fish', THREE.AnimationAction>> = {};
  private current: THREE.AnimationAction | null = null;
  private rodPivot = new THREE.Group();
  private rodTipPivot = new THREE.Group();
  /** The rod's meshes, rebuilt by setRodSkin: the butt and blank, and the tip section that bends. */
  private rodBody: THREE.Object3D | null = null;
  private rodTipBody: THREE.Object3D | null = null;
  private rodSkin = '';
  private tip = new THREE.Object3D();
  /** The axe, held in both hands while chopping (see `swing`). */
  private axePivot = new THREE.Group();
  /** Out while chopping a tree; `swing()` plays one stroke. */
  axeOut = false;
  private swingT = -1;
  rodPitch = -0.55;
  rodYaw = 0;
  bend = 0;
  fishing = false;
  facing = 0; // yaw; 0 = +z
  private goalFacing = 0;
  private path: THREE.Vector3[] = [];
  private onArrive: (() => void) | null = null;
  private walkPhase = 0;
  private speed = 0;
  private t = 0;
  input = new THREE.Vector2(); // keyboard direction (world x/z)

  constructor() {
    const av = buildAvatar();
    this.avatar = av.body;
    this.legs = av.legs;
    this.arms = av.arms;
    this.body.add(this.avatar);
    this.fitHat(av.head);
    this.body.add(this.hat);
    this.setHat('bamboo');

    // rod (hidden unless fishing): the butt and blank on rodPivot, the bending tip on rodTipPivot
    this.rodPivot.position.set(0.1, 1.04, 0.28);
    this.rodTipPivot.position.set(0, 0, 1.8);
    this.setRodSkin('classic');
    this.tip.position.set(0, 0, 1.4);
    this.rodTipPivot.add(this.tip);
    this.rodPivot.add(this.rodTipPivot);
    this.rodPivot.visible = false;
    this.body.add(this.rodPivot);

    // axe (hidden unless chopping): the handle runs up local +y from the hands
    const ak = new Kit();
    ak.cyl(0.03, 0.035, 0.85, '#8a6a48', { y: 0.3 }, 8);
    ak.box(0.05, 0.16, 0.1, '#5a6467', { y: 0.66, z: 0.04 });
    ak.box(0.03, 0.22, 0.16, '#c9ccd1', { y: 0.66, z: 0.15 }); // the bit
    ak.cyl(0.04, 0.04, 0.06, '#3a3024', { y: -0.1 }, 8);
    this.axePivot.add(ak.build());
    this.axePivot.position.set(0.04, 1.08, 0.3);
    this.axePivot.visible = false;
    this.body.add(this.axePivot);

    this.group.add(this.body);
    this.group.traverse((o) => ((o as THREE.Mesh).isMesh ? ((o.castShadow = true), (o.receiveShadow = true)) : 0));
    this.group.position.y = DECK_Y;
  }

  /** Scale a custom model to ~1.78 m, stand it on the deck, and swap it in for the built-in body. */
  private mount(root: THREE.Object3D) {
    this.avatar.visible = false;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const h = box.max.y - box.min.y;
    root.scale.multiplyScalar(1.78 / Math.max(0.3, h));
    root.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(root);
    root.position.y -= box2.min.y; // feet on the deck
    this.body.add(root);
    root.updateMatrixWorld(true);
  }

  /** Put the hat on a head bone so it follows the animated head. */
  private hatOn(head: THREE.Object3D | null | undefined) {
    if (!head) return;
    this.body.updateMatrixWorld(true);
    const w = head.getWorldPosition(new THREE.Vector3());
    this.hat.position.set(0, w.y - this.group.position.y, 0); // head-space origin sits on the head bone
    this.hat.rotation.set(0, 0, 0);
    head.attach(this.hat);
  }

  useVrm(vrm: VRM) {
    this.vrm = vrm;
    this.mount(vrm.scene);
    this.hatOn(vrm.humanoid.getRawBoneNode('head'));
  }

  /** Rigged glTF (e.g. Mixamo): clips whose names contain idle / walk|run / fish|cast|reel. */
  useGlb(scene: THREE.Object3D, clips: THREE.AnimationClip[]) {
    this.mount(scene);
    this.mixer = new THREE.AnimationMixer(scene);
    const find = (re: RegExp) => clips.find((c) => re.test(c.name));
    const idle = find(/idle|stand/i) ?? clips[0];
    const walk = find(/walk|run/i);
    const fish = find(/fish|cast|reel|hold/i);
    if (idle) this.actions.idle = this.mixer.clipAction(idle);
    if (walk) this.actions.walk = this.mixer.clipAction(walk);
    if (fish) this.actions.fish = this.mixer.clipAction(fish);
    this.current = this.actions.idle ?? null;
    this.current?.play();
    let head: THREE.Object3D | undefined;
    scene.traverse((o) => {
      if (!head && /head$/i.test(o.name) && !/top|end/i.test(o.name)) head = o;
    });
    this.hatOn(head);
  }

  private animateGlb(dt: number, walking: boolean) {
    const want = walking ? this.actions.walk : this.fishing ? this.actions.fish ?? this.actions.idle : this.actions.idle;
    if (want && want !== this.current) {
      want.reset().play();
      if (this.current) want.crossFadeFrom(this.current, 0.25, false);
      this.current = want;
    }
    if (this.actions.walk) this.actions.walk.timeScale = Math.max(0.6, this.speed / 2.2);
    this.mixer!.update(dt);
  }

  private bone(name: VRMHumanBoneName) {
    return this.vrm?.humanoid.getNormalizedBoneNode(name) ?? null;
  }

  private poseVrm(dt: number, swing: (i: number) => number, knee: (i: number) => number) {
    const vrm = this.vrm!;
    (['leftUpperLeg', 'rightUpperLeg'] as const).forEach((n, i) => this.bone(n)?.rotation.set(swing(i), 0, 0));
    (['leftLowerLeg', 'rightLowerLeg'] as const).forEach((n, i) => this.bone(n)?.rotation.set(knee(i), 0, 0));
    const side = [1, -1]; // VRM left arm points +x, right arm -x in rest (T) pose
    (['leftUpperArm', 'rightUpperArm'] as const).forEach((n, i) => {
      const b = this.bone(n);
      if (!b) return;
      if (this.fishing) b.rotation.set(-1.0 + this.rodPitch * 0.3, 0, -side[i] * 0.9);
      else b.rotation.set(-swing(i) * 0.8, 0, -side[i] * 1.2);
    });
    (['leftLowerArm', 'rightLowerArm'] as const).forEach((n, i) => this.bone(n)?.rotation.set(0, side[i] * (this.fishing ? 0.9 : 0.25), 0));
    this.bone('spine')?.rotation.set(this.speed > 0.2 ? 0.06 : 0, 0, 0);
    vrm.update(dt);
  }

  /**
   * Two-bone IK in body space: aims the upper arm and bends the elbow so the fist lands on
   * `target`, with the elbow pointing out and down (`side` = +1 for the character's left).
   */
  /** Sit the hat holder on the built-in head, sized to it. */
  private fitHat(head: { y: number; z: number; s: number }) {
    this.hat.position.set(0, head.y, 0.005 + head.z);
    this.hat.scale.setScalar(head.s);
  }

  private reach(limb: Limb, body: THREE.Vector3, side: number) {
    const target = body.divideScalar(this.avScale); // into the scaled figure's own space
    const L1 = 0.29, L2 = 0.285;
    const sh = limb.root.position;
    const d = target.clone().sub(sh);
    const dist = clamp(d.length(), 0.15, L1 + L2 - 0.005);
    const dn = d.normalize();
    const a = Math.acos(clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1));
    const pole = V3(side, -1.2, -0.4);
    const perp = pole.sub(dn.clone().multiplyScalar(pole.dot(dn))).normalize();
    const elbow = sh.clone().addScaledVector(dn, L1 * Math.cos(a)).addScaledVector(perp, L1 * Math.sin(a));
    const u = elbow.clone().sub(sh).normalize();
    const f = target.clone().sub(elbow).normalize();
    // arm hangs along local -y and the elbow bends toward local +z: build that basis
    const y = u.clone().negate();
    const z = f.clone().sub(u.clone().multiplyScalar(f.dot(u)));
    if (z.lengthSq() < 1e-6) z.set(0, 0, 1);
    z.normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    limb.root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    limb.joint.rotation.set(-Math.acos(clamp(u.dot(f), -1, 1)), 0, 0);
  }

  /** Wear a hat by id, or none when null. Rebuilds the model only when the hat changes. */
  setHat(id: string | null) {
    this.hat.visible = id !== null;
    if (id === null || id === this.hatId) return;
    this.hatId = id;
    for (const c of [...this.hat.children]) {
      this.hat.remove(c);
      c.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }
    this.hat.add(hatModel(id));
  }

  /** Fit a rod finish by id (data/rodSkins.ts). Looks only: the rod tier decides how it fishes. */
  setRodSkin(id: string) {
    const skin = ROD_SKIN_BY_ID[id] ?? ROD_SKINS[0];
    if (skin.id === this.rodSkin) return;
    this.rodSkin = skin.id;
    const rk = new Kit();
    rk.cyl(0.03, 0.035, 0.5, skin.handle, { rx: Math.PI / 2 }, 8);
    rk.cyl(0.055, 0.055, 0.07, skin.reel, { y: -0.06, z: 0.08, rz: Math.PI / 2 }, 12);
    rk.cyl(0.02, 0.028, 1.6, skin.blank, { z: 1.0, rx: Math.PI / 2 }, 8);
    const tk = new Kit();
    tk.cyl(0.009, 0.02, 1.4, skin.tip, { z: 0.7, rx: Math.PI / 2 }, 6);
    if (skin.glow) tk.sphere(0.022, skin.glow, { z: 1.4 }, 8, 6, true);
    const swap = (parent: THREE.Object3D, old: THREE.Object3D | null, next: THREE.Object3D) => {
      if (old) {
        parent.remove(old);
        old.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      }
      next.traverse((o) => (o as THREE.Mesh).isMesh && (o.castShadow = true));
      parent.add(next);
      return next;
    };
    this.rodBody = swap(this.rodPivot, this.rodBody, rk.build());
    this.rodTipBody = swap(this.rodTipPivot, this.rodTipBody, tk.build());
  }

  /** Dress the built-in body as another character (a custom VRM / glTF model stays as it is). */
  setLook(look: Look) {
    if (this.vrm || this.mixer) return;
    this.body.remove(this.avatar);
    this.avatar.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    const av = buildAvatar(look);
    this.avatar = av.body;
    this.avScale = av.scale;
    this.fitHat(av.head);
    this.legs = av.legs;
    this.arms = av.arms;
    this.body.add(this.avatar);
  }

  get position() {
    return this.group.position;
  }
  get moving() {
    return this.path.length > 0 || this.input.lengthSq() > 0;
  }

  tipWorld(out = new THREE.Vector3()) {
    this.group.updateMatrixWorld(true);
    return this.tip.getWorldPosition(out);
  }

  /** Facing as a world direction (the player may be standing on a ship's deck). */
  facingDir(out = new THREE.Vector3()) {
    const yaw = this.worldYaw();
    return out.set(Math.sin(yaw), 0, Math.cos(yaw));
  }

  /** Where the player is in the world. `position` is relative to whatever they stand on: the
   *  scene, or a ship's deck when they are aboard. */
  worldPos(out = new THREE.Vector3()) {
    this.group.updateMatrixWorld(true);
    return this.group.getWorldPosition(out);
  }
  /** Facing as a world yaw (0 = +z). */
  worldYaw() {
    const p = this.group.parent;
    if (!p) return this.facing;
    const e = new THREE.Euler().setFromQuaternion(p.getWorldQuaternion(new THREE.Quaternion()), 'YXZ');
    return this.facing + e.y;
  }
  /** Turn toward a world yaw, wherever the player is standing. */
  faceWorld(yaw: number, snap = false) {
    this.face(yaw - (this.worldYaw() - this.facing), snap);
  }

  lookAt(x: number, z: number) {
    this.goalFacing = Math.atan2(x - this.position.x, z - this.position.z);
  }

  /** Turn toward a yaw (0 = +z); `snap` skips the smooth turn (e.g. facing a cast). */
  face(yaw: number, snap = false) {
    this.goalFacing = yaw;
    if (snap) this.facing = yaw;
  }

  walk(path: THREE.Vector3[], onArrive?: () => void) {
    this.path = path.map((p) => p.clone());
    this.onArrive = onArrive ?? null;
    if (!this.path.length) this.arrive();
  }

  stop() {
    this.path = [];
    this.onArrive = null;
  }

  /** One chop: wind up over the shoulder, then bring the axe down. */
  swing() {
    this.axeOut = true;
    this.swingT = 0;
  }

  private arrive() {
    const cb = this.onArrive;
    this.onArrive = null;
    cb?.();
  }

  /** `walkable(x, z)` says whether the body may stand at a point. */
  update(dt: number, walkable: (x: number, z: number) => boolean, heightAt: (x: number, z: number) => number = () => DECK_Y) {
    this.t += dt;
    const pos = this.group.position;
    const vel = new THREE.Vector3();
    const SPEED = 3.6;
    if (this.input.lengthSq() > 0) {
      this.path = [];
      this.onArrive = null;
      vel.set(this.input.x, 0, this.input.y).normalize().multiplyScalar(SPEED);
    } else if (this.path.length) {
      const next = this.path[0];
      const d = Math.hypot(next.x - pos.x, next.z - pos.z);
      if (d < 0.12) {
        this.path.shift();
        if (!this.path.length) this.arrive();
      } else vel.set(next.x - pos.x, 0, next.z - pos.z).multiplyScalar(Math.min(SPEED, d * 8) / d);
    }
    if (vel.lengthSq() > 0) {
      const nx = pos.x + vel.x * dt, nz = pos.z + vel.z * dt;
      if (walkable(nx, nz)) (pos.x = nx), (pos.z = nz);
      else if (walkable(nx, pos.z)) pos.x = nx;
      else if (walkable(pos.x, nz)) pos.z = nz;
      else if (this.path.length) {
        // blocked: skip this waypoint, and if it was the last one, still finish the errand from here
        this.path.shift();
        if (!this.path.length) this.arrive();
      }
      this.goalFacing = Math.atan2(vel.x, vel.z);
    }
    pos.y = heightAt(pos.x, pos.z);
    this.speed += (vel.length() - this.speed) * damp(12, dt);

    let dy = this.goalFacing - this.facing;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.facing += dy * damp(12, dt);
    this.group.rotation.y = this.facing;

    // walk cycle: hips swing, knees bend on the forward swing, arms counter-swing
    const walking = this.speed > 0.2;
    this.walkPhase += dt * (walking ? this.speed * 3.0 : 0);
    const amp = walking ? Math.min(0.7, this.speed * 0.2) : 0;
    if (this.mixer) this.animateGlb(dt, walking);
    if (this.vrm) {
      const ph = (i: number) => this.walkPhase + i * Math.PI;
      this.poseVrm(dt, (i) => Math.sin(ph(i)) * amp, (i) => Math.max(0, Math.cos(ph(i))) * amp * 1.3);
    }
    this.legs.forEach((l, i) => {
      const ph = this.walkPhase + i * Math.PI;
      l.root.rotation.x = Math.sin(ph) * amp;
      l.joint.rotation.x = Math.max(0, Math.cos(ph)) * amp * 1.3;
    });
    this.rodPivot.visible = this.fishing;
    this.axePivot.visible = this.axeOut && !this.fishing;
    if (this.axeOut) {
      // ready → wind up behind the head → strike forward and down → recover
      let a = -0.35;
      if (this.swingT >= 0) {
        const t = (this.swingT += dt);
        a = t < 0.28 ? lerp(-0.35, -2.0, Math.sin((t / 0.28) * Math.PI / 2))
          : t < 0.4 ? lerp(-2.0, 1.25, ((t - 0.28) / 0.12) ** 2)
            : t < 0.62 ? lerp(1.25, -0.35, (t - 0.4) / 0.22) : -0.35;
        if (t >= 0.62) this.swingT = -1;
      }
      this.axePivot.rotation.set(a, 0, 0);
    }
    this.rodPivot.rotation.set(this.rodPitch + Math.sin(this.t * 1.1) * 0.015, this.rodYaw, 0, 'YXZ');
    if (this.axeOut && !this.fishing) {
      this.axePivot.updateMatrix();
      this.reach(this.arms[1], V3(0, 0.0, 0).applyMatrix4(this.axePivot.matrix), 1);
      this.reach(this.arms[0], V3(0, 0.2, 0).applyMatrix4(this.axePivot.matrix), -1);
    } else if (this.fishing) {
      // both fists on the grip: rear hand by the reel, front hand up the handle
      this.rodPivot.updateMatrix();
      const rear = V3(0, 0, -0.12).applyMatrix4(this.rodPivot.matrix);
      const front = V3(0, 0, 0.2).applyMatrix4(this.rodPivot.matrix);
      this.reach(this.arms[1], rear, 1);
      this.reach(this.arms[0], front, -1);
      if (!walking) this.legs.forEach((l, i) => ((l.root.rotation.z = (i ? 0.09 : -0.09)), (l.joint.rotation.x = 0.12)));
    } else {
      this.arms.forEach((a, i) => {
        const sw = Math.sin(this.walkPhase + i * Math.PI) * amp * 0.9;
        a.root.rotation.set(-sw, 0, (i ? 1 : -1) * 0.1);
        a.joint.rotation.x = -0.25 - Math.max(0, -sw) * 0.6;
      });
    }
    this.body.position.y = walking ? Math.abs(Math.sin(this.walkPhase)) * 0.05 : Math.sin(this.t * 1.8) * 0.008;
    this.body.rotation.x = walking ? 0.06 : 0; // slouchy forward lean
    if (!this.fishing || walking) this.legs.forEach((l) => (l.root.rotation.z = 0));
    this.rodTipPivot.rotation.x = this.bend * 0.5;
    this.tip.position.set(0, -Math.sin(this.bend * 0.35) * 1.4, Math.cos(this.bend * 0.35) * 1.4);
    this.rodTipBody!.rotation.x = this.bend * 0.35;
  }
}
