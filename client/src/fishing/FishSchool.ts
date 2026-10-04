// Ambient fish: dark silhouettes drifting under the translucent water, one instanced draw call.
// Each fish swims with a travelling body wave (vertex shader) whose tail beat follows its speed,
// arcs through turns, and alternates kicks with glides. The fishing controller can "recruit" the
// nearest fish to swim up and nibble the bait.
// Not everything down there is a fish: once creatures.glb has loaded, part of the school becomes
// rays, sharks, turtles, jellies, squid and octopus (one instanced draw call per shape), each with
// its own size, depth, pace and way of moving (see SHAPES).
// Whatever comes for the bait is the creature you'll hook: the controller rolls the catch first and
// asks for that look. A plain fish or a shape the school has sends the nearest one of its kind;
// anything else (a crab, a lobster, a whale...) arrives as a lone "visitor" silhouette of its own.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { damp } from '../util/math';
import { groundHeight } from '../world/Terrain';
import { creatureGeometry, creatureMotion, motionStyle, preloadCreatures } from './Creatures';

/** Streamlined body (nose at +z, length 1), forked horizontal tail, pectoral and dorsal fins. */
export function fishGeometry() {
  // body: elliptical rings along z — rounded head, widest a third back, slim tail stalk
  const rings = 18, sides = 12, z0 = 0.5, z1 = -0.36;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, z = z0 + (z1 - z0) * t;
    const s = t < 0.3 ? Math.sin((t / 0.3) * Math.PI * 0.5) : 1 - 0.82 * Math.pow((t - 0.3) / 0.7, 1.4);
    const w = 0.12 * s + 0.004, h = 0.1 * s + 0.004;
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      pos.push(Math.cos(a) * w, Math.sin(a) * h + 0.012 * s, z);
    }
  }
  for (let i = 0; i < rings; i++)
    for (let k = 0; k < sides; k++) {
      const a = i * sides + k, b = i * sides + ((k + 1) % sides), c = a + sides, d = b + sides;
      idx.push(a, b, c, b, d, c);
    }
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  body.setIndex(idx);
  body.computeVertexNormals();

  const flat = (pts: [number, number][], depth = 0.012) => {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))), { depth, bevelEnabled: false });
    g.translate(0, 0, -depth / 2);
    return g;
  };
  // forked caudal fin, lying flat so it reads from above (shape drawn in x/y, then laid into x/z)
  const tail = flat([[0, -0.3], [0.035, -0.36], [0.2, -0.6], [0.09, -0.5], [0, -0.47], [-0.09, -0.5], [-0.2, -0.6], [-0.035, -0.36]]);
  tail.rotateX(Math.PI / 2);
  // pectoral fins swept back from behind the gills
  const finR = flat([[0.08, 0.2], [0.14, 0.15], [0.22, 0.02], [0.17, 0.03], [0.09, 0.1]]);
  finR.rotateX(Math.PI / 2);
  finR.rotateZ(-0.25);
  const finL = finR.clone().scale(-1, 1, 1);
  // low dorsal fin
  const dorsal = flat([[0.18, 0.1], [0.0, 0.2], [-0.2, 0.1]], 0.01);
  dorsal.rotateY(Math.PI / 2);
  const parts = [body, tail, finR, finL, dorsal].map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const name of Object.keys(n.attributes)) if (name !== 'position' && name !== 'normal') n.deleteAttribute(name);
    return n;
  });
  return mergeGeometries(parts)!;
}

/**
 * Adds the swimming body wave to a material. Instanced meshes read per-fish `aSwim`
 * (phase, amplitude, turn curve); a plain mesh uses the returned uniform instead.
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

/** A creature that shares the water with the fish, and how it behaves down there. */
interface Shape {
  id: string;
  /** Fraction of the school. */
  share: number;
  scale: [number, number];
  speed: [number, number];
  depth: [number, number];
  /** Body-wave amplitude and beat rate. */
  amp: number;
  beat: number;
  color?: string;
  opacity?: number;
  /** Drifts on a steady course instead of kicking and gliding (jellies). */
  steady?: boolean;
}

