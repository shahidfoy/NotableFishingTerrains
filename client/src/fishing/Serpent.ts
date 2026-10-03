// Sea dragons: long, sinuous serpents that arch out of the water and slip back under it.
//
// The body is a single dynamic tube. The head steers, every ring behind it follows the ring in
// front (so the body traces the head's path like a real snake), and a travelling hump lifts
// stretches of it above the waterline. A maned, antlered head and whiskers ride on the front.
//
// Two roles share this class:
//  - ambient: once a Dragon Shrine stands, one surfaces now and then and circles far offshore
//  - hooked: the same model, driven by the fishing line, thrashing on the end of it

import * as THREE from 'three';
import { DRAGON_LOOKS, DragonLook } from '../data/dragons';
import { clamp, smoothstep } from '../util/math';
import { Particles, Ripples } from '../world/Effects';
import { Kit, shade } from '../world/Kit';

const N = 88; // rings along the body
const RS = 12; // vertices around each ring
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

type Mode = 'swim' | 'driven' | 'leave';

export class Serpent {
  readonly group = new THREE.Group();
  mode: Mode = 'swim';
  heading = 0;
  speed = 3.4;
  orbitR = 34;
  orbitDir = 1;
  /** Centre it circles: the base, or a sighting far out at sea. */
  cx = 0;
  cz = 0;
  life = 70;
  age = 0;
  sinkRate = 0;
  /** driven mode only: is the fish surging right now? */
  surge = false;

  private look: DragonLook;
  private d: number; // ring spacing
  private t = Math.random() * 40;
  private sink = 0;
  private px = new Float32Array(N);
  private py = new Float32Array(N);
  private pz = new Float32Array(N);
  private rad = new Float32Array(N);
  private sideX = new Float32Array(N);
  private sideZ = new Float32Array(N);
  private upX = new Float32Array(N);
  private upY = new Float32Array(N);
  private upZ = new Float32Array(N);
  private tube: THREE.Mesh;
  private maneMesh: THREE.Mesh;
  private head: THREE.Group;
  private whiskers: { g: THREE.Group; side: number; phase: number }[] = [];
  private foamT = 0;
  private foamCursor = 0;
  private breach = 0.6;

  constructor(readonly id: string, private particles: Particles, private ripples: Ripples) {
    this.look = DRAGON_LOOKS[id];
    this.d = this.look.length / (N - 1);

    // radius profile: a thick neck swelling into the body, then a long taper to a whip of a tail
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      const neck = 0.55 + 0.45 * smoothstep(0, 0.16, u);
      const taper = 1 - 0.93 * Math.pow(smoothstep(0.3, 1, u), 1.15);
      this.rad[i] = this.look.girth * neck * taper * (0.97 + 0.03 * Math.sin(i * 0.5));
    }

