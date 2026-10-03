// Your ship. At home it lies moored alongside the base by the boathouse; in Sail mode you take it
// out on the open ocean. Tap the water (or hold WASD) to sail; it steers around islands, reefs and
// the base on its own by feeling ahead for shallow water. Drop anchor to fish, run it up to a beach
// to go ashore, and Autopilot brings it straight home. The player walks its deck (see Game): the
// deck is the ship model's local space, so they ride along with every roll and turn.

import * as THREE from 'three';
import { DECK, ShipLayout, ShipLook, ShipModel, buildShip, deckClear, hullHalf } from '../city/shipModels';
import { SEA_BOUND } from '../data/content';
import { shipSpeed } from '../data/ships';
import { clamp, damp } from '../util/math';
import { Particles, Ripples } from './Effects';
import { islandGround } from './islandField';
import { disposeGroup } from './Kit';
import { groundHeight } from './Terrain';

/** At the helm (sailing), anchored (fishing), or ashore (walking an island). */
export type Helm = 'helm' | 'anchored' | 'ashore';

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Shallower than this and the hull scrapes bottom. */
const KEEL = -1.2;

export class Voyage {
  group = new THREE.Group();
  /** Out at sea (false: moored at home). */
  active = false;
  state: Helm = 'helm';
  pos = new THREE.Vector3();
  /** Yaw: forward is (sin, cos), like the player. */
  heading = 0;
  speed = 0;
  target: THREE.Vector3 | null = null;
  autopilot = false;
  /** Where the ship is moored, just off the boathouse; autopilot brings it back here. */
  home = new THREE.Vector3();
  homeHeading = 0;
  /** Keyboard steering (world x/z). */
  steer = new THREE.Vector2();
  /** Where the player stepped onto the beach, to walk back to. */
  landing: THREE.Vector3 | null = null;
  onArrive?: () => void;
  onHome?: () => void;
  model: ShipModel | null = null;
  private lookKey = '';
  private hull = 1;
  private engine = 0;
  private wakeT = 0;
  private smokeT = 0;
  private avoid = 1;
  private turn = 0;
  private t = 0;

  /** `baseRadius` keeps the ship clear of the pillars and dock. */
  constructor(private particles: Particles, private ripples: Ripples, private baseRadius: () => number) {}

  get layout(): ShipLayout {
    return this.model!.layout;
  }
  /** The ship's own space: +x the bow, the deck at y = DECK. The player walks in here. */
  get deck(): THREE.Group {
    return this.model!.group;
  }
  get maxSpeed() {
    return shipSpeed(this.hull, this.engine);
  }
  get distHome() {
    return Math.hypot(this.pos.x - this.home.x, this.pos.z - this.home.z);
  }

  /** Build (or rebuild) the ship for a look. Returns true when the model was replaced. */
  setLook(look: ShipLook) {
    const { hull, engine, sonar, hold, paint, trim, sail, flag, figure } = look;
    const key = JSON.stringify([hull, engine, sonar, hold, paint, trim, sail, flag, figure]);
    if (key === this.lookKey) return false;
    this.lookKey = key;
    if (this.model) {
      this.group.remove(this.model.group);
      disposeGroup(this.model.group);
    }
    this.model = buildShip(look);
    this.hull = look.hull;
    this.engine = look.engine;
    this.group.add(this.model.group);
    this.place(0);
    return true;
  }

  /** Tie up at home. */
  moor(home: THREE.Vector3, heading: number) {
    this.home.copy(home).setY(0);
    this.homeHeading = heading;
    this.active = false;
    this.pos.copy(this.home);
    this.heading = heading;
    this.speed = 0;
    this.state = 'helm';
    this.target = null;
    this.autopilot = false;
    this.landing = null;
    this.place(0);
  }

  /** Cast off. */
  sail() {
    this.active = true;
    this.state = 'helm';
  }

  setCourse(p: THREE.Vector3) {
    this.target = p.clone().setY(0);
    this.autopilot = false;
    this.state = 'helm';
  }

  /** World point -> ship-local (deck) coordinates. */
  toLocal(p: THREE.Vector3, out = new THREE.Vector3()) {
    this.deck.updateMatrixWorld(true);
    return this.deck.worldToLocal(out.copy(p));
  }
  toWorld(p: THREE.Vector3, out = new THREE.Vector3()) {
    this.deck.updateMatrixWorld(true);
    return this.deck.localToWorld(out.copy(p));
  }
  /** World height of the deck you walk on. */
  get deckY() {
    return this.deck.position.y + DECK;
  }
  /** Is a world point over the hull (so nobody casts onto their own deck)? */
  onDeck(x: number, z: number) {
    if (!this.model) return false;
    const dx = x - this.pos.x, dz = z - this.pos.z;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const lx = dx * fx + dz * fz, lz = dx * fz - dz * fx;
    return Math.abs(lz) < hullHalf(this.layout.L + 0.6, this.layout.W + 0.6, lx);
  }
  /** Can the player stand at this deck point? */
  walkable = (x: number, z: number) => !!this.model && deckClear(this.layout, x, z);

