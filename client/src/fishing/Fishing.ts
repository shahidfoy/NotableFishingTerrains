// Fishing loop: cast -> wait -> nibbles -> bite (strike window) -> tension fight -> catch.
// Species is rolled on strike; in Phase 2 the server rolls it (seeded per cast) to stop cheating.

import * as THREE from 'three';
import { HOOK_SPEED, RARITY_LUCK, ROD_RANGE, SPECIES, Species } from '../data/content';
import { Store } from '../state/Store';
import { haptic } from '../telegram';
import { clamp, damp, lerp } from '../util/math';
import { Particles, Ripples } from '../world/Effects';
import { waterDepth } from '../world/Terrain';
import type { Player } from '../player/Player';
import { FishSchool, fishGeometry, swimmable } from './FishSchool';

type Phase = 'idle' | 'windup' | 'casting' | 'waiting' | 'nibble' | 'bite' | 'fight' | 'landing' | 'reelback' | 'haul';

export interface CatchInfo { species: Species; size: number; value: number }
export interface FightView { tension: number; progress: number; surge: boolean }
export interface FishingHooks {
  hint(text: string, tone?: 'info' | 'alert' | 'good' | 'bad'): void;
  action(label: string | null): void;
  fight(view: FightView | null): void;
  caught(info: CatchInfo): void;
  /** Debris hooking: move the hooked item, then collect it. */
  haulMove?(pos: THREE.Vector3): void;
  hauled?(): void;
}

class Line {
  mesh: THREE.Mesh;
  private pos: Float32Array;
  constructor(private n = 28) {
    this.pos = new Float32Array(n * 2 * 3);
    const idx: number[] = [];
    for (let i = 0; i < n - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#23302e', side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
  update(a: THREE.Vector3, b: THREE.Vector3, sag: number, cam: THREE.Vector3, width = 0.035) {
    const p = new THREE.Vector3(), prev = new THREE.Vector3(), next = new THREE.Vector3(), tan = new THREE.Vector3(), side = new THREE.Vector3(), view = new THREE.Vector3();
    const at = (t: number, out: THREE.Vector3) => {
      out.lerpVectors(a, b, t);
      out.y -= sag * 4 * t * (1 - t);
      if (t < 0.97) out.y = Math.max(out.y, Math.min(b.y, 0.02) + 0.02);
      return out;
    };
    for (let i = 0; i < this.n; i++) {
      const t = i / (this.n - 1);
      at(t, p);
      at(Math.max(0, t - 0.02), prev);
      at(Math.min(1, t + 0.02), next);
      tan.subVectors(next, prev).normalize();
      view.subVectors(cam, p).normalize();
      side.crossVectors(tan, view).normalize().multiplyScalar(width / 2);
      this.pos.set([p.x + side.x, p.y + side.y, p.z + side.z, p.x - side.x, p.y - side.y, p.z - side.z], i * 6);
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
  }
}

function makeBobber() {
  const g = new THREE.Group();
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#e0392f', roughness: 0.5 }));
  const bot = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#f4f1ea', roughness: 0.5 }));
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 5), new THREE.MeshStandardMaterial({ color: '#e0392f' }));
  stick.position.y = 0.2;
  g.add(top, bot, stick);
  g.traverse((o) => (o.castShadow = true));
  return g;
}

export class Fishing {
  phase: Phase = 'idle';
  enabled = true;
  private bobber = makeBobber();
  private line = new Line();
  private hooked: THREE.Mesh;
  private hookedMat = new THREE.MeshStandardMaterial({ color: '#888', roughness: 0.5, transparent: true, opacity: 0.85 });
  private hookedSwim = swimmable(this.hookedMat);
  private bobPos = new THREE.Vector3();
  private castFrom = new THREE.Vector3();
  private castTo = new THREE.Vector3();
  private reelEnd = new THREE.Vector3();
  private hauling = false;
  private timer = 0;
  private t = 0;
  private nibbles = 0;
  private dip = 0;
  private biter = -1;
  private catch: CatchInfo | null = null;
  private fightF = 1;
  private tension = 0;
  private progress = 0;
  private surge = false;
  private surgeTimer = 0;
  private reeling = false;
  private lateral = 0;
  private landT = 0;
  private landFrom = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private store: Store,
    private fisher: Player,
    private school: FishSchool,
    private particles: Particles,
    private ripples: Ripples,
    private hooks: FishingHooks,
    private camera: THREE.Camera,
    private isDeck: (x: number, z: number) => boolean,
  ) {
    this.hooked = new THREE.Mesh(fishGeometry(), this.hookedMat);
    this.hooked.visible = false;
    this.hooked.renderOrder = 1;
    this.bobber.visible = false;
    this.line.mesh.visible = false;
    scene.add(this.bobber, this.line.mesh, this.hooked);
    this.idleHint();
  }

