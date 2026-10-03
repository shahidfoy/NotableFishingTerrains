// Ambient fish: dark silhouettes drifting under the translucent water, one instanced draw call.
// Each fish swims with a travelling body wave (vertex shader) whose tail beat follows its speed,
// arcs through turns, and alternates kicks with glides. The fishing controller can "recruit" the
// nearest fish to swim up and nibble the bait.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { damp } from '../util/math';
import { groundHeight } from '../world/Terrain';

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

type Mode = 'wander' | 'attract' | 'flee' | 'hidden';
interface Fish {
  pos: THREE.Vector3; target: THREE.Vector3; heading: number; vel: number; turn: number;
  speed: number; scale: number; phase: number; mode: Mode; timer: number; depth: number;
  /** kick/glide rhythm: current pace multiplier, where it's heading, and time until the next change */
  pace: number; paceGoal: number; paceTimer: number;
}

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class FishSchool {
  mesh: THREE.InstancedMesh;
  private fish: Fish[] = [];
  private swim: THREE.InstancedBufferAttribute;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private s = new THREE.Vector3();
  private t = 0;

  /** `anchors` are points in the base (platform and dock tiles) the fish should gather around.
   *  With a `leash`, fish that fall that far behind every anchor pop back near one (the school
   *  that follows your boat out at sea). */
  constructor(count = 48, private anchors: () => readonly [number, number][] = () => [], private leash = 0) {
    const geo = fishGeometry();
    this.swim = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.swim.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSwim', this.swim);
    const mat = new THREE.MeshBasicMaterial({ color: '#12404c', transparent: true, opacity: 0.5, depthWrite: false });
    swimmable(mat);
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1; // after the water so silhouettes read through it
    for (let i = 0; i < count; i++) {
      const pos = this.randomSpot(new THREE.Vector3());
      // one in six is a big slow shape cruising deeper down, so the sea reads as more than bait fish
      const big = Math.random() < 0.16;
      this.fish.push({
        pos, target: this.randomSpot(new THREE.Vector3()), heading: Math.random() * Math.PI * 2, vel: 0, turn: 0,
        speed: big ? 0.4 + Math.random() * 0.3 : 0.6 + Math.random() * 0.7,
        scale: big ? 1.7 + Math.random() * 1.1 : 0.55 + Math.random() * 0.5,
        phase: Math.random() * 10, mode: 'wander', timer: 0,
        depth: big ? -0.85 - Math.random() * 0.6 : -0.35 - Math.random() * 0.5,
        pace: 1, paceGoal: 1, paceTimer: Math.random() * 2,
      });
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

  /** Nearest wandering fish within `maxDist`, sent to `at`. Returns its index or -1. */
  attract(at: THREE.Vector3, maxDist = 14) {
    let best = -1, bd = maxDist;
    this.fish.forEach((f, i) => {
      if (f.mode !== 'wander') return;
      const d = Math.hypot(f.pos.x - at.x, f.pos.z - at.z);
      if (d < bd) (bd = d), (best = i);
    });
    if (best >= 0) {
      const f = this.fish[best];
      f.mode = 'attract';
      f.target.set(at.x, 0, at.z);
    }
    return best;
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
    this.randomSpot(f.pos);
    f.mode = 'wander';
    f.vel = 0;
    this.randomSpot(f.target);
  }

  update(dt: number) {
    this.t += dt;
    const sw = this.swim.array as Float32Array;
    this.fish.forEach((f, i) => {
      if (f.mode === 'hidden') {
        this.m.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.m);
        return;
      }
      if (this.leash && f.mode === 'wander' && !this.anchors().some(([ax, az]) => Math.hypot(f.pos.x - ax, f.pos.z - az) < this.leash)) this.respawn(i);
      const dx = f.target.x - f.pos.x, dz = f.target.z - f.pos.z;
      const dist = Math.hypot(dx, dz);

      // wandering fish alternate short kicks, cruising and lazy glides
      f.paceTimer -= dt;
      if (f.paceTimer <= 0) {
        const r = Math.random();
        f.paceGoal = r < 0.2 ? 1.9 : r < 0.45 ? 0.3 : 1;
        f.paceTimer = f.paceGoal > 1 ? 0.35 + Math.random() * 0.3 : 1 + Math.random() * 2.5;
      }
      f.pace += (f.paceGoal - f.pace) * damp(f.paceGoal > f.pace ? 6 : 1.2, dt);

      let speed = f.speed * f.pace, turnRate = 1.4;
      if (f.mode === 'attract') (speed = dist < 0.6 ? 0 : Math.min(1.4, dist * 0.8)), (turnRate = 3.2);
      if (f.mode === 'flee') {
        (speed = 4), (turnRate = 7);
        f.timer -= dt;
        if (f.timer <= 0) (f.mode = 'wander'), this.randomSpot(f.target);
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
      f.phase += dt * (4 + effort * 14);
      sw[i * 3] = f.phase;
      sw[i * 3 + 1] = 0.05 + effort * 0.09;
      sw[i * 3 + 2] = THREE.MathUtils.clamp(-f.turn * 0.06, -0.12, 0.12); // bend into the turn

      this.e.set(0, f.heading, THREE.MathUtils.clamp(-f.turn * 0.08, -0.25, 0.25));
      this.q.setFromEuler(this.e);
      this.m.compose(f.pos, this.q, this.s.setScalar(f.scale));
      this.mesh.setMatrixAt(i, this.m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.swim.needsUpdate = true;
  }
}