  /** Can't sail here: land, reef, the base, or past the storm wall (the last two only stop you
   *  heading further in or out, so you can never be pinned in place). */
  blocked(x: number, z: number) {
    const r = Math.hypot(x, z), here = Math.hypot(this.pos.x, this.pos.z);
    return groundHeight(x, z) > KEEL || r < Math.min(this.baseRadius(), here - 0.5) || r > Math.max(SEA_BOUND, here + 0.5);
  }

  /** Is the water ahead clear along `angle`, out to `range` metres (for the whole beam)? */
  private clear(angle: number, range: number) {
    const fx = Math.sin(angle), fz = Math.cos(angle);
    const half = this.model ? this.layout.W * 0.45 : 1;
    for (const d of [4, 8, 13, 19, 26, 34]) {
      if (d > range) break;
      const x = this.pos.x + fx * d, z = this.pos.z + fz * d;
      if (this.blocked(x, z) || this.blocked(x + fz * half, z - fx * half) || this.blocked(x - fz * half, z + fx * half)) return false;
    }
    return true;
  }

  /** Heading to steer for `want`: straight if clear, else the nearest clear bearing (sticking to
   *  one side so the ship doesn't dither in front of an island). */
  private route(want: number, dist: number) {
    if (this.clear(want, dist + 2)) return want;
    for (const o of [0.35, 0.7, 1.05, 1.4, 1.9, 2.5]) {
      for (const side of [this.avoid, -this.avoid]) {
        if (this.clear(want + o * side, Math.min(dist + 2, 20))) {
          this.avoid = side;
          return want + o * side;
        }
      }
    }
    return this.heading + Math.PI * 0.5 * this.avoid;
  }