  get busy() {
    return this.phase === 'fight' || this.phase === 'landing' || this.phase === 'haul' || this.phase === 'bite';
  }
  get range() {
    return ROD_RANGE[this.store.data.rod - 1];
  }

  private idleHint() {
    this.hooks.hint(this.store.data.cooler.length >= this.store.coolerCap ? 'Cooler is full — sell your catch!' : 'Tap the water to cast');
    this.hooks.action(null);
  }

  // ------------------------------------------------------------------ input
  /** Tap on the water (world point on y=0). */
  tap(point: THREE.Vector3, haul = false): boolean {
    if (!this.enabled || this.phase !== 'idle') return false;
    const origin = this.fisher.position;
    const dir = new THREE.Vector3(point.x - origin.x, 0, point.z - origin.z);
    const facing = this.fisher.facing;
    let rel = Math.atan2(dir.x, dir.z) - facing;
    rel = clamp(Math.atan2(Math.sin(rel), Math.cos(rel)), -1.1, 1.1);
    const ang = facing + rel;
    const dist = clamp(dir.length(), 3, this.range);
    const target = new THREE.Vector3(origin.x + Math.sin(ang) * dist, 0, origin.z + Math.cos(ang) * dist);
    if (this.isDeck(target.x, target.z)) {
      this.hooks.hint('Cast over open water', 'bad');
      return false;
    }
    if (!haul && waterDepth(target.x, target.z) < 0.5) {
      this.hooks.hint('Too shallow there — cast into deeper water', 'bad');
      return false;
    }
    this.castTo.copy(target);
    this.reelEnd.copy(origin).addScaledVector(this.fisher.facingDir(), 1.4).setY(0);
    this.fisher.fishing = true;
    this.fisher.rodYaw = rel * 0.6;
    this.hauling = haul;
    this.phase = 'windup';
    this.timer = 0.28;
    this.hooks.hint('');
    this.store.setTip(1);
    return true;
  }

  pointerDown() {
    if (!this.enabled) return;
    if (this.phase === 'bite') this.strike();
    else if (this.phase === 'nibble') this.spook();
    else if (this.phase === 'fight') this.reeling = true;
  }
  pointerUp() {
    this.reeling = false;
  }
  /** Contextual button: strike / reel in. */
  actionDown() {
    if (this.phase === 'waiting' || this.phase === 'nibble') this.reelIn();
    else this.pointerDown();
  }

  reelIn() {
    if (this.phase === 'fight' || this.phase === 'landing' || this.phase === 'idle' || this.phase === 'haul') return;
    this.releaseBiter();
    this.phase = 'reelback';
    this.timer = 0.5;
    this.hooks.action(null);
    this.hooks.hint('');
  }

  // ------------------------------------------------------------------ phases
  private land() {
    if (this.hauling) {
      this.phase = 'haul';
      this.timer = 0;
      this.castFrom.copy(this.bobPos);
      this.particles.splash(this.bobPos.x, this.bobPos.z, 8, 0.5);
      this.hooks.hint('Hooked it! Hauling in…', 'good');
      this.hooks.action(null);
      return;
    }
    this.phase = 'waiting';
    const baitF = 1 - 0.1 * (this.store.data.bait - 1);
    this.timer = (2.5 + Math.random() * 5) * baitF;
    this.particles.splash(this.bobPos.x, this.bobPos.z, 10, 0.6);
    this.ripples.spawn(this.bobPos.x, this.bobPos.z, 1.6, 1.2);
    this.biter = this.school.attract(this.bobPos);
    this.hooks.hint('Wait for a bite…');
    this.hooks.action('Reel in');
  }

  private startNibbles() {
    this.phase = 'nibble';
    this.nibbles = 1 + Math.floor(Math.random() * 3);
    this.timer = 0.2;
  }

