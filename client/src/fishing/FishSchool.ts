// The life under the water: every shadow you see is a real fish (or crab, or ray...) with a species
// and a size, so what you see is what you can catch. Each newcomer's species is rolled for the water
// where it turns up (the fishing controller's picker), so the everyday fish fill the sea and the rare
// ones are occasional finds worth casting at. Each wears its species' look (Looks.ts), keeps to its
// zone (near the surface, mid-water, deep, or on the seabed) and moves its own way: little fish
// travel in shoals, crabs walk sideways along the bottom, jellies drift on their pulse, squid dart.
// Now and then one swims off and a new one arrives, so the crowd keeps changing.
//
// When a cast lands the controller calls lure(): the nearest wandering shadow within reach of the
// lure comes for it and circles, and a couple of others drift over for a look. Something unseen can
// also be sent up as a lone "visitor" (that's how the legends and dragons arrive). One instanced
// draw call per look.
//
// After dark the night shift joins the crowd (rolled in by the picker), and every glowing shadow
// lights the water around it (world/Glow.ts). Come dawn they slip away and the day fish return.

import * as THREE from 'three';
import type { Species } from '../data/content';
import { damp } from '../util/math';
import { glowAt, isNight } from '../world/Glow';
import { groundHeight } from '../world/Terrain';
import { preloadCreatures, silhouetteMaterial, thrust } from './Creatures';
import { Gait, SHOALING, catchScale, gaitOf, lookGeometry, lookKey } from './Looks';

export { fishGeometry } from './Looks';

/**
 * Adds the fish tail beat to a material (used by the ocean-legend silhouettes). Instanced meshes read
 * per-fish `aSwim` (phase, amplitude, turn curve); a plain mesh uses the returned uniform instead.
 */