  /** The nearest island beach within a short hop of the hull, for going ashore. */
  nearLand(): THREE.Vector3 | null {
    if (!this.model) return null;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const { L, W } = this.layout;
    let best: THREE.Vector3 | null = null, bd = Infinity;
    for (const along of [L * 0.45, 0, -L * 0.45]) {
      const ox = this.pos.x + fx * along, oz = this.pos.z + fz * along;
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        for (let d = 0.5; d <= W / 2 + 7; d += 0.5) {
          const x = ox + Math.sin(a) * d, z = oz + Math.cos(a) * d;
          if (islandGround(x, z) > 0.35) {
            if (d < bd) (bd = d), (best = new THREE.Vector3(x + Math.sin(a) * 1.2, 0, z + Math.cos(a) * 1.2));
            break;
          }
        }
      }
    }
    if (best) best.y = islandGround(best.x, best.z);
    return best && best.y > 0.3 ? best : null;
  }

  update(dt: number) {
    if (!this.model) return;
    this.t += dt;
    if (!this.active) return this.place(dt);
    let desired: number | null = null;
    let throttle = 0;
    const goal = this.autopilot ? this.home : this.target;
    if (this.state === 'helm') {
      if (this.steer.lengthSq() > 0) {
        this.target = null;
        this.autopilot = false;
        desired = Math.atan2(this.steer.x, this.steer.y);
        throttle = 1;
      } else if (goal) {
        const dx = goal.x - this.pos.x, dz = goal.z - this.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist < (this.autopilot ? 6 : 3)) this.arrive();
        else {
          desired = this.route(Math.atan2(dx, dz), dist);
          throttle = clamp(dist / 18, 0.25, 1);
        }
      }
    }
    const before = this.heading;
    if (desired !== null) {
      const diff = wrap(desired - this.heading);
      // big hulls answer the wheel a little slower
      const rate = (1.4 - this.hull * 0.12) * (0.45 + 0.55 * Math.min(1, this.speed / 4));
      this.heading = wrap(this.heading + clamp(diff, -rate * dt, rate * dt));
      throttle *= Math.max(0.15, Math.cos(diff));
    }
    this.turn += (wrap(this.heading - before) / Math.max(dt, 1e-4) - this.turn) * damp(4, dt);
    const want = throttle * this.maxSpeed;
    const still = this.state !== 'helm';
    this.speed += (want - this.speed) * damp(still ? 3 : want > this.speed ? 0.8 : 1.2, dt);
    if (Math.abs(this.speed) < 0.02 && !want) this.speed = 0;

    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const nx = this.pos.x + fx * this.speed * dt, nz = this.pos.z + fz * this.speed * dt;
    const bow = this.layout.L * 0.5 + 0.3, side = this.layout.W * 0.35;
    const hit = this.speed > 0 && [0, 1, -1].some((s) => this.blocked(nx + fx * (bow - Math.abs(s) * 1.5) + fz * side * s, nz + fz * (bow - Math.abs(s) * 1.5) - fx * side * s));
    if (hit) {
      // ran up on a beach or the base: stop, and count it as arriving if that's where we were going
      this.speed = 0;
      if (goal && Math.hypot(goal.x - this.pos.x, goal.z - this.pos.z) < this.layout.L + 12) this.arrive();
    } else {
      this.pos.x = nx;
      this.pos.z = nz;
    }
    this.place(dt);
  }

  private arrive() {
    const auto = this.autopilot;
    this.target = null;
    this.autopilot = false;
    if (auto) this.onHome?.();
    else this.onArrive?.();
  }

  private place(dt: number) {
    if (!this.model) return;
    const m = this.model.group;
    const t = this.t;
    const sp = this.speed / Math.max(1, this.maxSpeed);
    const size = 1 / (0.6 + this.hull * 0.25); // big hulls roll less
    m.position.set(this.pos.x, this.layout.freeboard - DECK + Math.sin(t * 1.4) * 0.06 * size, this.pos.z);
    // the bow lifts with speed, the hull leans out of turns, and it rocks gently at rest
    m.rotation.set(Math.sin(t * 1.1) * 0.03 * size - clamp(this.turn, -1, 1) * 0.06 * sp, this.heading - Math.PI / 2, Math.sin(t * 0.9) * 0.02 * size + sp * 0.035, 'YXZ');
    for (const s of this.model.spin) s.rotation.y += dt * 1.6;
    for (const f of this.model.flags) {
      const pos = f.mesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const x = f.rest[i * 3];
        pos.setZ(i, Math.sin(x * 5 + t * (6 + sp * 6)) * 0.09 * -x);
      }
      pos.needsUpdate = true;
    }
    if (dt <= 0) return;
    this.smokeT += dt;
    if (this.smokeT > (this.speed > 1 ? 0.12 : 0.5)) {
      this.smokeT = 0;
      for (const p of this.model.smoke) {
        const w = m.localToWorld(p.clone());
        this.particles.emit({ x: w.x, y: w.y, z: w.z, vx: -Math.sin(this.heading) * this.speed * 0.5, vy: 1.2, vz: -Math.cos(this.heading) * this.speed * 0.5, life: 2.2, size: 0.55, grow: 0.9, alpha: 0.5, color: '#d8d6d0' });
      }
    }
    if (this.speed < 0.4) return;
    this.wakeT += dt;
    if (this.wakeT < 0.05) return;
    this.wakeT = 0;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const sx = fz, sz = -fx;
    const { L, W } = this.layout;
    const bx = this.pos.x - fx * L * 0.5, bz = this.pos.z - fz * L * 0.5;
    const k = Math.min(1, this.speed / 8);
    for (const side of [-1, 1]) {
      this.particles.emit({ x: bx + sx * side * W * 0.3, y: 0.05, z: bz + sz * side * W * 0.3, vx: sx * side * 1.3 * k - fx * 0.3, vz: sz * side * 1.3 * k - fz * 0.3, life: 2.6, size: 0.7, grow: 0.8, drag: 0.8, alpha: 0.5 * k + 0.1 });
      const mx = this.pos.x + fx * L * 0.2, mz = this.pos.z + fz * L * 0.2;
      this.particles.emit({ x: mx + sx * side * W * 0.5, y: 0.05, z: mz + sz * side * W * 0.5, vx: sx * side * 0.8, vz: sz * side * 0.8, life: 1.6, size: 0.5, grow: 0.5, drag: 0.8, alpha: 0.4 * k });
    }
    this.particles.emit({ x: bx, y: 0.05, z: bz, vx: -fx * 0.5, vz: -fz * 0.5, life: 2, size: 1.1, grow: 1.1, drag: 1, alpha: 0.5 });
    const bowX = this.pos.x + fx * L * 0.48, bowZ = this.pos.z + fz * L * 0.48;
    if (Math.random() < k) this.particles.emit({ x: bowX, y: 0.15, z: bowZ, vx: sx * (Math.random() - 0.5) * 3, vy: 1 + Math.random() * 1.8 * k, vz: sz * (Math.random() - 0.5) * 3, grav: 8, life: 0.7, size: 0.28, alpha: 0.8 });
  }

  /** A splash where the anchor goes in. */
  dropAnchor() {
    this.state = 'anchored';
    this.target = null;
    this.autopilot = false;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const x = this.pos.x + fx * this.layout.L * 0.45, z = this.pos.z + fz * this.layout.L * 0.45;
    this.particles.splash(x, z, 16, 0.9);
    this.ripples.spawn(x, z, 2.6, 1.3, 0.7);
  }
}