  private startBite() {
    this.phase = 'bite';
    this.timer = 0.85 + 0.05 * this.store.data.rod;
    this.dip = 1;
    this.particles.splash(this.bobPos.x, this.bobPos.z, 12, 0.7);
    this.ripples.spawn(this.bobPos.x, this.bobPos.z, 2.2, 0.9, 0.9);
    haptic.impact('heavy');
    this.hooks.hint('Strike! Tap now!', 'alert');
    this.hooks.action('Strike!');
  }

  private spook() {
    this.hooks.hint('Too early — the fish got spooked!', 'bad');
    haptic.notify('warning');
    this.releaseBiter();
    this.phase = 'waiting';
    this.timer = 3 + Math.random() * 4;
    setTimeout(() => this.phase === 'waiting' && this.hooks.hint('Wait for a bite…'), 1400);
    this.biter = -1;
    setTimeout(() => {
      if (this.phase === 'waiting' && this.biter < 0) this.biter = this.school.attract(this.bobPos);
    }, 1500);
  }

  private releaseBiter() {
    if (this.biter >= 0) this.school.flee(this.biter, this.bobPos);
    this.biter = -1;
  }

  private rollSpecies(): CatchInfo {
    const depth = waterDepth(this.bobPos.x, this.bobPos.z);
    const luck = this.store.luck;
    const opts = SPECIES.filter((s) => depth >= s.minDepth);
    const pool = opts.length ? opts : [SPECIES[0]];
    const w = pool.map((s) => s.weight * (1 + luck * RARITY_LUCK[s.rarity]));
    let r = Math.random() * w.reduce((a, b) => a + b, 0);
    let species = pool[0];
    for (let i = 0; i < pool.length; i++) if ((r -= w[i]) <= 0) { species = pool[i]; break; }
    const [a, b] = species.size;
    const k = Math.pow(Math.random(), 1.6);
    const size = a + (b - a) * k;
    return { species, size, value: species.price * (0.7 + 0.8 * k) };
  }

  private strike() {
    this.catch = this.rollSpecies();
    const { species, size } = this.catch;
    const k = (size - species.size[0]) / (species.size[1] - species.size[0]);
    this.fightF = species.fight * (0.85 + 0.4 * k);
    this.phase = 'fight';
    this.tension = 0.15;
    this.progress = 0;
    this.surge = false;
    this.surgeTimer = 1 + Math.random();
    this.reeling = true;
    this.castFrom.copy(this.bobPos);
    if (this.biter >= 0) this.school.hide(this.biter);
    this.hookedMat.color.set(species.color);
    this.hooked.scale.setScalar(Math.max(0.5, size / 55));
    this.hooked.visible = true;
    haptic.impact('medium');
    this.hooks.hint('Hold to reel — let go when it pulls!', 'info');
    this.hooks.action('Hold to reel');
  }

  private endFight(won: boolean, msg?: string) {
    this.hooks.fight(null);
    this.reeling = false;
    this.fisher.bend = 0;
    if (won) {
      this.phase = 'landing';
      this.landT = 0;
      this.landFrom.copy(this.hooked.position);
      this.particles.splash(this.hooked.position.x, this.hooked.position.z, 20, 1);
      haptic.notify('success');
      this.hooks.action(null);
      this.hooks.hint('');
    } else {
      this.hooked.visible = false;
      if (this.biter >= 0) this.school.respawn(this.biter);
      this.biter = -1;
      this.phase = 'reelback';
      this.timer = 0.6;
      haptic.notify('error');
      this.hooks.hint(msg ?? 'It got away…', 'bad');
      this.hooks.action(null);
    }
  }

