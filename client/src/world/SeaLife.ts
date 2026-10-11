// Ocean legend sightings. While you are out at sea, now and then one of the legendary or mythic
// sea creatures surfaces somewhere near the boat and stays a couple of minutes: a whale spouting,
// a ghostly marlin glinting under the surface, kraken arms breaking water, a turtle with an
// island on its back, or the World Serpent itself. Fishing within SIGHT_RADIUS of one makes that
// creature far likelier to take the bait (see Fishing.rollSpecies) — if your gear can hold it.
// The whales, the siren ray, the kraken and the turtle use the Blender-built models in
// creatures.glb when it has loaded (fishing/Creatures.ts), and their old shapes otherwise.
// After dark the night legends surface instead of some of these: an aurora ray, a whale full of
// stars, a jellyfish the size of a house; each one lights up the sea for metres around (Glow.ts).

import * as THREE from 'three';
import { SEA_BOUND, SPECIES, Species } from '../data/content';
import { sonarSightings } from '../data/ships';
import { palm } from '../city/props';
import { creatureGeometry, creatureMotion, motionStyle, preloadCreatures } from '../fishing/Creatures';
import { fishGeometry, swimmable } from '../fishing/FishSchool';
import { Serpent } from '../fishing/Serpent';
import { mulberry32 } from '../util/math';
import { Particles, Ripples } from './Effects';
import { glowAt, isNight } from './Glow';
import { islandPalm } from './flora';
import { Kit, disposeGroup } from './Kit';
import { groundHeight } from './Terrain';

type Look = 'whale' | 'glow' | 'kraken' | 'turtle' | 'serpent' | 'lumen';
const LOOK: Record<string, Look> = {
  whitewhale: 'whale', narwhal: 'whale', seakraken: 'kraken', islandturtle: 'turtle', worldserpent: 'serpent', sirenray: 'glow', ghostmarlin: 'glow',
  auroraray: 'lumen', starwhale: 'lumen', phantommedusa: 'lumen',
};
/** The night legends: whose model each one wears, how big, how far down it swims, how wide it circles. */
const LUMEN: Record<string, { model: string; scale: number; y: number; R: number; speed: number; beat: number }> = {
  auroraray: { model: 'sirenray', scale: 5.5, y: -0.6, R: 8, speed: 2.6, beat: 4 },
  starwhale: { model: 'whitewhale', scale: 10, y: -1.2, R: 11, speed: 2, beat: 2.6 },
  phantommedusa: { model: 'jelly', scale: 8, y: -0.5, R: 3, speed: 0.6, beat: 3 },
};
/** Species that only ever show as sightings, never as shadows in the school. */
export const SIGHTING_IDS = new Set(Object.keys(LOOK));
/** Fish within this many metres of a sighting to have a real shot at it. */
export const SIGHT_RADIUS = 24;

export interface Sighting {
  species: Species;
  x: number;
  z: number;
  look: Look;
  age: number;
  life: number;
  /** 0 while it's around, then counts up to 1 as it slips away. */
  fade: number;
  obj: THREE.Group;
  /** Where the creature itself is right now (it circles its spot). */
  at: THREE.Vector3;
  ang: number;
  dir: number;
  spoutT: number;
  swim?: THREE.Vector3;
  /** A night legend's halo shell, moving with its body. */
  halo?: THREE.Vector3;
  mats: THREE.Material[];
  arms?: THREE.Group[][];
  flippers?: THREE.Object3D[];
  serpent?: Serpent;
}

/**
 * A creature's own model seen through the water: painted but tinted toward the sea and see-through.
 * `lit` false draws it unlit, for the glowing legends.
 */