    this.tube = this.buildTube();
    this.maneMesh = this.buildMane();
    const built = this.buildHead();
    this.head = built;
    this.group.add(this.tube, this.maneMesh, this.head);
    this.group.visible = false;
    this.group.frustumCulled = false;
    this.initPose(0, 0, 0);
  }

  get visible() { return this.group.visible; }
  set visible(v: boolean) { this.group.visible = v; }
  get name() { return this.look.name; }
  /** Head position, for camera framing and debugging. */
  get headPos() { return new THREE.Vector3(this.px[0], this.py[0], this.pz[0]); }

  // ---------------------------------------------------------------- construction
  private buildTube() {
    const { body, belly, scale, glow } = this.look;
    const cBody = new THREE.Color(body), cBelly = new THREE.Color(belly), cScale = new THREE.Color(scale);
    const cGlow = glow ? new THREE.Color(glow) : null;
    const colors = new Float32Array(N * RS * 3);
    const c = new THREE.Color();
    for (let i = 0; i < N; i++) {
      for (let k = 0; k < RS; k++) {
        const a = (k / RS) * Math.PI * 2;
        const up = Math.sin(a); // +1 along the spine, -1 along the belly
        c.copy(cBody);
        c.lerp(cBelly, smoothstep(-0.15, -0.7, up));
        c.lerp(cScale, 0.55 * smoothstep(0.7, 1, up)); // dorsal stripe
        // scutes: a checker of slightly darker scales, and a dark band every third ring
        let f = ((i >> 1) + k) & 1 ? 0.93 : 1;
        if (i % 3 === 0) f *= 0.94;
        c.multiplyScalar(f);
        // bioluminescent spots down both flanks
        if (cGlow && (k === 0 || k === 6) && i % 6 === 2 && i > 6 && i < N - 12) c.copy(cGlow);
        const o = (i * RS + k) * 3;
        colors[o] = c.r; colors[o + 1] = c.g; colors[o + 2] = c.b;
      }
    }
    const idx: number[] = [];
    for (let i = 0; i < N - 1; i++) {
      for (let k = 0; k < RS; k++) {
        const a = i * RS + k, b = i * RS + ((k + 1) % RS), c2 = a + RS, d2 = b + RS;
        idx.push(a, c2, b, b, c2, d2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * RS * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(N * RS * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(idx);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0 });
    if (glow) { mat.emissive = new THREE.Color(glow); mat.emissiveIntensity = 0.06; }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
  }

  /** A jagged, flowing mane down the whole spine: two vertices per ring, root and tip. */
  private buildMane() {
    const [c0, c1] = this.look.mane.map((h) => new THREE.Color(h));
    const colors = new Float32Array(N * 2 * 3);
    for (let i = 0; i < N; i++) {
      colors.set([c0.r, c0.g, c0.b], i * 6);
      colors.set([c1.r, c1.g, c1.b], i * 6 + 3);
    }
    const idx: number[] = [];
    for (let i = 0; i < N - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
  }

  /** Head in local space: +z forward, +y up. Built once, moved and aimed every frame. */
  private buildHead() {
    const L = this.look;
    const k = new Kit();
    k.ao = 0.1;
    const body = L.body, dark = shade(L.scale, 0.8);
    // skull, long deer-like snout, and a lower jaw hanging a little open
    k.sphere(0.55, body, { y: 0.05, z: 0.25, sx: 0.9, sy: 0.85, sz: 1.15 }, 14, 10);
    k.sphere(0.34, body, { y: -0.02, z: 1.2, sy: 0.72, sz: 2.0 }, 12, 8);
    k.sphere(0.27, body, { y: -0.03, z: 1.95, sy: 0.7, sz: 1.3 }, 10, 8);
    k.sphere(0.27, L.belly, { y: -0.34, z: 1.15, sy: 0.45, sz: 2.1, rx: 0.1 }, 10, 8);
    k.box(0.32, 0.09, 1.6, '#3a1a22', { y: -0.2, z: 1.3 }); // the dark of the mouth
    for (const s of [-1, 1]) for (let j = 0; j < 5; j++) {
      k.cone(0.035, 0.17, '#fbf7ea', { x: s * 0.23, y: -0.27, z: 0.75 + j * 0.3, rx: Math.PI }, 4); // upper fangs
      if (j % 2 === 0) k.cone(0.03, 0.12, '#fbf7ea', { x: s * 0.19, y: -0.3, z: 0.85 + j * 0.27 }, 4);
    }
    for (const s of [-1, 1]) {
      k.sphere(0.05, dark, { x: s * 0.1, y: 0.04, z: 2.18 }, 6, 5); // nostrils
      k.sphere(0.13, shade(L.body, 0.8), { x: s * 0.36, y: 0.36, z: 0.55, sx: 1.3, sy: 0.4, sz: 1.7 }, 8, 6); // brow ridge
      k.sphere(0.11, L.eye, { x: s * 0.44, y: 0.25, z: 0.6 }, 8, 6, true); // eyes glow
      k.box(0.03, 0.17, 0.05, '#20120e', { x: s * 0.53, y: 0.25, z: 0.64 }); // slit pupil
    }
    k.sphere(0.11, L.belly, { y: 0.09, z: 2.1, sx: 1.1 }, 8, 6);
    // antlers: a swept main beam with tines, like a stag's
    for (const s of [-1, 1]) {
      const v = (x: number, y: number, z: number) => new THREE.Vector3(s * x, y, z);
      k.beam(v(0.28, 0.5, 0.05), v(0.5, 1.1, -0.7), 0.22, L.horn);
      k.beam(v(0.5, 1.1, -0.7), v(0.9, 1.55, -1.4), 0.16, L.horn);
      k.beam(v(0.42, 0.85, -0.38), v(0.62, 1.4, -0.12), 0.12, L.horn);
      k.beam(v(0.66, 1.3, -1.05), v(1.05, 1.5, -0.7), 0.1, L.horn);
      // fanned cheek frills
      for (let f = 0; f < 4; f++) k.beam(v(0.5, -0.02, 0.15), v(0.95 + f * 0.1, 0.18 - f * 0.2, -0.8 - f * 0.3), 0.08, f % 2 ? L.mane[1] : L.mane[0]);
    }
    const group = new THREE.Group();
    const mesh = k.build({ castShadow: false, receiveShadow: false, material: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0 }) });
    group.add(mesh);
    // whiskers: long, springy, each on a pivot so they can trail and sway
    for (const s of [-1, 1]) for (let w = 0; w < 2; w++) {
      const wk = new Kit();
      const pts: THREE.Vector3[] = [];
      for (let j = 0; j <= 6; j++) {
        const t = j / 6;
        pts.push(new THREE.Vector3(s * (0.15 + 0.7 * t * (w ? 1.3 : 0.8)), -0.9 * t * t * (w ? 1.4 : 1), -L.whiskerLen * t));
      }
      for (let j = 0; j < pts.length - 1; j++) wk.beam(pts[j], pts[j + 1], 0.09 * (1 - j / 9), L.whisker);
      const pivot = new THREE.Group();
      pivot.add(wk.build({ castShadow: false, receiveShadow: false, material: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }) }));
      pivot.position.set(s * 0.18, -0.06 - w * 0.06, 2.05);
      group.add(pivot);
      this.whiskers.push({ g: pivot, side: s, phase: w * 1.9 + (s > 0 ? 0 : 0.8) });
    }
    group.scale.setScalar(this.look.girth * 1.5);
    return group;
  }

  // ---------------------------------------------------------------- state
  /** Lay the body out straight behind the head. */
  initPose(x: number, z: number, heading: number) {
    this.heading = heading;
    for (let i = 0; i < N; i++) {
      this.px[i] = x - Math.sin(heading) * this.d * i;
      this.pz[i] = z - Math.cos(heading) * this.d * i;
      this.py[i] = -1;
    }
    this.sink = 0;
    this.sinkRate = 0;
    this.age = 0;
    this.pose(0);
  }

  /** Driven mode: the fishing line owns the head. */
  drive(x: number, z: number, heading: number) {
    this.mode = 'driven';
    this.heading = heading;
    const wave = Math.sin(this.t * (this.surge ? 9 : 2.6)) * (this.surge ? 1.6 : 0.35);
    this.px[0] = x + Math.cos(heading) * wave;
    this.pz[0] = z - Math.sin(heading) * wave;
  }

  // ---------------------------------------------------------------- per frame
  update(dt: number) {
    if (!this.group.visible) return;
    this.t += dt;
    this.age += dt;

    if (this.mode !== 'driven') this.steer(dt);
    this.follow();
    this.pose(dt);

    if (this.sinkRate > 0) {
      this.sink += this.sinkRate * dt;
      if (this.sink > 5) this.group.visible = false;
    }
  }

  private steer(dt: number) {
    const x = this.px[0], z = this.pz[0];
    const leaving = this.mode === 'leave' || this.age > this.life;
    const R = leaving ? 140 : this.orbitR + 5 * Math.sin(this.age * 0.11);
    const ang = Math.atan2(z - this.cz, x - this.cx);
    // aim at a point a little further along the orbit: that keeps it circling its centre
    const la = ang + this.orbitDir * 0.55;
    const want = Math.atan2(this.cx + Math.cos(la) * R - x, this.cz + Math.sin(la) * R - z);
    const turn = clamp(wrap(want - this.heading) * 1.1, -0.7, 0.7);
    // the weave is what makes it read as a snake: the head swings, the body traces the S
    this.heading += (turn + Math.sin(this.t * 1.7) * 0.5) * dt;
    this.px[0] = x + Math.sin(this.heading) * this.speed * dt;
    this.pz[0] = z + Math.cos(this.heading) * this.speed * dt;
    if (leaving && this.mode === 'swim' && Math.hypot(this.px[0] - this.cx, this.pz[0] - this.cz) > 100) this.group.visible = false;
  }

  /** Every ring keeps a fixed distance from the ring ahead of it. */
  private follow() {
    for (let i = 1; i < N; i++) {
      let dx = this.px[i] - this.px[i - 1], dz = this.pz[i] - this.pz[i - 1];
      const len = Math.hypot(dx, dz) || 1e-4;
      dx /= len; dz /= len;
      this.px[i] = this.px[i - 1] + dx * this.d;
      this.pz[i] = this.pz[i - 1] + dz * this.d;
    }
  }

  /** Heights, then ring frames, then the vertex buffers. */
  private pose(dt: number) {
    const t = this.t;
    const driven = this.mode === 'driven';
    const wl = 6 + this.look.length * 0.1; // hump wavelength: several arches along the body
    const want = driven ? (this.surge ? 1 : 0.6) : 0.55 + 0.45 * Math.sin(t * 0.35 + this.look.length);
    this.breach += (want - this.breach) * Math.min(1, dt * 2);
    const headY = 1.25 + 0.45 * Math.sin(t * 1.1) + (driven && this.surge ? 0.6 : 0);
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      const s = i * this.d;
      const h = Math.pow(0.5 + 0.5 * Math.sin(t * (driven ? 2.2 : 1.5) - (s * Math.PI * 2) / wl), 1.1);
      let y = -1.2 + this.breach * 3.2 * h * this.look.girth;
      y = headY + (y - headY) * smoothstep(0, 14, i); // the neck rises smoothly to the head
      y -= 1.8 * smoothstep(0.8, 1, u); // the tail slips under
      this.py[i] = y - this.sink;
    }

    // frames
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
      let tx = this.px[a] - this.px[b], ty = this.py[a] - this.py[b], tz = this.pz[a] - this.pz[b];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      let sx = tz, sz = -tx;
      const sl = Math.hypot(sx, sz);
      if (sl < 1e-4) { sx = 1; sz = 0; } else { sx /= sl; sz /= sl; }
      this.sideX[i] = sx; this.sideZ[i] = sz;
      this.upX[i] = ty * sz;
      this.upY[i] = tz * sx - tx * sz;
      this.upZ[i] = -ty * sx;
    }

    // tube
    const pos = this.tube.geometry.attributes.position as THREE.BufferAttribute;
    const nrm = this.tube.geometry.attributes.normal as THREE.BufferAttribute;
    for (let i = 0; i < N; i++) {
      const r = this.rad[i];
      for (let k = 0; k < RS; k++) {
        const a = (k / RS) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a) * 0.94;
        const nx = ca * this.sideX[i] + sa * this.upX[i];
        const ny = sa * this.upY[i];
        const nz = ca * this.sideZ[i] + sa * this.upZ[i];
        const o = i * RS + k;
        pos.setXYZ(o, this.px[i] + nx * r, this.py[i] + ny * r, this.pz[i] + nz * r);
        nrm.setXYZ(o, nx, ny, nz);
      }
    }
    pos.needsUpdate = true;
    nrm.needsUpdate = true;

    // mane: alternate tall and short spikes, streaming back and swaying from side to side
    const mp = this.maneMesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      const r = this.rad[i];
      const big = this.look.girth * (0.75 * (1 - smoothstep(0, 0.25, u)) + 0.45 * (1 - smoothstep(0.1, 0.95, u)) + 0.1);
      const hgt = big * (i % 2 ? 1 : 0.45);
      const sway = Math.sin(t * 3 - i * 0.55) * 0.45 * hgt;
      const rootX = this.px[i] + this.upX[i] * r * 0.92, rootY = this.py[i] + this.upY[i] * r * 0.92, rootZ = this.pz[i] + this.upZ[i] * r * 0.92;
      mp.setXYZ(i * 2, rootX, rootY, rootZ);
      mp.setXYZ(
        i * 2 + 1,
        rootX + this.upX[i] * hgt * 0.85 + this.sideX[i] * sway,
        rootY + this.upY[i] * hgt * 0.85,
        rootZ + this.upZ[i] * hgt * 0.85 + this.sideZ[i] * sway,
      );
    }
    mp.needsUpdate = true;

    // head sits on ring 0, aimed along the first stretch of body
    const hx = this.px[0] - this.px[2], hy = this.py[0] - this.py[2], hz = this.pz[0] - this.pz[2];
    const hl = Math.hypot(hx, hy, hz) || 1;
    this.head.position.set(this.px[0] + (hx / hl) * 0.15, this.py[0], this.pz[0] + (hz / hl) * 0.15);
    this.head.lookAt(this.head.position.x + hx / hl, this.head.position.y + hy / hl, this.head.position.z + hz / hl);
    for (const w of this.whiskers) {
      w.g.rotation.y = w.side * (0.25 + 0.2 * Math.sin(t * 2.1 + w.phase));
      w.g.rotation.x = 0.1 * Math.sin(t * 1.6 + w.phase * 2);
    }

    if (dt > 0) this.foam(dt);
  }

  /** White water where the body cuts the surface. */
  private foam(dt: number) {
    this.foamT += dt;
    if (this.foamT < 0.08) return;
    this.foamT = 0;
    let emitted = 0;
    for (let n = 0; n < N && emitted < 4; n++) {
      const i = (this.foamCursor + n * 3) % N;
      const r = this.rad[i];
      if (Math.abs(this.py[i]) > r * 0.85 || this.py[i] < -r * 0.9) continue;
      const side = Math.random() < 0.5 ? -1 : 1;
      const x = this.px[i] + this.sideX[i] * r * side, z = this.pz[i] + this.sideZ[i] * r * side;
      this.particles.emit({ x, y: 0.05, z, vx: this.sideX[i] * side * 0.4, vz: this.sideZ[i] * side * 0.4, life: 1.1, size: 0.55, grow: 0.7, drag: 0.8, alpha: 0.5 });
      if (emitted === 0 && Math.random() < 0.3) this.ripples.spawn(x, z, 2.6, 1.4, 0.45);
      emitted++;
    }
    this.foamCursor = (this.foamCursor + 1) % 3;
  }
}