const SHAPES: Record<'coast' | 'ocean', Shape[]> = {
  // around the base: the reef crowd
  coast: [
    { id: 'ray', share: 0.07, scale: [1.6, 2.4], speed: [0.28, 0.42], depth: [-1.1, -1.5], amp: 0.1, beat: 3 },
    { id: 'jelly', share: 0.07, scale: [0.8, 1.2], speed: [0.08, 0.16], depth: [-0.3, -0.55], amp: 0.12, beat: 3.5, color: '#2f6a78', opacity: 0.42, steady: true },
    { id: 'squid', share: 0.05, scale: [1.0, 1.4], speed: [0.5, 0.9], depth: [-0.5, -0.9], amp: 0.1, beat: 7 },
    { id: 'octopus', share: 0.03, scale: [1.3, 1.7], speed: [0.22, 0.36], depth: [-0.9, -1.3], amp: 0.1, beat: 4 },
    { id: 'islandturtle', share: 0.04, scale: [1.4, 1.9], speed: [0.28, 0.42], depth: [-0.6, -0.95], amp: 0.08, beat: 2.5 },
    { id: 'hammerhead', share: 0.03, scale: [2.4, 3.2], speed: [0.45, 0.6], depth: [-1.0, -1.4], amp: 0.08, beat: 5 },
  ],
  // the open ocean: big shapes passing under the boat
  ocean: [
    { id: 'whiteshark', share: 0.12, scale: [2.6, 3.6], speed: [0.5, 0.7], depth: [-1.0, -1.5], amp: 0.08, beat: 5 },
    { id: 'manta', share: 0.12, scale: [3.0, 4.2], speed: [0.35, 0.5], depth: [-1.1, -1.6], amp: 0.1, beat: 2 },
    { id: 'islandturtle', share: 0.1, scale: [1.5, 2.0], speed: [0.3, 0.45], depth: [-0.6, -1.0], amp: 0.08, beat: 2.5 },
    { id: 'hammerhead', share: 0.08, scale: [2.4, 3.2], speed: [0.45, 0.6], depth: [-1.0, -1.4], amp: 0.08, beat: 5 },
    { id: 'jelly', share: 0.08, scale: [0.9, 1.3], speed: [0.08, 0.16], depth: [-0.3, -0.6], amp: 0.12, beat: 3.5, color: '#2f6a78', opacity: 0.42, steady: true },
  ],
};
const SILHOUETTE = '#12404c';
/** `kind` of the visitor slot: the one-off silhouette for a creature the school has no shape for. */
const VISITOR = -2;

/** What should swim up to the bait: a creature model id (null for a plain fish) at the hooked scale. */
export interface BiterLook { id: string | null; scale: number }
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const range = (r: [number, number]) => r[0] + Math.random() * (r[1] - r[0]);