function seen(id: string, scale: number, opacity: number, tint = '#bfe3e3', lit = true, glow = false) {
  const geo = creatureGeometry(id);
  if (!geo) return null;
  const params = { vertexColors: !glow, color: tint, transparent: true, opacity, depthWrite: false };
  const mat = lit
    ? new THREE.MeshStandardMaterial({ ...params, roughness: 0.7 })
    : new THREE.MeshBasicMaterial({ ...params, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending, fog: !glow });
  const fx = creatureMotion(mat);
  fx.uStyle.value = motionStyle(id);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.setScalar(scale);
  mesh.renderOrder = 1;
  return { mesh, mat, swim: fx.uSwim.value };
}

function silhouette(color: string, opacity: number, scale: number) {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
  const swim = swimmable(mat);
  const mesh = new THREE.Mesh(fishGeometry(), mat);
  mesh.scale.setScalar(scale);
  mesh.renderOrder = 1; // after the water, so it reads as a shape beneath the surface
  return { mesh, mat, swim: swim.value };
}

export class SeaLife {
  group = new THREE.Group();
  list: Sighting[] = [];
  onSight?: (s: Sighting) => void;
  /** Your ship's sonar level: legends surface more often and their hotspots are easier to find. */
  sonar = 0;
  private timer = 25;
  private t = 0;

  constructor(private particles: Particles, private ripples: Ripples) {
    preloadCreatures();
  }

  /** The sea creatures that could surface this far out. */
  private eligible(off: number) {
    return SPECIES.filter((s) => s.sea && LOOK[s.id] && (s.minOff ?? 0) <= off && (!s.night || isNight()) && !this.list.some((x) => x.species === s));
  }