// ------------------------------------------------------------------ the sea's dragons
const NAMES: Record<string, string> = Object.fromEntries(Object.values(DRAGON_LOOKS).map((l) => [l.id, l.name]));

/**
 * Owns every serpent in the scene. Ambient ones drift past on their own once a Dragon Shrine
 * stands; a hooked dragon is the same model driven by the fight.
 */
export class DragonSea {
  onAppear?: (id: string, name: string) => void;
  private ambient = new Map<string, Serpent>();
  private hookedPool = new Map<string, Serpent>();
  private current: Serpent | null = null;
  private hooked: Serpent | null = null;
  private timer = 60 + Math.random() * 60;

  constructor(private scene: THREE.Scene, private particles: Particles, private ripples: Ripples, private enabled: () => boolean) {}

  /** Is a dragon circling within sight right now? Fishing gives mythic odds a boost while so. */
  get present() {
    return !!this.current && this.current.visible && this.current.age < this.current.life;
  }
  get active() { return this.current; }
  get names() { return NAMES; }

  private get(pool: Map<string, Serpent>, id: string) {
    let s = pool.get(id);
    if (!s) {
      s = new Serpent(id, this.particles, this.ripples);
      pool.set(id, s);
      this.scene.add(s.group);
    }
    return s;
  }