export function swimmable<M extends THREE.Material>(mat: M) {
  const uSwim = { value: new THREE.Vector3(0, 0.08, 0) };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSwim = uSwim;
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        #ifdef USE_INSTANCING
          attribute vec3 aSwim;
        #else
          uniform vec3 uSwim;
          #define aSwim uSwim
        #endif`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        // 0 at the head, 1 at the tail tip: the wave grows toward the tail and travels backwards
        float bend = smoothstep(0.3, -0.62, position.z);
        transformed.x += aSwim.y * (bend * bend - 0.06) * sin(aSwim.x + position.z * 5.5) + aSwim.z * bend * bend;`,
      );
  };
  return uSwim;
}

/** What a shadow is: its species and size (the catch it would be). */
export interface Resident { species: Species; size: number }
/** Rolls what lives at a point of open water, or null if nothing can live there. */
export type Picker = (x: number, z: number) => Resident | null;

type Mode = 'wander' | 'attract' | 'curious' | 'inspect' | 'flee' | 'leave' | 'hidden';
interface Fish {
  pos: THREE.Vector3; target: THREE.Vector3; heading: number; vel: number; turn: number;
  speed: number; scale: number; phase: number; mode: Mode; timer: number;
  /** Preferred depth for mid-water zones; the current depth eases toward it (or the seabed). */
  depth: number; y: number;
  /** kick/glide rhythm: current pace multiplier, where it's heading, and time until the next change */
  pace: number; paceGoal: number; paceTimer: number;
  res: Resident | null; look: string; gait: Gait;
  /** Seconds before it wanders off and a newcomer takes its place. */
  life: number;
  /** The shoal it follows (-1 for none), and its place in it: x across, y behind the leader. */
  leader: number; offset: THREE.Vector2;
  /** The bait it's interested in, its angle as it circles it, and time left on a dart at it. */
  bait: THREE.Vector3; orbit: number; lunge: number;
}

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const RARE = new Set(['rare', 'epic', 'legendary', 'mythic']);

/** A soft gold ring on the surface over a rare shadow (the Radio Operator's tip-offs). */
function markerMesh(n: number) {
  const g = new THREE.RingGeometry(0.62, 0.8, 32).rotateX(-Math.PI / 2);
  const m = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: '#ffe27a', transparent: true, opacity: 0.75, depthWrite: false }), n);
  m.count = 0;
  m.frustumCulled = false;
  m.renderOrder = 3;
  return m;
}
const range = (r: [number, number]) => r[0] + Math.random() * (r[1] - r[0]);
const sizeIn = (s: Species) => s.size[0] + (s.size[1] - s.size[0]) * Math.pow(Math.random(), 1.6);

function blank(): Fish {
  return {
    pos: new THREE.Vector3(), target: new THREE.Vector3(), heading: Math.random() * Math.PI * 2, vel: 0, turn: 0,
    speed: 1, scale: 1, phase: Math.random() * 10, mode: 'hidden', timer: 0, depth: -0.6, y: -0.6,
    pace: 1, paceGoal: 1, paceTimer: Math.random() * 2, res: null, look: 'fish:std', gait: gaitOf('fish:std'),
    life: 0, leader: -1, offset: new THREE.Vector2(), bait: new THREE.Vector3(), orbit: 0, lunge: 0,
  };
}

export class FishSchool {
  group = new THREE.Group();
  private picker: Picker | null = null;
  private fish: Fish[] = [];
  private visitorIdx: number;
  private meshes = new Map<string, { mesh: THREE.InstancedMesh; swim: THREE.InstancedBufferAttribute; n: number }>();
  private uTime = { value: 0 };
  /** Mark rare shadows with a ring on the surface (set while the Radio Operator is playing). */
  highlightRare = false;
  private markers: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private s = new THREE.Vector3();
  private t = 0;

  /** `anchors` are points in the base (platform and dock tiles) the fish should gather around.
   *  With a `leash`, fish that fall that far behind every anchor are replaced by newcomers near one
   *  (the school that follows your boat out at sea). The school stays empty until setPicker. */
  constructor(private count = 48, private anchors: () => readonly [number, number][] = () => [], private leash = 0) {
    for (let i = 0; i <= count; i++) this.fish.push(blank());
    this.visitorIdx = count;
    this.markers = markerMesh(count + 1);
    this.group.add(this.markers);
    // creature looks (crabs, rays, sharks...) need the model pack; until it arrives they show as fish
    preloadCreatures().then((p) => {
      if (!p) return;
      for (const f of this.fish) if (f.res) this.dress(f, f.res);
    });
  }

  /** Give the school its species roller (what lives where) and fill it. */
  setPicker(p: Picker) {
    this.picker = p;
    for (let i = 0; i < this.count; i++) {
      if (this.fish[i].res) continue;
      this.spawn(i, false);
      const f = this.fish[i];
      // little shoaling fish start out in shoals
      if (!f.res || !SHOALING.has(f.res.species.id) || f.leader >= 0) continue;
      const n = 3 + Math.floor(Math.random() * 4);
      for (let k = 0, j = i + 1; k < n && j < this.count; j++) {
        if (this.fish[j].res) continue;
        const near = f.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, 0, (Math.random() - 0.5) * 2));
        this.place(this.fish[j], { species: f.res.species, size: sizeIn(f.res.species) }, near);
        this.join(this.fish[j], i);
        k++;
      }
    }
  }

  // ------------------------------------------------------------------ population

  /** Pick its look and gait for a resident (again, once the creature models have loaded). */
  private dress(f: Fish, res: Resident) {
    const look = lookKey(res.species);
    if (look === f.look && f.res === res) return;
    f.look = look;
    f.gait = gaitOf(look);
    f.speed = range(f.gait.speed);
    f.depth = this.zoneDepth(f.gait);
  }

  private place(f: Fish, res: Resident, at: THREE.Vector3) {
    f.res = res;
    f.look = '';
    this.dress(f, res);
    f.scale = catchScale(res.size);
    f.pos.copy(at);
    f.y = f.depth;
    this.wanderTarget(f);
    f.heading = Math.random() * Math.PI * 2;
    f.vel = 0;
    f.turn = 0;
    f.mode = 'wander';
    f.life = 50 + Math.random() * 110;
    f.leader = -1;
    f.lunge = 0;
  }

  /** A newcomer in slot i: somewhere in the water (or swimming in from the edge of it). */
  private spawn(i: number, edge: boolean) {
    const f = this.fish[i];
    const at = edge ? this.edgeSpot(new THREE.Vector3()) : this.randomSpot(new THREE.Vector3());
    const res = this.picker?.(at.x, at.z) ?? null;
    if (!res) {
      f.res = null;
      f.mode = 'hidden';
      return;
    }
    this.place(f, res, at);
    if (SHOALING.has(res.species.id)) {
      // join a shoal of its own kind if there's one with room
      const lead = this.fish.findIndex((o, j) => j !== i && j < this.count && o.leader < 0 && o.res?.species === res.species && o.mode === 'wander' && this.followers(j) < 7);
      if (lead >= 0) this.join(f, lead);
    }
  }

  private join(f: Fish, lead: number) {
    const L = this.fish[lead];
    f.leader = lead;
    f.offset.set((Math.random() - 0.5) * 1.6, 0.3 + Math.random() * 1.5);
    f.speed = L.speed;
    f.depth = L.depth + (Math.random() - 0.5) * 0.15;
  }

  private followers(lead: number) {
    let n = 0;
    for (const f of this.fish) if (f.leader === lead) n++;
    return n;
  }

  private zoneDepth(g: Gait) {
    switch (g.zone) {
      case 'shallow': return -0.35 - Math.random() * 0.2;
      case 'mid': return -0.5 - Math.random() * 0.5;
      case 'deep': return -0.95 - Math.random() * 0.55;
      default: return -1; // bottom dwellers follow the seabed instead
    }
  }

  /** Random point in water deep enough for fish, biased toward the fishing grounds: most land
   *  within casting range of some tile of the base, so a long dock has fish off its far end too. */
  private randomSpot(out: THREE.Vector3) {
    const near = this.anchors();
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2;
      if (near.length && (this.leash || Math.random() < 0.8)) {
        const [cx, cz] = near[Math.floor(Math.random() * near.length)], r = 3.5 + Math.random() * 11;
        out.set(cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r);
      } else {
        const r = (Math.random() < 0.75 ? 6 : 14) + Math.random() * 18;
        out.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      }
      if (groundHeight(out.x, out.z) < -1.0) return out;
    }
    return out.set(0, 0, 14);
  }

  /** Where newcomers come from: the far side of the fishing grounds, so they swim in. */
  private edgeSpot(out: THREE.Vector3) {
    const near = this.anchors();
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2, r = 12 + Math.random() * 5;
      const [cx, cz] = near.length ? near[Math.floor(Math.random() * near.length)] : [0, 0];
      out.set(cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r);
      if (groundHeight(out.x, out.z) < -1.0) return out;
    }
    return this.randomSpot(out);
  }

  /** Somewhere new to swim to; bottom dwellers keep to seabed shallow enough to stay in sight. */
  private wanderTarget(f: Fish) {
    for (let i = 0; i < 8; i++) {
      this.randomSpot(f.target);
      if (f.gait.zone !== 'bottom' || groundHeight(f.target.x, f.target.z) > -2.8) return;
    }
  }

  /** Swap a shadow that's been around a while for a newcomer, freeing its shoal to scatter. */
  private replace(i: number) {
    for (const o of this.fish) {
      if (o.leader !== i) continue;
      o.leader = -1;
      o.life = 4 + Math.random() * 12;
    }
    this.spawn(i, true);
  }

  // ------------------------------------------------------------------ the bait

  /**
   * A cast landed at `at`: the nearest wandering shadow within `radius` (not in `skip`) comes for
   * it, and a couple of others may drift over for a look. Returns the one coming, or -1.
   */
  lure(at: THREE.Vector3, radius: number, skip?: Set<number>) {
    let best = -1, bd = radius;
    for (let i = 0; i < this.count; i++) {
      const f = this.fish[i];
      if (!f.res || f.mode !== 'wander' || skip?.has(i)) continue;
      const d = Math.hypot(f.pos.x - at.x, f.pos.z - at.z);
      if (d < bd) (bd = d), (best = i);
    }
    if (best < 0) return -1;
    const b = this.fish[best];
    b.leader = -1; // it breaks away from its shoal
    this.engage(b, at, 'attract');
    let n = 0;
    for (let i = 0; i < this.count && n < 2; i++) {
      const f = this.fish[i];
      if (i === best || !f.res || f.mode !== 'wander' || f.leader >= 0 || Math.random() > 0.5) continue;
      if (Math.hypot(f.pos.x - at.x, f.pos.z - at.z) > radius * 1.4) continue;
      this.engage(f, at, 'curious');
      f.timer = 2.5 + Math.random() * 2.5;
      n++;
    }
    return best;
  }

  /** Something the school doesn't hold comes up from below, a few metres off, and swims in. */
  visit(at: THREE.Vector3, res: Resident) {
    const f = this.fish[this.visitorIdx];
    const from = new THREE.Vector3();
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2, r = 6 + Math.random() * 3;
      from.set(at.x + Math.cos(a) * r, 0, at.z + Math.sin(a) * r);
      if (groundHeight(from.x, from.z) < -1.0) break;
    }
    this.place(f, res, from);
    f.heading = Math.atan2(at.x - from.x, at.z - from.z);
    f.vel = 0.6;
    this.engage(f, at, 'attract');
    return this.visitorIdx;
  }

  private engage(f: Fish, at: THREE.Vector3, mode: Mode) {
    f.mode = mode;
    f.bait.copy(at);
    f.orbit = Math.atan2(f.pos.x - at.x, f.pos.z - at.z);
    f.lunge = 0;
  }

  /** Shadows within `r` of a point, nearest first (for naming them). */
  nearby(at: THREE.Vector3, r: number) {
    const out: { pos: THREE.Vector3; res: Resident; d: number }[] = [];
    for (const f of this.fish) {
      if (!f.res || f.mode === 'hidden') continue;
      const d = Math.hypot(f.pos.x - at.x, f.pos.z - at.z);
      if (d < r) out.push({ pos: f.pos, res: f.res, d });
    }
    return out.sort((a, b) => a.d - b.d);
  }

  resident(i: number): Resident | null {
    return this.fish[i]?.res ?? null;
  }

  /** Has the one coming for the bait got there? */
  reached(i: number) {
    const f = this.fish[i];
    return !!f && f.mode === 'attract' && Math.hypot(f.pos.x - f.bait.x, f.pos.z - f.bait.z) < 0.9;
  }

  /** A quick dart at the bait (each nibble). */
  peck(i: number) {
    if (this.fish[i]) this.fish[i].lunge = 0.3;
  }

  /** It looks the bait over, then decides against it and swims off. */
  inspect(i: number) {
    const f = this.fish[i];
    if (!f) return;
    f.mode = 'inspect';
    f.timer = 1.8;
  }

  flee(i: number, from: THREE.Vector3) {
    const f = this.fish[i];
    if (!f || !f.res) return;
    f.mode = 'flee';
    f.timer = 2.5;
    const dir = new THREE.Vector3().subVectors(f.pos, from).setY(0);
    if (dir.lengthSq() < 1e-4) dir.set(Math.random() - 0.5, 0, Math.random() - 0.5);
    f.target.copy(f.pos).addScaledVector(dir.normalize(), 12);
  }

  /** It threw the hook: back into the water at `at`, bolting away. */
  release(i: number, at: THREE.Vector3) {
    const f = this.fish[i];
    if (!f) return;
    f.pos.set(at.x, 0, at.z);
    this.flee(i, at.clone().add(new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5)));
  }

  hide(i: number) {
    if (this.fish[i]) this.fish[i].mode = 'hidden';
  }

  /** It was caught (or is gone for good): a newcomer takes its place. */
  respawn(i: number) {
    if (i === this.visitorIdx) {
      this.fish[i].mode = 'hidden';
      this.fish[i].res = null;
      return;
    }
    if (this.fish[i]) this.replace(i);
  }

  // ------------------------------------------------------------------ update

  update(dt: number) {
    this.t += dt;
    this.uTime.value = this.t;
    for (const m of this.meshes.values()) m.n = 0;
    const anchors = this.anchors();
    this.fish.forEach((f, i) => {
      if (f.mode === 'hidden' || !f.res) return;
      const g = f.gait;
      const visitor = i === this.visitorIdx;

      // comings and goings (the night shift heads off as the sky gets light)
      if (!visitor && f.mode === 'wander' && f.leader < 0) {
        f.life -= f.res.species.night && !isNight() ? dt * 12 : dt;
        if (f.life <= 0) {
          f.mode = 'leave';
          f.timer = 0;
          const [ax, az] = anchors[0] ?? [0, 0];
          const out = new THREE.Vector3(f.pos.x - ax, 0, f.pos.z - az).normalize();
          f.target.copy(f.pos).addScaledVector(out, 25);
        }
      }
      if (this.leash && !visitor && (f.mode === 'wander' || f.mode === 'leave') && !anchors.some(([ax, az]) => Math.hypot(f.pos.x - ax, f.pos.z - az) < this.leash)) {
        this.replace(i);
        return;
      }
      if (f.mode === 'leave') {
        f.timer += dt;
        if (f.timer > 14 || !anchors.some(([ax, az]) => Math.hypot(f.pos.x - ax, f.pos.z - az) < 20)) {
          this.replace(i);
          return;
        }
      }
      // a shoal fish keeps its place behind its leader
      const L = f.leader >= 0 ? this.fish[f.leader] : null;
      if (L && (L.mode === 'hidden' || !L.res || L.res.species !== f.res.species)) f.leader = -1;
      if (L && f.leader >= 0 && f.mode === 'wander') {
        if (L.mode === 'flee') this.flee(i, L.pos.clone().addScaledVector(new THREE.Vector3(Math.sin(L.heading), 0, Math.cos(L.heading)), -2));
        else {
          const fx = Math.sin(L.heading), fz = Math.cos(L.heading);
          f.target.set(L.pos.x + fz * f.offset.x - fx * f.offset.y, 0, L.pos.z - fx * f.offset.x - fz * f.offset.y);
        }
      }

      // where it's going and how keen it is
      if (f.mode === 'attract') {
        const d = Math.hypot(f.pos.x - f.bait.x, f.pos.z - f.bait.z);
        if (f.lunge > 0) {
          f.lunge -= dt;
          f.target.copy(f.bait);
        } else if (d < 1.1) {
          // hang about the bait, circling it slowly
          f.orbit += dt * 0.9;
          f.target.set(f.bait.x + Math.sin(f.orbit) * 0.45, 0, f.bait.z + Math.cos(f.orbit) * 0.45);
        } else f.target.copy(f.bait);
      } else if (f.mode === 'curious' || f.mode === 'inspect') {
        const r = f.mode === 'inspect' ? 0.7 : 1.7;
        f.orbit += dt * (f.mode === 'inspect' ? 1.4 : 0.5);
        f.target.set(f.bait.x + Math.sin(f.orbit) * r, 0, f.bait.z + Math.cos(f.orbit) * r);
        f.timer -= dt;
        if (f.timer <= 0) {
          if (f.mode === 'inspect') this.flee(i, f.bait);
          else {
            f.mode = 'wander';
            this.wanderTarget(f);
          }
        }
      }
      const dx = f.target.x - f.pos.x, dz = f.target.z - f.pos.z;
      const dist = Math.hypot(dx, dz);

      // fish alternate short kicks, cruising and lazy glides; others keep a steady pace
      f.paceTimer -= dt;
      if (f.paceTimer <= 0 && g.kicks) {
        const r = Math.random();
        f.paceGoal = r < 0.2 ? 1.9 : r < 0.45 ? 0.3 : 1;
        f.paceTimer = f.paceGoal > 1 ? 0.35 + Math.random() * 0.3 : 1 + Math.random() * 2.5;
      }
      f.pace += (f.paceGoal - f.pace) * damp(f.paceGoal > f.pace ? 6 : 1.2, dt);

      const top = g.speed[1];
      let speed = f.speed * f.pace, turnRate = g.turn ?? 1.4;
      if (f.leader >= 0 && f.mode === 'wander' && L) (speed = Math.min(top * 2, L.vel + dist * 1.1)), (turnRate = 4);
      else if (f.mode === 'wander' && dist < 1.2) this.wanderTarget(f);
      if (f.mode === 'attract') {
        const keen = Math.max(0.6, top * 1.6);
        speed = f.lunge > 0 ? keen * 1.6 : dist < 0.25 ? 0 : Math.min(keen, dist * 0.8 + 0.15);
        turnRate = Math.max(2.4, turnRate * 2);
      }
      if (f.mode === 'curious' || f.mode === 'inspect') (speed = Math.min(Math.max(0.4, top), dist * 0.8 + 0.1)), (turnRate = Math.max(2, turnRate * 2));
      if (f.mode === 'leave') speed = f.speed * 1.3;
      if (f.mode === 'flee') {
        speed = Math.min(4, Math.max(1.2, top * 4));
        turnRate = 7;
        f.timer -= dt;
        if (f.timer <= 0) {
          if (visitor) {
            f.mode = 'hidden'; // back down where it came from
            return;
          }
          f.mode = 'wander';
          this.wanderTarget(f);
        }
      }
      // jellies move on their pulse, squid on their jets
      if (g.thrust && f.mode !== 'flee') speed *= thrust(g.style, f.phase);

      // steer by turning the heading (they arc, they don't slide), slowing a little in tight turns
      const want = dist > 0.001 ? Math.atan2(dx, dz) : f.heading;
      const diff = wrapAngle(want - f.heading);
      const step = Math.sign(diff) * Math.min(Math.abs(diff), turnRate * dt);
      f.heading = wrapAngle(f.heading + step);
      f.turn += (step / Math.max(dt, 1e-4) - f.turn) * damp(4, dt);
      if (f.mode !== 'attract') speed *= 1 - 0.4 * Math.min(1, Math.abs(diff) / Math.PI);
      f.vel += (speed - f.vel) * damp(f.mode === 'flee' ? 6 : 2, dt);
      f.pos.x += Math.sin(f.heading) * f.vel * dt;
      f.pos.z += Math.cos(f.heading) * f.vel * dt;

      // depth: bottom dwellers hug the seabed, the rest keep to their zone (never in the sand)
      const ground = groundHeight(f.pos.x, f.pos.z);
      // (over deep water they keep within sight of the surface rather than vanish into the murk)
      const wantY = g.zone === 'bottom' ? Math.max(ground + (g.lift ?? 0.1), -2.2) : Math.max(f.depth, ground + 0.35);
      f.y += (Math.min(-0.3, wantY) - f.y) * damp(g.zone === 'bottom' ? 6 : 1.5, dt);
      f.pos.y = f.y + (g.zone === 'bottom' ? 0 : Math.sin(this.t * 0.4 + f.phase * 0.1) * 0.05);

      // body motion: faster and wider when working hard, a lazy flutter when gliding
      const effort = Math.min(1, f.vel / Math.max(0.3, top * 1.5) + Math.max(0, f.paceGoal - f.pace) * 0.5);
      f.phase += dt * g.beat * (g.thrust ? 0.85 + 0.3 * effort : 0.35 + effort);
      const amp = g.thrust ? g.amp : g.amp * (0.5 + 0.9 * effort);
      const bendTurn = THREE.MathUtils.clamp(-f.turn * 0.06, -0.12, 0.12); // bend into the turn

      const bank = g.zone === 'bottom' ? 0 : THREE.MathUtils.clamp(-f.turn * 0.08, -0.25, 0.25);
      this.e.set(0, g.sideways ? f.heading - Math.PI / 2 : f.heading, bank);
      this.q.setFromEuler(this.e);
      this.m.compose(f.pos, this.q, this.s.setScalar(f.scale));
      const slot = this.slot(f.look);
      if (!slot) return;
      slot.mesh.setMatrixAt(slot.n, this.m);
      const sw = slot.swim.array as Float32Array;
      sw[slot.n * 3] = f.phase;
      sw[slot.n * 3 + 1] = amp;
      sw[slot.n * 3 + 2] = bendTurn;
      slot.n++;
      // bioluminescence: the water lights up around anything glowing
      const glow = f.res.species.glow;
      if (glow && this.group.visible) glowAt(f.pos.x, f.pos.z, 0.9 + f.scale * 1.5, (0.55 + 0.25 * Math.sin(f.phase * 0.45 + this.t * 0.7)) * Math.min(1.6, 0.6 + f.scale * 0.5), glow);
    });
    for (const m of this.meshes.values()) {
      m.mesh.count = m.n;
      m.mesh.instanceMatrix.needsUpdate = true;
      m.swim.needsUpdate = true;
    }
    let n = 0;
    if (this.highlightRare) for (const f of this.fish) {
      if (!f.res || f.mode === 'hidden' || !RARE.has(f.res.species.rarity)) continue;
      const pulse = 1 + 0.12 * Math.sin(this.t * 3 + f.phase);
      this.m.compose(this.s.set(f.pos.x, 0.05, f.pos.z), this.q.identity(), new THREE.Vector3(1, 1, 1).multiplyScalar(Math.max(0.8, f.scale) * pulse));
      this.markers.setMatrixAt(n++, this.m);
    }
    this.markers.count = n;
    this.markers.instanceMatrix.needsUpdate = true;
  }

  /** The instanced mesh drawing a look (made the first time it's needed). */
  private slot(look: string) {
    const key = lookGeometry(look) ? look : 'fish:std';
    let m = this.meshes.get(key);
    if (m) return m;
    const src = lookGeometry(key);
    if (!src) return null;
    const cap = this.fish.length;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', src.getAttribute('position'));
    geo.setAttribute('normal', src.getAttribute('normal'));
    const swim = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    swim.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSwim', swim);
    const g = gaitOf(key);
    const mesh = new THREE.InstancedMesh(geo, silhouetteMaterial(g.style, this.uTime, g.color, g.opacity, g.glow).mat, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1; // after the water so silhouettes read through it
    mesh.count = 0;
    this.group.add(mesh);
    this.meshes.set(key, (m = { mesh, swim, n: 0 }));
    return m;
  }
}