  /** Bring something up somewhere around `near` (a message in a bottle can force one). */
  spawnNear(near: THREE.Vector3): Sighting | null {
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2, d = 45 + Math.random() * 50;
      const x = near.x + Math.cos(a) * d, z = near.z + Math.sin(a) * d;
      const off = Math.hypot(x, z);
      if (off > SEA_BOUND - 30 || off < 120) continue;
      if ([0, 1, 2, 3].some((k) => groundHeight(x + Math.cos(k * 1.57) * 14, z + Math.sin(k * 1.57) * 14) > -4)) continue;
      const pool = this.eligible(off);
      if (!pool.length) continue;
      // after dark the night legends are what you mostly see
      const w = pool.map((s) => (s.rarity === 'mythic' ? 1 : 3) * (s.night ? 3 : 1));
      let r = Math.random() * w.reduce((p, q) => p + q, 0);
      const species = pool.find((_, k) => (r -= w[k]) <= 0) ?? pool[0];
      const s = this.build(species, x, z);
      this.list.push(s);
      this.onSight?.(s);
      return s;
    }
    return null;
  }

  private build(species: Species, x: number, z: number): Sighting {
    const look = LOOK[species.id];
    const obj = new THREE.Group();
    const s: Sighting = { species, x, z, look, age: 0, life: 130 + Math.random() * 70, fade: 0, obj, at: new THREE.Vector3(x, 0, z), ang: Math.random() * 6.28, dir: Math.random() < 0.5 ? 1 : -1, spoutT: 2, mats: [] };
    if (look === 'whale') {
      const big = species.id === 'whitewhale';
      const sil = seen(species.id, big ? 11 : 6.5, 0.62) ?? silhouette(big ? '#dfe8e6' : '#12404c', big ? 0.5 : 0.55, big ? 11 : 6.5);
      obj.add(sil.mesh);
      s.mats.push(sil.mat);
      s.swim = sil.swim;
    } else if (look === 'glow') {
      const scale = species.id === 'sirenray' ? 5 : 4.2;
      const sil = seen(species.id, scale, 0.75, '#ffffff', false) ?? silhouette(species.color, 0.65, scale);
      obj.add(sil.mesh);
      s.mats.push(sil.mat);
      s.swim = sil.swim;
    } else if (look === 'lumen') {
      // lit from within: an additive glow in the legend's own colour, with a fainter halo shell
      const L = LUMEN[species.id];
      const glow = species.glow ?? species.color;
      const body = seen(L.model, L.scale, 0.9, glow, false, true) ?? silhouette(glow, 0.8, L.scale);
      if (body.mat instanceof THREE.MeshBasicMaterial) (body.mat.blending = THREE.AdditiveBlending), (body.mat.fog = false);
      const halo = seen(L.model, L.scale * 1.12, 0.3, glow, false, true);
      obj.add(body.mesh);
      s.mats.push(body.mat);
      if (halo) {
        obj.add(halo.mesh);
        s.mats.push(halo.mat);
        s.halo = halo.swim;
      }
      s.swim = body.swim;
    } else if (look === 'kraken') {
      const sil = seen('kraken_body', 8, 0.6, '#c99aa2') ?? silhouette('#3a0f1c', 0.55, 8);
      obj.add(sil.mesh);
      s.mats.push(sil.mat);
      // arm segments from the pack (suckers and all) taper geometrically so every joint meets
      const armGeo = creatureGeometry('kraken_arm'), tipGeo = creatureGeometry('kraken_tip');
      const armMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, transparent: true });
      if (armGeo) s.mats.push(armMat);
      const mat = new THREE.MeshStandardMaterial({ color: species.color, roughness: 0.45, transparent: true });
      const sucker = new THREE.MeshStandardMaterial({ color: '#f0b8b0', roughness: 0.6, transparent: true });
      s.mats.push(mat, sucker);
      s.arms = [];
      for (let a = 0; a < 6; a++) {
        const base = new THREE.Group();
        const ang = (a / 6) * Math.PI * 2;
        base.position.set(Math.cos(ang) * 3.6, -1.2, Math.sin(ang) * 3.6);
        base.rotation.y = -ang + Math.PI / 2;
        obj.add(base);
        const chain: THREE.Group[] = [];
        let parent: THREE.Object3D = base;
        for (let j = 0; j < 7; j++) {
          const seg = new THREE.Group();
          if (armGeo && tipGeo) {
            const r = 0.48 * 0.83 ** j;
            const m = new THREE.Mesh(j === 6 ? tipGeo : armGeo, armMat);
            m.scale.set(r, 1, r);
            m.castShadow = true;
            seg.add(m);
          } else {
            const r0 = 0.42 * (1 - j / 7.5), r1 = 0.42 * (1 - (j + 1) / 7.5);
            const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, 1, 8), mat);
            m.position.y = 0.5;
            m.castShadow = true;
            const dot = new THREE.Mesh(new THREE.SphereGeometry(r0 * 0.4, 6, 4), sucker);
            dot.position.set(0, 0.4, r0 * 0.85);
            seg.add(m, dot);
          }
          seg.position.y = j === 0 ? 0 : 1;
          parent.add(seg);
          chain.push(seg);
          parent = seg;
        }
        s.arms.push(chain);
      }
    } else if (look === 'turtle') {
      // Aspidochelone: a turtle so old an island has grown on its shell
      const k = new Kit();
      const shellGeo = creatureGeometry('turtle_shell');
      const rng = mulberry32(7);
      if (shellGeo) {
        // scutes, barnacles, plastron, head and a sandy islet, all in one model; palms on top
        k.addBaked(shellGeo);
        islandPalm(k, -0.3, 1.6, 0.2, rng, 0.75);
        islandPalm(k, 0.8, 1.55, -0.5, rng, 0.6);
      } else {
      k.add(new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), '#5f7a4a', { sx: 4.4, sy: 1.5, sz: 3.6 });
      k.add(new THREE.CylinderGeometry(4.5, 4.5, 0.25, 22), '#c9b48a', { sx: 1, sz: 0.82, y: -0.05 });
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        k.add(new THREE.CylinderGeometry(0.9, 1.1, 0.12, 6), '#4f6a3e', { x: Math.cos(a) * 2.4, y: 0.95, z: Math.sin(a) * 2, rx: Math.sin(a) * 0.4, rz: -Math.cos(a) * 0.4 });
      }
      k.add(new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), '#e6d6a6', { y: 1.2, sx: 2.2, sy: 0.7, sz: 1.8 });
      k.sphere(1.1, '#7a9a5a', { x: 5, y: 0.1, sz: 0.85 }, 12, 8);
      k.sphere(0.16, '#1c140e', { x: 5.8, y: 0.45, z: 0.5 }, 6, 5);
      k.sphere(0.16, '#1c140e', { x: 5.8, y: 0.45, z: -0.5 }, 6, 5);
      palm(k, -0.3, 1.6, 0.2, rng, 1.2);
      palm(k, 0.8, 1.5, -0.5, rng, 0.9);
      }
      const shell = k.build();
      shell.position.y = -0.55;
      obj.add(shell);
      s.flippers = [];
      const finR = creatureGeometry('turtle_flipper_r'), finL = creatureGeometry('turtle_flipper_l');
      const fm = finR && finL
        ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, transparent: true })
        : new THREE.MeshStandardMaterial({ color: '#7a9a5a', roughness: 0.7, transparent: true });
      s.mats.push(fm); // the shell uses the shared Kit material: it just sinks away instead of fading
      for (const [fx, fz] of [[2.6, 3], [2.6, -3], [-2.8, 2.6], [-2.8, -2.6]]) {
        const p = new THREE.Group();
        p.position.set(fx, -0.6, fz);
        if (finR && finL) {
          // paddles reach out from under the shell, the hind pair smaller
          const f = new THREE.Mesh(fz > 0 ? finR : finL, fm);
          f.position.z = -Math.sign(fz) * 0.4;
          f.scale.setScalar(fx > 0 ? 1 : 0.65);
          f.castShadow = true;
          p.add(f);
        } else {
          const f = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.2, 1), fm);
          f.position.z = Math.sign(fz) * 1;
          f.rotation.y = Math.sign(fz) * 0.5;
          p.add(f);
        }
        obj.add(p);
        s.flippers.push(p);
      }
    } else {
      const sp = new Serpent('worldserpent', this.particles, this.ripples);
      sp.cx = x;
      sp.cz = z;
      sp.orbitR = 14;
      sp.speed = 4.2;
      sp.life = 1e9;
      sp.initPose(x + 14, z, 0);
      sp.visible = true;
      obj.add(sp.group);
      s.serpent = sp;
    }
    this.group.add(obj);
    return s;
  }

  /** The creature surfacing within reach of a cast at (x, z), if any. */
  hotspotAt(x: number, z: number): Species | null {
    for (const s of this.list) if (!s.fade && Math.hypot(s.x - x, s.z - z) < SIGHT_RADIUS + 5 * this.sonar) return s.species;
    return null;
  }

  /** It took the bait (or you sailed home): let it go. */
  end(speciesId?: string) {
    for (const s of this.list) if (!speciesId || s.species.id === speciesId) this.leave(s);
  }

  private leave(s: Sighting) {
    if (s.fade) return;
    s.fade = 0.001;
    if (s.serpent) {
      s.serpent.mode = 'leave';
      s.serpent.sinkRate = 2.5;
    }
  }

  private remove(s: Sighting) {
    this.group.remove(s.obj);
    if (s.serpent) s.serpent.group.removeFromParent();
    disposeGroup(s.obj);
    for (const m of s.mats) m.dispose();
    this.list = this.list.filter((x) => x !== s);
  }

  update(dt: number, boat: THREE.Vector3 | null) {
    this.t += dt;
    if (boat) {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.timer = (45 + Math.random() * 45) / sonarSightings(this.sonar);
        if (this.list.length < 2 && Math.hypot(boat.x, boat.z) > 110) this.spawnNear(boat);
      }
    }
    for (const s of [...this.list]) {
      s.age += dt;
      if (!boat || s.age > s.life || (boat && Math.hypot(boat.x - s.x, boat.z - s.z) > 420)) this.leave(s);
      if (s.species.night && !isNight()) this.leave(s); // gone with the dawn
      if (s.fade) {
        s.fade += dt / 3;
        for (const m of s.mats) (m as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - s.fade) * ((m as THREE.MeshBasicMaterial).userData.o ??= (m as THREE.MeshBasicMaterial).opacity);
        if (s.fade >= 1) {
          this.remove(s);
          continue;
        }
      }
      this.animate(s, dt);
    }
  }

  private animate(s: Sighting, dt: number) {
    const t = this.t;
    const sink = s.fade * 4;
    if (s.serpent) {
      s.serpent.update(dt);
      s.at.copy(s.serpent.headPos).setY(0);
      return;
    }
    const lumen = LUMEN[s.species.id];
    const R = lumen ? lumen.R : s.look === 'whale' ? 10 : s.look === 'glow' ? 7 : s.look === 'turtle' ? 11 : 1.2;
    const speed = lumen ? lumen.speed : s.look === 'glow' ? 3 : s.look === 'whale' ? 2.2 : 1.4;
    s.ang += (s.dir * speed * dt) / R;
    const x = s.x + Math.cos(s.ang) * R, z = s.z + Math.sin(s.ang) * R;
    // heading along the circle (tangent), in the same yaw convention as the fish (0 = +z)
    const yaw = Math.atan2(-Math.sin(s.ang) * s.dir, Math.cos(s.ang) * s.dir);
    s.at.set(x, 0, z);
    const sil = s.obj.children[0];
    if (s.look === 'lumen' && lumen) {
      const glow = s.species.glow ?? s.species.color;
      const jelly = lumen.model === 'jelly';
      s.obj.position.set(x, lumen.y - sink + (jelly ? Math.sin(t * 0.8) * 0.2 : 0), z);
      s.obj.rotation.y = jelly ? s.obj.rotation.y + dt * 0.15 : yaw;
      if (s.swim) {
        s.swim.x += dt * lumen.beat;
        s.swim.y = jelly ? 0.12 : 0.1;
        s.halo?.copy(s.swim);
      }
      // the sea lights up around it, breathing with its pulse
      const pulse = 0.8 + 0.2 * Math.sin(t * 1.6);
      glowAt(x, z, sil.scale.x * 1.5, 1.5 * pulse * (1 - s.fade), glow);
      glowAt(x, z, sil.scale.x * 3.2, 0.35 * (1 - s.fade), glow);
      // motes of light drift up off it
      if (Math.random() < dt * 14) {
        const a = Math.random() * 6.28, r = Math.random() * sil.scale.x * 0.5;
        this.particles.emit({ x: x + Math.cos(a) * r, y: 0.1, z: z + Math.sin(a) * r, vy: 0.5 + Math.random() * 0.8, vx: (Math.random() - 0.5) * 0.3, vz: (Math.random() - 0.5) * 0.3, life: 1.6, size: 0.22, color: glow, alpha: 0.95 });
      }
      s.spoutT -= dt;
      if (s.spoutT <= 0) {
        s.spoutT = 5 + Math.random() * 4;
        if (lumen.model === 'whitewhale') {
          // a spout of glittering spray, like a fountain of stars
          const fx = Math.sin(yaw), fz = Math.cos(yaw);
          const hx = x + fx * sil.scale.x * 0.35, hz = z + fz * sil.scale.x * 0.35;
          for (let i = 0; i < 40; i++) this.particles.emit({ x: hx + (Math.random() - 0.5) * 0.4, y: 0.2, z: hz + (Math.random() - 0.5) * 0.4, vx: (Math.random() - 0.5) * 1.4, vy: 5.5 + Math.random() * 2.5, vz: (Math.random() - 0.5) * 1.4, grav: 5, drag: 0.6, life: 1.8, size: 0.3, color: i % 3 ? glow : '#ffffff', alpha: 0.95 });
          this.ripples.spawn(hx, hz, 5, 1.8, 0.6);
        } else this.ripples.spawn(x, z, sil.scale.x * 0.6, 2.2, 0.4);
      }
    } else if (s.look === 'whale' || s.look === 'glow') {
      s.obj.position.set(x, (s.look === 'whale' ? -1.1 : -0.5) - sink, z);
      s.obj.rotation.y = yaw;
      if (s.swim) {
        s.swim.x += dt * (s.look === 'whale' ? 3 : 8);
        s.swim.y = 0.08;
      }
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      s.spoutT -= dt;
      if (s.look === 'whale' && s.spoutT <= 0) {
        // a spout from the blowhole, then a lazy ring
        s.spoutT = 4 + Math.random() * 4;
        const hx = x + fx * (sil.scale.x * 0.35), hz = z + fz * (sil.scale.x * 0.35);
        const big = s.species.id === 'whitewhale';
        for (let i = 0; i < (big ? 34 : 20); i++) this.particles.emit({ x: hx + (Math.random() - 0.5) * 0.4, y: 0.2, z: hz + (Math.random() - 0.5) * 0.4, vx: (Math.random() - 0.5) * 1.2, vy: (big ? 6 : 4.5) + Math.random() * 2.5, vz: (Math.random() - 0.5) * 1.2, grav: 5, drag: 0.6, life: 1.6, size: 0.45, grow: 0.5, alpha: 0.85 });
        this.ripples.spawn(hx, hz, big ? 5 : 3.4, 1.8, 0.6);
      }
      if (s.look === 'glow') {
        if (Math.random() < dt * 8) this.particles.emit({ x: x + (Math.random() - 0.5) * 3, y: 0.15, z: z + (Math.random() - 0.5) * 3, vy: 0.8, life: 1, size: 0.18, color: s.species.color, alpha: 0.9 });
        if (s.spoutT <= 0) {
          s.spoutT = 5 + Math.random() * 5;
          this.particles.splash(x + fx * 2, z + fz * 2, 18, 1.2);
          this.ripples.spawn(x + fx * 2, z + fz * 2, 3, 1.2, 0.6);
        }
      }
      if (Math.random() < dt * 2) this.ripples.spawn(x, z, 2.2, 1.6, 0.25);
    } else if (s.look === 'kraken') {
      s.obj.position.set(s.x, -sink, s.z);
      s.obj.rotation.y += dt * 0.1;
      sil.position.y = -1.6;
      // arms rise out of the water in slow waves, curling at the tips
      s.arms!.forEach((chain, a) => {
        const rise = 0.5 + 0.5 * Math.sin(t * 0.5 + a * 1.3);
        chain[0].parent!.position.y = -3.5 + rise * 3;
        chain.forEach((seg, j) => {
          seg.rotation.x = (j === 0 ? -0.3 : 0.22) + 0.22 * Math.sin(t * 1.8 + a + j * 0.7) * (j / 7 + 0.3);
          seg.rotation.z = 0.12 * Math.sin(t * 1.3 + a * 2 + j);
        });
        if (Math.random() < dt * 3) {
          const p = chain[0].parent!.position;
          const w = s.obj.localToWorld(new THREE.Vector3(p.x, 0, p.z));
          this.particles.emit({ x: w.x, y: 0.05, z: w.z, vx: (Math.random() - 0.5), vz: (Math.random() - 0.5), life: 1.2, size: 0.7, grow: 0.6, drag: 0.8, alpha: 0.5 });
        }
      });
    } else if (s.look === 'turtle') {
      s.obj.position.set(x, Math.sin(t * 0.6) * 0.12 - sink, z);
      s.obj.rotation.y = yaw - Math.PI / 2;
      s.flippers!.forEach((f, i) => (f.rotation.y = Math.sin(t * 1.4 + (i % 2) * Math.PI + (i > 1 ? 1 : 0)) * 0.5));
      if (Math.random() < dt * 6) {
        const a = Math.random() * 6.28;
        this.particles.emit({ x: x + Math.cos(a) * 4.5, y: 0.05, z: z + Math.sin(a) * 3.8, vx: Math.cos(a) * 0.5, vz: Math.sin(a) * 0.5, life: 1.6, size: 0.6, grow: 0.6, drag: 0.8, alpha: 0.45 });
      }
    }
  }
}