  // ------------------------------------------------------------------ update
  update(dt: number) {
    this.t += dt;
    const tip = this.fisher.tipWorld();
    let showLine = this.phase !== 'idle' && this.phase !== 'windup';
    let sag = 0.6;

    switch (this.phase) {
      case 'idle':
        this.fisher.rodPitch = lerp(this.fisher.rodPitch, -0.55, damp(4, dt));
        this.fisher.rodYaw = lerp(this.fisher.rodYaw, 0, damp(2, dt));
        this.bobber.visible = false;
        break;
      case 'windup':
        this.fisher.rodPitch = lerp(this.fisher.rodPitch, -1.45, damp(14, dt));
        if ((this.timer -= dt) <= 0) {
          this.phase = 'casting';
          this.timer = 0;
          this.castFrom.copy(tip);
          this.bobber.visible = true;
          haptic.impact('light');
        }
        break;
      case 'casting': {
        this.fisher.rodPitch = lerp(this.fisher.rodPitch, -0.35, damp(10, dt));
        this.timer += dt / 0.75;
        const k = Math.min(1, this.timer);
        this.bobPos.lerpVectors(this.castFrom, this.castTo, k);
        this.bobPos.y = lerp(this.castFrom.y, 0, k) + Math.sin(Math.PI * k) * 3.2;
        sag = 0.1;
        if (k >= 1) this.land();
        break;
      }
      case 'waiting':
      case 'nibble': {
        this.fisher.rodPitch = lerp(this.fisher.rodPitch, -0.45, damp(3, dt));
        this.timer -= dt;
        if (this.phase === 'waiting' && this.timer <= 0) this.startNibbles();
        if (this.phase === 'nibble' && this.timer <= 0) {
          if (this.nibbles-- > 0) {
            this.dip = 0.45;
            this.ripples.spawn(this.bobPos.x, this.bobPos.z, 0.9, 0.7, 0.6);
            haptic.impact('light');
            this.timer = 0.6 + Math.random() * 0.7;
          } else this.startBite();
        }
        this.bobPos.y = Math.sin(this.t * 2.2) * 0.03 - this.dip * 0.14;
        if (Math.random() < dt * 0.6) this.ripples.spawn(this.bobPos.x, this.bobPos.z, 0.7, 1.4, 0.35);
        break;
      }
      case 'bite':
        this.bobPos.y = -0.16 + Math.sin(this.t * 30) * 0.03;
        this.dip = 1;
        if ((this.timer -= dt) <= 0) {
          this.hooks.hint('Missed it! Wait for another bite…', 'bad');
          this.releaseBiter();
          this.phase = 'waiting';
          this.timer = 2 + Math.random() * 4;
          this.hooks.action('Reel in');
          setTimeout(() => {
            if (this.phase === 'waiting' && this.biter < 0) this.biter = this.school.attract(this.bobPos);
          }, 1200);
        }
        break;
      case 'fight':
        sag = 0.05;
        this.updateFight(dt, tip);
        break;
      case 'landing': {
        this.landT += dt / 0.7;
        const k = Math.min(1, this.landT);
        const to = tip.clone().add(new THREE.Vector3(0, -0.8, -0.3));
        this.hooked.position.lerpVectors(this.landFrom, to, k);
        this.hooked.position.y += Math.sin(Math.PI * k) * 2.2;
        this.hooked.rotation.set(Math.sin(this.t * 25) * 0.4, this.t * 6, Math.PI / 2);
        this.bobPos.copy(this.hooked.position);
        this.fisher.rodPitch = lerp(this.fisher.rodPitch, -1.2, damp(6, dt));
        sag = 0;
        if (k >= 1) {
          this.hooked.visible = false;
          this.phase = 'idle';
          if (this.biter >= 0) this.school.respawn(this.biter);
          this.biter = -1;
          if (this.catch) this.hooks.caught(this.catch);
          this.catch = null;
          this.fisher.fishing = false;
          this.idleHint();
        }
        break;
      }
      case 'haul': {
        this.timer += (dt * HOOK_SPEED[this.store.data.hook - 1]) / 1.3;
        const k = Math.min(1, this.timer);
        this.bobPos.lerpVectors(this.castFrom, this.reelEnd, k * k * (3 - 2 * k));
        this.bobPos.y = Math.sin(this.t * 10) * 0.03;
        this.fisher.rodPitch = lerp(this.fisher.rodPitch, -0.9, damp(5, dt));
        this.fisher.bend = 0.4;
        this.hooks.haulMove?.(this.bobPos);
        if (Math.random() < dt * 8) this.particles.emit({ x: this.bobPos.x, y: 0.05, z: this.bobPos.z, vx: (Math.random() - 0.5), vz: (Math.random() - 0.5), life: 1, size: 0.4, grow: 0.4, alpha: 0.6 });
        sag = 0.05;
        if (k >= 1) {
          this.fisher.bend = 0;
          this.hauling = false;
          this.hooks.hauled?.();
          this.phase = 'reelback';
          this.timer = 0.3;
        }
        break;
      }
      case 'reelback': {
        this.timer -= dt;
        this.bobPos.lerp(tip, damp(7, dt));
        sag = 0.1;
        if (this.timer <= 0) {
          this.phase = 'idle';
          this.bobber.visible = false;
          showLine = false;
          this.fisher.fishing = false;
          this.idleHint();
        }
        break;
      }
    }
    this.dip = Math.max(0, this.dip - dt * 2.5);
    this.bobber.position.copy(this.bobPos);
    this.line.mesh.visible = showLine;
    if (showLine) this.line.update(tip, this.bobPos, sag, (this.camera as THREE.PerspectiveCamera).position);
  }