type Mode = 'wander' | 'attract' | 'flee' | 'hidden';
interface Fish {
  pos: THREE.Vector3; target: THREE.Vector3; heading: number; vel: number; turn: number;
  speed: number; scale: number; phase: number; mode: Mode; timer: number; depth: number;
  /** kick/glide rhythm: current pace multiplier, where it's heading, and time until the next change */
  pace: number; paceGoal: number; paceTimer: number;
  /** Index into the school's shapes (-1 for a plain fish) and the instance slot in that shape's mesh. */
  kind: number; slot: number;
  /** Its own scale while it's standing in for a hooked catch of a different size. */
  base?: number;
}

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class FishSchool {
  group = new THREE.Group();
  private mesh: THREE.InstancedMesh;
  private fish: Fish[] = [];
  private swim: THREE.InstancedBufferAttribute;
  private shapes: Shape[];
  /** Per shape, once the creature pack is in: its instanced mesh and swim attribute. */
  private kinds: ({ mesh: THREE.InstancedMesh; swim: THREE.InstancedBufferAttribute } | undefined)[] = [];
  private visitor: THREE.Mesh;
  private visitorIdx: number;
  private visitorFishGeo = fishGeometry();
  private visitorMats: { fish: THREE.MeshBasicMaterial; creature: THREE.MeshBasicMaterial };
  private visitorSwim: { value: THREE.Vector3 };
  private visitorStyle: { value: number };
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private s = new THREE.Vector3();
  private t = 0;

  /** `anchors` are points in the base (platform and dock tiles) the fish should gather around.
   *  With a `leash`, fish that fall that far behind every anchor pop back near one (the school
   *  that follows your boat out at sea). `mix` picks which creatures swim among the fish. */
  constructor(count = 48, private anchors: () => readonly [number, number][] = () => [], private leash = 0, mix: 'coast' | 'ocean' = 'coast') {
    this.shapes = SHAPES[mix];
    const geo = fishGeometry();
    this.swim = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.swim.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSwim', this.swim);
    const mat = new THREE.MeshBasicMaterial({ color: '#12404c', transparent: true, opacity: 0.5, depthWrite: false });
    swimmable(mat);
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1; // after the water so silhouettes read through it
    this.group.add(this.mesh);
    const slots = this.shapes.map(() => 0);
    for (let i = 0; i < count; i++) {
      const pos = this.randomSpot(new THREE.Vector3());
      let r = Math.random(), kind = -1;
      for (let k = 0; k < this.shapes.length && kind < 0; k++) if ((r -= this.shapes[k].share) < 0) kind = k;
      if (kind >= 0) {
        const sh = this.shapes[kind];
        this.fish.push({
          pos, target: this.randomSpot(new THREE.Vector3()), heading: Math.random() * Math.PI * 2, vel: 0, turn: 0,
          speed: range(sh.speed), scale: range(sh.scale), phase: Math.random() * 10, mode: 'wander', timer: 0,
          depth: range(sh.depth), pace: 1, paceGoal: 1, paceTimer: Math.random() * 2, kind, slot: slots[kind]++,
        });
        continue;
      }
      // one in six is a big slow shape cruising deeper down, so the sea reads as more than bait fish
      const big = Math.random() < 0.16;
      this.fish.push({
        pos, target: this.randomSpot(new THREE.Vector3()), heading: Math.random() * Math.PI * 2, vel: 0, turn: 0,
        speed: big ? 0.4 + Math.random() * 0.3 : 0.6 + Math.random() * 0.7,
        scale: big ? 1.7 + Math.random() * 1.1 : 0.55 + Math.random() * 0.5,
        phase: Math.random() * 10, mode: 'wander', timer: 0,
        depth: big ? -0.85 - Math.random() * 0.6 : -0.35 - Math.random() * 0.5,
        pace: 1, paceGoal: 1, paceTimer: Math.random() * 2, kind: -1, slot: i,
      });
    }
    // one extra slot for the visitor, hidden until a creature the school can't show comes to the bait
    this.visitorIdx = this.fish.length;
    this.fish.push({
      pos: new THREE.Vector3(), target: new THREE.Vector3(), heading: 0, vel: 0, turn: 0, speed: 1, scale: 1, phase: 0,
      mode: 'hidden', timer: 0, depth: -0.5, pace: 1, paceGoal: 1, paceTimer: 1, kind: VISITOR, slot: 0,
    });
    const params = { color: SILHOUETTE, transparent: true, opacity: 0.5, depthWrite: false };
    this.visitorMats = { fish: new THREE.MeshBasicMaterial(params), creature: new THREE.MeshBasicMaterial(params) };
    this.visitorSwim = swimmable(this.visitorMats.fish);
    this.visitorStyle = creatureMotion(this.visitorMats.creature, this.visitorSwim).uStyle;
    this.visitor = new THREE.Mesh(this.visitorFishGeo, this.visitorMats.fish);
    this.visitor.visible = false;
    this.visitor.frustumCulled = false;
    this.visitor.renderOrder = 1;
    this.group.add(this.visitor);
    preloadCreatures().then((p) => p && this.addShapes(slots));
  }

  /** Swap the stand-in fish for each creature's own silhouette, one instanced mesh per shape. */
  private addShapes(slots: number[]) {
    this.shapes.forEach((sh, k) => {
      const src = creatureGeometry(sh.id);
      if (!slots[k] || !src) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', src.getAttribute('position'));
      geo.setAttribute('normal', src.getAttribute('normal'));
      const swim = new THREE.InstancedBufferAttribute(new Float32Array(slots[k] * 3), 3);
      swim.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aSwim', swim);
      const mat = new THREE.MeshBasicMaterial({ color: sh.color ?? SILHOUETTE, transparent: true, opacity: sh.opacity ?? 0.5, depthWrite: false });
      creatureMotion(mat).uStyle.value = motionStyle(sh.id);
      const mesh = new THREE.InstancedMesh(geo, mat, slots[k]);
      mesh.frustumCulled = false;
      mesh.renderOrder = 1;
      this.group.add(mesh);
      this.kinds[k] = { mesh, swim };
    });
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

  /**
   * Send something that looks like `look` to `at`: the nearest wandering member of the school with
   * that shape (within `maxDist`), or else the visitor wearing the creature's own model. Without a
   * look, any plain fish. Returns its index, or -1 if nothing could come.
   */
  attract(at: THREE.Vector3, look?: BiterLook, maxDist = 14) {
    const kind = look?.id ? this.shapes.findIndex((s) => s.id === look.id) : -1;
    const schooled = !look?.id || (kind >= 0 && !!this.kinds[kind]);
    let best = -1, bd = maxDist;
    if (schooled) {
      this.fish.forEach((f, i) => {
        if (f.mode !== 'wander' || f.kind !== kind) return;
        const d = Math.hypot(f.pos.x - at.x, f.pos.z - at.z);
        if (d < bd) (bd = d), (best = i);
      });
    }
    if (best < 0 && look?.id) return this.sendVisitor(at, look.id, look.scale);
    if (best >= 0) {
      const f = this.fish[best];
      f.mode = 'attract';
      f.target.set(at.x, 0, at.z);
      if (look) {
        f.base ??= f.scale;
        f.scale = look.scale; // it's about to become the hooked catch, so match its size
      }
    }
    return best;
  }

  /** The visitor swims in from a few metres off, wearing creature `id`'s silhouette. */
  private sendVisitor(at: THREE.Vector3, id: string, scale: number) {
    const geo = creatureGeometry(id);
    if (!geo) return -1;
    const f = this.fish[this.visitorIdx];
    this.visitor.geometry = geo;
    this.visitor.material = this.visitorMats.creature;
    this.visitorStyle.value = motionStyle(id);
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2, r = 6 + Math.random() * 3;
      f.pos.set(at.x + Math.cos(a) * r, 0, at.z + Math.sin(a) * r);
      if (groundHeight(f.pos.x, f.pos.z) < -1.0) break;
    }
    f.heading = Math.atan2(at.x - f.pos.x, at.z - f.pos.z);
    f.vel = 0.8;
    f.scale = scale;
    f.depth = -0.45 - Math.min(0.5, scale * 0.1);
    f.mode = 'attract';
    f.target.set(at.x, 0, at.z);
    return this.visitorIdx;
  }

  /** Back to its own size once it's no longer standing in for a catch. */
  private unstand(f: Fish) {
    if (f.base === undefined) return;
    f.scale = f.base;
    f.base = undefined;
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
    if (f.kind === VISITOR) {
      f.mode = 'hidden';
      return;
    }
    this.unstand(f);
    this.randomSpot(f.pos);
    f.mode = 'wander';
    f.vel = 0;
    this.randomSpot(f.target);
  }

  update(dt: number) {
    this.t += dt;
    const sw = this.swim.array as Float32Array;
    this.fish.forEach((f, i) => {
      const sh = f.kind >= 0 ? this.shapes[f.kind] : null;
      const own = f.kind >= 0 ? this.kinds[f.kind] : undefined;
      const visitor = f.kind === VISITOR;
      if (visitor) this.visitor.visible = f.mode !== 'hidden';
      if (f.mode === 'hidden') {
        if (!visitor) this.mesh.setMatrixAt(i, ZERO);
        own?.mesh.setMatrixAt(f.slot, ZERO);
        return;
      }
      if (this.leash && f.mode === 'wander' && !this.anchors().some(([ax, az]) => Math.hypot(f.pos.x - ax, f.pos.z - az) < this.leash)) this.respawn(i);
      const dx = f.target.x - f.pos.x, dz = f.target.z - f.pos.z;
      const dist = Math.hypot(dx, dz);

      // wandering fish alternate short kicks, cruising and lazy glides
      f.paceTimer -= dt;
      if (f.paceTimer <= 0 && !sh?.steady) {
        const r = Math.random();
        f.paceGoal = r < 0.2 ? 1.9 : r < 0.45 ? 0.3 : 1;
        f.paceTimer = f.paceGoal > 1 ? 0.35 + Math.random() * 0.3 : 1 + Math.random() * 2.5;
      }
      f.pace += (f.paceGoal - f.pace) * damp(f.paceGoal > f.pace ? 6 : 1.2, dt);

      let speed = f.speed * f.pace, turnRate = sh?.steady ? 0.5 : sh ? 1.0 : 1.4;
      if (f.mode === 'attract') (speed = dist < 0.6 ? 0 : Math.min(1.4, dist * 0.8)), (turnRate = 3.2);
      if (f.mode === 'flee') {
        (speed = 4), (turnRate = 7);
        f.timer -= dt;
        if (f.timer <= 0) {
          if (visitor) f.mode = 'hidden'; // it's gone back where it came from
          else {
            f.mode = 'wander';
            this.unstand(f);
            this.randomSpot(f.target);
          }
        }
      }
      if (f.mode === 'wander' && dist < 1.2) this.randomSpot(f.target);

      // steer by turning the heading (fish arc, they don't slide), slowing a little in tight turns
      const want = dist > 0.001 ? Math.atan2(dx, dz) : f.heading;
      const diff = wrapAngle(want - f.heading);
      const step = Math.sign(diff) * Math.min(Math.abs(diff), turnRate * dt);
      f.heading = wrapAngle(f.heading + step);
      f.turn += (step / Math.max(dt, 1e-4) - f.turn) * damp(4, dt);
      if (f.mode !== 'attract') speed *= 1 - 0.4 * Math.min(1, Math.abs(diff) / Math.PI);
      f.vel += (speed - f.vel) * damp(f.mode === 'flee' ? 6 : 2, dt);
      f.pos.x += Math.sin(f.heading) * f.vel * dt;
      f.pos.z += Math.cos(f.heading) * f.vel * dt;
      f.pos.y = f.depth + Math.sin(this.t * 0.4 + f.phase) * 0.06;

      // tail beat: faster and wider when accelerating/swimming fast, a lazy flutter when gliding
      const effort = Math.min(1, f.vel / 1.6 + Math.max(0, f.paceGoal - f.pace) * 0.5);
      // creatures keep their own rhythm: a ray's slow wingbeat, a jelly's pulse
      f.phase += dt * (sh ? sh.beat * (0.7 + effort * 0.8) : 4 + effort * 14);
      const amp = sh ? sh.amp * (0.8 + effort * 0.5) : 0.05 + effort * 0.09;
      const bendTurn = THREE.MathUtils.clamp(-f.turn * 0.06, -0.12, 0.12); // bend into the turn

      this.e.set(0, f.heading, THREE.MathUtils.clamp(-f.turn * 0.08, -0.25, 0.25));
      this.q.setFromEuler(this.e);
      this.m.compose(f.pos, this.q, this.s.setScalar(f.scale));
      if (visitor) {
        this.visitor.position.copy(f.pos);
        this.visitor.quaternion.copy(this.q);
        this.visitor.scale.setScalar(f.scale);
        this.visitorSwim.value.set(f.phase, amp, bendTurn);
        return;
      }
      const out = own ? (own.swim.array as Float32Array) : sw;
      const at = own ? f.slot : i;
      out[at * 3] = f.phase;
      out[at * 3 + 1] = amp;
      out[at * 3 + 2] = bendTurn;
      if (own) {
        own.mesh.setMatrixAt(f.slot, this.m);
        this.mesh.setMatrixAt(i, ZERO);
      } else this.mesh.setMatrixAt(i, this.m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.swim.needsUpdate = true;
    for (const k of this.kinds) {
      if (!k) continue;
      k.mesh.instanceMatrix.needsUpdate = true;
      k.swim.needsUpdate = true;
    }
  }
}