  /** Bring a dragon up. `at` lets debugging drop one right where the camera is looking. */
  spawn(id: string, at?: { x: number; z: number; heading?: number }) {
    if (this.current) this.current.visible = false;
    const s = this.get(this.ambient, id);
    const a = Math.random() * Math.PI * 2;
    const x = at?.x ?? Math.cos(a) * 88, z = at?.z ?? Math.sin(a) * 88;
    s.mode = 'swim';
    s.cx = s.cz = 0;
    s.orbitR = 30 + Math.random() * 14;
    s.orbitDir = Math.random() < 0.5 ? 1 : -1;
    s.life = 55 + Math.random() * 35;
    // start out heading roughly inward, so it swims into view out of the haze
    s.initPose(x, z, at?.heading ?? Math.atan2(-x, -z) + (Math.random() - 0.5) * 0.8);
    s.visible = true;
    this.current = s;
    this.onAppear?.(id, s.name);
    return s;
  }

  // ---- hooked
  hook(id: string, x: number, z: number, heading: number) {
    if (this.hooked) this.hooked.visible = false;
    // the dragon circling offshore *is* the one that took the bait: don't show two of it
    if (this.current && this.current.id === id) this.current.visible = false;
    const s = this.get(this.hookedPool, id);
    s.mode = 'driven';
    s.surge = false;
    s.initPose(x, z, heading);
    s.mode = 'driven';
    s.visible = true;
    this.hooked = s;
  }
  drive(x: number, z: number, heading: number, surge: boolean) {
    if (!this.hooked) return;
    this.hooked.surge = surge;
    this.hooked.drive(x, z, heading);
  }
  /** The fight is over: it dives away (landed or lost). */
  release() {
    if (!this.hooked) return;
    this.hooked.mode = 'leave';
    this.hooked.sinkRate = 3;
    this.hooked = null;
  }

  update(dt: number) {
    if (this.enabled() && !this.present) {
      this.timer -= dt;
      if (this.timer <= 0) {
        const looks = Object.values(DRAGON_LOOKS).filter((l) => l.weight > 0);
        let r = Math.random() * looks.reduce((a, l) => a + l.weight, 0);
        const pick = looks.find((l) => (r -= l.weight) <= 0) ?? looks[0];
        this.spawn(pick.id);
        this.timer = 150 + Math.random() * 200;
      }
    }
    for (const s of this.ambient.values()) s.update(dt);
    for (const s of this.hookedPool.values()) s.update(dt);
  }
}