  private updateFight(dt: number, tip: THREE.Vector3) {
    const rod = this.store.data.rod;
    const lineStrength = 1 + 0.22 * (rod - 1);
    const reelSpeed = (0.13 * (1 + 0.15 * (rod - 1))) / this.fightF;

    this.surgeTimer -= dt;
    if (this.surgeTimer <= 0) {
      this.surge = !this.surge;
      this.surgeTimer = this.surge ? 0.6 + Math.random() * 0.9 * this.fightF : 0.9 + Math.random() * 1.8 / this.fightF;
      if (this.surge) {
        this.lateral = (Math.random() < 0.5 ? -1 : 1) * (0.8 + Math.random());
        haptic.impact('rigid');
        this.hooks.hint('It’s pulling — let go!', 'alert');
      } else this.hooks.hint('Reel! Hold down', 'info');
    }
    if (this.reeling) {
      this.tension += ((0.28 + (this.surge ? 1.25 : 0)) * Math.pow(this.fightF, 0.6) / lineStrength) * dt;
      this.progress += reelSpeed * (this.surge ? 0.25 : 1) * dt;
    } else {
      this.tension -= 0.6 * dt;
      this.progress -= 0.05 * this.fightF * (this.surge ? 1.6 : 0.5) * dt;
    }
    this.tension = clamp(this.tension, 0, 1.2);
    this.progress = clamp(this.progress, 0, 1);
    this.hooks.fight({ tension: this.tension, progress: this.progress, surge: this.surge });
    this.fisher.bend = 0.3 + this.tension * 0.9;
    this.fisher.rodPitch = lerp(this.fisher.rodPitch, -0.75 - this.progress * 0.4, damp(5, dt));

    // fish drags the bobber sideways during surges, reeling pulls it home
    const base = new THREE.Vector3().lerpVectors(this.castFrom, this.reelEnd, this.progress);
    const side = new THREE.Vector3(this.castFrom.z - this.reelEnd.z, 0, this.reelEnd.x - this.castFrom.x).normalize();
    const sway = Math.sin(this.t * 1.7) * 0.6 + (this.surge ? this.lateral * 1.2 : 0);
    this.bobPos.lerp(base.addScaledVector(side, sway), damp(3, dt));
    this.bobPos.y = -0.08 + Math.sin(this.t * 12) * 0.04;
    this.hooked.position.set(this.bobPos.x, -0.35, this.bobPos.z);
    const toTip = Math.atan2(this.bobPos.x - tip.x, this.bobPos.z - tip.z);
    this.hooked.rotation.set(0, toTip + Math.sin(this.t * (this.surge ? 11 : 4)) * (this.surge ? 0.35 : 0.12), 0);
    // thrash hard during surges, steady tail beat while being reeled
    const sw = this.hookedSwim.value;
    sw.x += dt * (this.surge ? 24 : 12);
    sw.y = this.surge ? 0.2 : 0.11;
    sw.z = 0;
    {
      const o = this.fisher.position;
      let rel = Math.atan2(this.bobPos.x - o.x, this.bobPos.z - o.z) - this.fisher.facing;
      rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      this.fisher.rodYaw = lerp(this.fisher.rodYaw, clamp(rel, -1.2, 1.2) * 0.6, damp(4, dt));
    }
    if (this.surge && Math.random() < dt * 14) this.particles.splash(this.bobPos.x + (Math.random() - 0.5) * 0.6, this.bobPos.z + (Math.random() - 0.5) * 0.6, 3, 0.8);
    if (Math.random() < dt * 3) this.ripples.spawn(this.bobPos.x, this.bobPos.z, 1.2, 0.8, 0.5);

    if (this.tension >= 1) this.endFight(false, 'Snap! The line broke…');
    else if (this.progress >= 1) this.endFight(true);
  }
}
