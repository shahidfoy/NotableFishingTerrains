// The player's sea base: concrete platform tiles on pillars (rebuilt whenever territory changes),
// structures placed on the tile grid, build-mode markers, and walk/path queries for the player.

import * as THREE from 'three';
import { STRUCTS } from '../data/content';
import { DECK_Y, DOCK_SECTION, TILE, key, parseKey, tileAt } from '../data/grid';
import { Store, Structure } from '../state/Store';
import { mulberry32, hashString } from '../util/math';
import { Particles } from '../world/Effects';
import { Kit, disposeGroup, shade } from '../world/Kit';
import { buildStructure } from './buildings';
import { C, barrel, crate, fishShape, ladder, lanternPost, lifeRing, railing } from './props';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const PILLAR_BOTTOM = -3.5;
const DOCK_Y = 0.2; // walking height on the floating dock
const DOCK_HALF = 1.05; // half-width of the walkable dock planking
const SLAB = 0.6;
/** Must match the scene's sun direction (Game.SUN_DIR). */
export const SHADOW_DIR = new THREE.Vector3(-0.6, 1, -0.25).normalize();

interface Placed { s: Structure; key: string; obj: THREE.Group; smoke: THREE.Vector3[] }

/** Soft foam rings where pillars meet the water. */
function pillarFoam(points: THREE.Vector3[]) {
  const geo = new THREE.PlaneGeometry(2.2, 2.2);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying float vSeed;
      void main() {
        vUv = uv - 0.5;
        vSeed = instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 3.1;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; varying vec2 vUv; varying float vSeed;
      float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        float r = length(vUv) * 2.0;
        float a = atan(vUv.y, vUv.x);
        float n = 0.5 + 0.5 * sin(a * 7.0 + uTime * 1.3 + vSeed) * sin(a * 3.0 - uTime * 0.7 + vSeed * 2.0);
        float edge = 0.5 + 0.12 * sin(uTime * 1.1 + vSeed) + n * 0.12;
        float ring = smoothstep(edge, edge - 0.08, r) * smoothstep(0.3, 0.36, r);
        float speck = step(0.78, h(floor(vUv * 18.0) + floor(uTime * 2.0))) * smoothstep(edge + 0.2, edge, r);
        float a2 = max(ring * (0.55 + 0.45 * n), speck * 0.6);
        if (a2 < 0.02) discard;
        gl_FragColor = vec4(vec3(1.0), a2 * 0.85);
      }`,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, points.length));
  const m = new THREE.Matrix4();
  points.forEach((p, i) => mesh.setMatrixAt(i, m.makeTranslation(p.x, 0.03, p.z)));
  mesh.count = points.length;
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  return { mesh, mat };
}

/** Ghost tile for build mode: dashed outline with a plus sign. */
function ghostTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.fillStyle = 'rgba(255,255,255,0.22)';
  g.fillRect(6, 6, 116, 116);
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  g.lineWidth = 6;
  g.setLineDash([14, 10]);
  g.strokeRect(6, 6, 116, 116);
  g.setLineDash([]);
  g.lineCap = 'round';
  g.lineWidth = 9;
  g.beginPath();
  g.moveTo(64, 40); g.lineTo(64, 88);
  g.moveTo(40, 64); g.lineTo(88, 64);
  g.stroke();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Base {
  group = new THREE.Group();
  private deck?: THREE.Group;
  private dock?: THREE.Group;
  private foam?: { mesh: THREE.InstancedMesh; mat: THREE.ShaderMaterial };
  private placed = new Map<string, Placed>();
  private tilesKey = '';
  private ghosts: THREE.InstancedMesh;
  private shadow: THREE.InstancedMesh;
  private selector: THREE.Mesh;
  private smokeT = 0;
  /** Meshes that taps can hit (structures), mapped back to their id. */
  pickables: THREE.Object3D[] = [];
  buildMode = false;
  private ready = false;
  /** Where the floating dock (stairs down to the water) is attached, for boats and ambience. */
  dockPoint = new THREE.Vector3();
  /** Staircase + floating dock geometry, for walking and pathing. `dockZ` is the middle of the
   *  first bay (at the foot of the stairs) and `dockEnd` the far edge of the last one. */
  private stair: { x: number; zTop: number; zBot: number; dockX: number; dockZ: number; dockEnd: number } | null = null;

  constructor(private store: Store, private particles: Particles) {
    const gm = new THREE.MeshBasicMaterial({ map: ghostTexture(), transparent: true, depthWrite: false });
    const gg = new THREE.PlaneGeometry(TILE * 0.94, TILE * 0.94);
    gg.rotateX(-Math.PI / 2);
    this.ghosts = new THREE.InstancedMesh(gg, gm, 121);
    this.ghosts.count = 0;
    this.ghosts.renderOrder = 5;
    this.ghosts.frustumCulled = false;
    this.selector = new THREE.Mesh(new THREE.PlaneGeometry(TILE, TILE).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd54a', transparent: true, opacity: 0.45, depthWrite: false }));
    this.selector.visible = false;
    this.selector.renderOrder = 5;
    const sg = new THREE.PlaneGeometry(TILE, TILE);
    sg.rotateX(-Math.PI / 2);
    this.shadow = new THREE.InstancedMesh(sg, new THREE.MeshBasicMaterial({ color: '#0f5560', transparent: true, opacity: 0.22, depthWrite: false }), 121);
    this.shadow.count = 0;
    this.shadow.renderOrder = 1;
    this.shadow.frustumCulled = false;
    this.group.add(this.ghosts, this.selector, this.shadow);
    this.sync();
    this.ready = true;
  }

  // ------------------------------------------------------------------ building the scene
  sync() {
    const tk = `${[...this.store.data.tiles].sort().join('|')}#${this.store.data.docks}`;
    if (tk !== this.tilesKey) {
      this.tilesKey = tk;
      this.rebuildDeck();
    }
    const seen = new Set<string>();
    for (const s of this.store.data.structs) {
      seen.add(s.id);
      const crop = s.crop ? `${s.crop.id}:${s.crop.growth >= 1 ? 3 : Math.min(2, Math.floor(s.crop.growth * 3))}:${s.crop.wet > 0 ? 1 : 0}` : '';
      const k = `${s.type}:${s.level}:${s.pal}:${s.rot}:${s.i},${s.j}:${crop}`;
      const cur = this.placed.get(s.id);
      if (cur && cur.key === k) continue;
      if (cur) this.drop(cur);
      this.placed.set(s.id, this.make(s, k, this.ready && !(cur && s.type === 'bed')));
    }
    for (const [id, p] of this.placed) if (!seen.has(id)) (this.drop(p), this.placed.delete(id));
    this.pickables = [...this.placed.values()].map((p) => p.obj);
    if (this.dock) this.pickables.push(this.dock);
    this.updateGhosts();
  }

  /** True when a tapped object is part of the wooden dock (build mode opens the dock sheet). */
  isDockObject(o: THREE.Object3D | null) {
    for (let c: THREE.Object3D | null = o; c; c = c.parent) if (c.userData.dock) return true;
    return false;
  }

  private drop(p: Placed) {
    this.group.remove(p.obj);
    disposeGroup(p.obj);
  }

  private make(s: Structure, k: string, pop: boolean): Placed {
    const n = STRUCTS[s.type].size;
    const { group, out } = buildStructure(s.type, s.level, s.pal, s.id + s.type, s.crop);
    const holder = new THREE.Group();
    holder.position.set((s.i + (n - 1) / 2) * TILE, DECK_Y, (s.j + (n - 1) / 2) * TILE);
    holder.rotation.y = (s.rot * Math.PI) / 2;
    holder.add(group);
    holder.userData.structId = s.id;
    if (pop) holder.userData.pop = 0.6;
    this.group.add(holder);
    holder.updateMatrixWorld(true);
    return { s, key: k, obj: holder, smoke: out.smoke.map((v) => holder.localToWorld(v.clone())) };
  }

  private rebuildDeck() {
    if (this.deck) {
      this.group.remove(this.deck);
      disposeGroup(this.deck);
    }
    if (this.dock) {
      this.group.remove(this.dock);
      disposeGroup(this.dock);
      this.dock = undefined;
    }
    if (this.foam) {
      this.group.remove(this.foam.mesh);
      this.foam.mesh.geometry.dispose();
    }
    const k = new Kit();
    const tiles = this.store.data.tiles.map(parseKey);
    const has = (i: number, j: number) => this.store.hasTile(i, j);
    const pillars: THREE.Vector3[] = [];
    const stair = this.stairTile(tiles);
    const concrete = '#b9bcb3', top = '#cbcabd', seam = '#9fa29a', column = '#aeb2aa', steel = '#4c5559';
    const pillarAt = (i: number, j: number) => V(i * TILE + (i % 2 ? 0.25 : -0.25), 0, j * TILE + (j % 2 ? 0.25 : -0.25));
    const under = DECK_Y - SLAB;
    for (const [i, j] of tiles) {
      const x = i * TILE, z = j * TILE;
      const rng = mulberry32(hashString(key(i, j)));
      k.box(TILE, SLAB, TILE, concrete, { x, y: DECK_Y - SLAB / 2 - 0.02, z });
      k.box(TILE - 0.05, 0.04, TILE - 0.05, rng() < 0.2 ? shade(top, 0.96) : top, { x, y: DECK_Y - 0.02, z });
      k.box(TILE, 0.041, 0.05, seam, { x, y: DECK_Y - 0.02, z: z - TILE / 2 + 0.01 });
      k.box(0.05, 0.041, TILE, seam, { x: x - TILE / 2 + 0.01, y: DECK_Y - 0.02, z });
      // tall, thick column per tile: capital under the slab, waterline algae band, pour joint
      const p = pillarAt(i, j);
      const ph = under - PILLAR_BOTTOM;
      k.box(0.9, ph, 0.9, column, { x: p.x, y: PILLAR_BOTTOM + ph / 2, z: p.z });
      k.box(1.1, 0.35, 1.1, '#c3c4b9', { x: p.x, y: under - 0.17, z: p.z });
      k.box(0.94, 0.7, 0.94, '#6f877c', { x: p.x, y: 0.05, z: p.z });
      k.box(0.93, 0.08, 0.93, shade(column, 0.85), { x: p.x, y: under * 0.55, z: p.z });
      if (rng() < 0.35) k.cyl(0.07, 0.07, under + 0.3, '#8a9496', { x: p.x + 0.52, y: under / 2, z: p.z + 0.2 }, 8); // drain pipe
      pillars.push(p.clone());
      // tie beams to the neighbours' columns + occasional steel cross-bracing
      for (const [a, b] of [[1, 0], [0, 1]] as const) {
        if (!has(i + a, j + b)) continue;
        const q = pillarAt(i + a, j + b);
        const len = Math.hypot(q.x - p.x, q.z - p.z);
        const mid = p.clone().add(q).multiplyScalar(0.5);
        k.box(len, 0.4, 0.4, concrete, { x: mid.x, y: under - 0.2, z: mid.z, ry: -Math.atan2(q.z - p.z, q.x - p.x) });
        if (rng() < 0.4) {
          k.beam(V(p.x, 0.9, p.z), V(q.x, under - 0.5, q.z), 0.08, steel);
          k.beam(V(q.x, 0.9, q.z), V(p.x, under - 0.5, p.z), 0.08, steel);
        }
      }
      for (const [a, b] of DIRS) {
        if (has(i + a, j + b)) continue;
        if (stair && stair[0] === i && stair[1] === j && b === 1) {
          k.box(TILE, 0.14, 0.12, shade(concrete, 0.92), { x, y: DECK_Y + 0.05, z: z + TILE / 2 });
          continue;
        }
        // outer edge: lip, railing, and the occasional ladder, tire or dangling cable
        const ex = x + (a * TILE) / 2, ez = z + (b * TILE) / 2;
        const along = V(b !== 0 ? 1 : 0, 0, a !== 0 ? 1 : 0);
        k.box(a ? 0.14 : TILE, 0.16, b ? 0.14 : TILE, shade(concrete, 0.92), { x: ex, y: DECK_Y + 0.06, z: ez });
        const p0 = V(ex, DECK_Y + 0.12, ez).addScaledVector(along, -TILE / 2), p1 = V(ex, DECK_Y + 0.12, ez).addScaledVector(along, TILE / 2);
        const inset = V(-a * 0.08, 0, -b * 0.08);
        p0.add(inset);
        p1.add(inset);
        for (const t of [0, 0.5, 1]) {
          const q = p0.clone().lerp(p1, t);
          k.beam(q, q.clone().setY(q.y + 0.95), 0.05, steel);
        }
        k.beam(p0.clone().setY(p0.y + 0.95), p1.clone().setY(p1.y + 0.95), 0.055, steel);
        k.beam(p0.clone().setY(p0.y + 0.5), p1.clone().setY(p1.y + 0.5), 0.03, steel);
        const r = rng();
        if (r < 0.12) ladder(k, ex + a * 0.1, -0.6, DECK_Y + 0.1, ez + b * 0.1, Math.atan2(a, b), '#5b6568');
        else if (r < 0.24) k.add(new THREE.TorusGeometry(0.3, 0.12, 8, 16), C.tire, { x: ex + a * 0.1, y: DECK_Y - 0.9, z: ez + b * 0.1, ry: Math.atan2(a, b) });
        else if (r < 0.32) {
          const cx = ex + a * 0.12, cz = ez + b * 0.12;
          k.beam(V(cx, DECK_Y - 0.1, cz), V(cx + a * 0.25 + b * 0.4, DECK_Y - 2.6, cz + b * 0.25 + a * 0.4), 0.025, C.dark); // dangling cable
        }
      }
      if (rng() < 0.18 && !this.store.structAt(i, j)) {
        const r = rng();
        if (r < 0.4) barrel(k, x + 0.7, DECK_Y, z - 0.7, rng() < 0.5 ? '#3f7f93' : C.rust);
        else if (r < 0.7) crate(k, x - 0.7, DECK_Y, z + 0.7, 0.45, rng());
        else k.cyl(0.2, 0.18, 0.5, '#6e8f5a', { x: x + 0.8, y: DECK_Y + 0.25, z: z + 0.8 }, 8); // potted plant base
      }
    }
    this.addStairs(k, tiles);
    this.deck = k.build();
    this.group.add(this.deck);
    this.foam = pillarFoam(pillars.concat(this.buildDock()));
    this.group.add(this.foam.mesh);
    this.updateShadow(tiles);
  }

  /** The water shader doesn't receive shadow maps, so a soft decal fakes the pier's shadow. */
  private updateShadow(tiles: [number, number][]) {
    const off = V(-SHADOW_DIR.x, 0, -SHADOW_DIR.z).multiplyScalar(DECK_Y / SHADOW_DIR.y);
    const m = new THREE.Matrix4();
    tiles.forEach(([i, j], n) => this.shadow.setMatrixAt(n, m.makeTranslation(i * TILE + off.x, 0.035, j * TILE + off.z)));
    this.shadow.count = tiles.length;
    this.shadow.instanceMatrix.needsUpdate = true;
  }

  /** Stairs down to a small floating dock on the south-east-most open edge. */
  private stairTile(tiles: [number, number][]) {
    let best: [number, number] | null = null;
    for (const [i, j] of tiles) if (!this.store.hasTile(i, j + 1) && (!best || j * 10 + i > best[1] * 10 + best[0])) best = [i, j];
    return best;
  }

  private addStairs(k: Kit, tiles: [number, number][]) {
    const best = this.stairTile(tiles);
    this.stair = null;
    if (!best) return;
    const [i, j] = best;
    const x0 = i * TILE + 0.6, z0 = j * TILE + TILE / 2;
    const run = DECK_Y * 1.2;
    const steps = Math.ceil(DECK_Y / 0.24);
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      k.box(0.95, 0.06, 0.3, C.wood, { x: x0, y: DECK_Y - t * (DECK_Y - 0.2), z: z0 + 0.2 + t * run });
    }
    for (const sx of [-0.5, 0.5]) {
      k.beam(V(x0 + sx, DECK_Y, z0 + 0.05), V(x0 + sx, 0.15, z0 + run + 0.3), 0.09, C.woodDark);
      k.beam(V(x0 + sx, DECK_Y + 0.9, z0 + 0.05), V(x0 + sx, 1.0, z0 + run + 0.3), 0.045, '#4c5559');
      for (let s = 1; s < 4; s++) {
        const t = s / 4;
        const px = x0 + sx, py = DECK_Y - t * (DECK_Y - 0.2), pz = z0 + 0.05 + t * (run + 0.25);
        k.beam(V(px, py, pz), V(px, py + 0.9, pz), 0.04, '#4c5559');
      }
    }
    const dz = z0 + run + 1.3;
    this.dockPoint.set(x0 + 0.3, 0, dz);
    this.stair = { x: x0, zTop: z0, zBot: z0 + run + 0.3, dockX: x0 + 0.3, dockZ: dz, dockEnd: dz + 1.05 + DOCK_SECTION * this.store.data.docks };
  }

  /**
   * The wooden dock: one bay at the foot of the stairs plus a bay for every section the player
   * has paid for, marching out over deeper water. Returns the piling positions for foam rings.
   */
  private buildDock(): THREE.Vector3[] {
    const st = this.stair;
    if (!st) return [];
    const k = new Kit();
    const n = this.store.data.docks;
    const cx = st.dockX;
    const piles: THREE.Vector3[] = [];
    for (let b = 0; b <= n; b++) {
      const cz = st.dockZ + b * DOCK_SECTION;
      const rng = mulberry32(hashString(`dock${b}`));
      // planking on a sunken frame
      const boards = Math.round(DOCK_SECTION / 0.36);
      for (let s = 0; s < boards; s++) {
        k.box(2.2, 0.08, 0.34, s % 2 ? C.wood : shade(C.wood, 0.9), { x: cx, y: 0.14, z: cz - DOCK_SECTION / 2 + 0.18 + s * 0.36 });
      }
      k.box(2.2, 0.2, DOCK_SECTION - 0.05, C.woodDark, { x: cx, y: 0, z: cz });
      k.box(0.14, 0.34, DOCK_SECTION, shade(C.woodDark, 0.9), { x: cx - 1.06, y: 0.05, z: cz });
      k.box(0.14, 0.34, DOCK_SECTION, shade(C.woodDark, 0.9), { x: cx + 1.06, y: 0.05, z: cz });
      // pilings at the seaward corners of every bay
      for (const ox of [-1.2, 1.2]) {
        k.cyl(0.09, 0.1, 1.6, C.woodDark, { x: cx + ox, y: 0.35, z: cz + DOCK_SECTION / 2 - 0.15 }, 6);
        piles.push(V(cx + ox, 0, cz + DOCK_SECTION / 2 - 0.15));
      }
      // the entry bay stays clear for the stairs; later bays get rails, lights and clutter
      if (b === 0) continue;
      for (const sx of [-1, 1]) {
        railing(k, [[cx + sx * 1.02, cz - DOCK_SECTION / 2], [cx + sx * 1.02, cz + DOCK_SECTION / 2]], DOCK_Y, C.woodDark, 0.62);
      }
      const r = rng();
      if (b % 2 === 0) lanternPost(k, cx + (b % 4 ? 0.85 : -0.85), DOCK_Y, cz - 0.6, 1.5);
      if (r < 0.34) {
        crate(k, cx - 0.6, DOCK_Y, cz + 0.3, 0.42, rng());
        if (rng() < 0.6) fishShape(k, cx - 0.6, DOCK_Y + 0.5, cz + 0.3, 0.4, '#7d97a3', { ry: rng() });
      } else if (r < 0.68) {
        barrel(k, cx + 0.6, DOCK_Y, cz - 0.2, rng() < 0.5 ? '#3f7f93' : C.rust);
      } else {
        // rod holders: a rack of spare poles leaning off the rail
        for (let i = 0; i < 3; i++) k.beam(V(cx + 0.9, DOCK_Y, cz - 0.4 + i * 0.3), V(cx + 1.5, DOCK_Y + 1.5, cz - 0.5 + i * 0.3), 0.04, C.woodDark);
      }
      if (rng() < 0.4) lifeRing(k, cx - 1.1, DOCK_Y + 0.55, cz, Math.PI / 2);
      if (rng() < 0.5) k.cyl(0.13, 0.13, 0.08, C.rope, { x: cx + 0.75, y: DOCK_Y + 0.04, z: cz + 0.7 }, 12); // coiled rope
    }
    // the far end earns its keep: a bollard, and a hand crane once the dock is long
    const endZ = st.dockZ + n * DOCK_SECTION;
    k.cyl(0.12, 0.15, 0.55, C.metalDark, { x: cx + 0.8, y: DOCK_Y + 0.28, z: endZ + 0.7 }, 8);
    k.cyl(0.2, 0.2, 0.1, C.metalDark, { x: cx + 0.8, y: DOCK_Y + 0.55, z: endZ + 0.7 }, 8);
    if (n >= 3) {
      k.cyl(0.1, 0.12, 2.6, C.metal, { x: cx - 0.8, y: DOCK_Y + 1.3, z: endZ + 0.5 }, 8);
      k.beam(V(cx - 0.8, DOCK_Y + 2.5, endZ + 0.5), V(cx - 0.8, DOCK_Y + 2.3, endZ + 1.9), 0.1, C.metal);
      k.beam(V(cx - 0.8, DOCK_Y + 2.3, endZ + 1.9), V(cx - 0.8, DOCK_Y + 1.5, endZ + 1.9), 0.03, C.dark);
      k.box(0.34, 0.34, 0.34, C.rust, { x: cx - 0.8, y: DOCK_Y + 1.3, z: endZ + 1.9 });
    }
    const group = k.build();
    group.userData.dock = true;
    this.dock = group;
    this.group.add(group);
    piles.push(V(cx, 0, st.dockZ));
    return piles;
  }

  private updateGhosts() {
    const spots = this.buildMode ? this.store.expansionSpots() : [];
    const m = new THREE.Matrix4();
    spots.forEach(([i, j], n) => this.ghosts.setMatrixAt(n, m.makeTranslation(i * TILE, DECK_Y - 0.15, j * TILE)));
    this.ghosts.count = spots.length;
    this.ghosts.instanceMatrix.needsUpdate = true;
  }

  setBuildMode(on: boolean) {
    this.buildMode = on;
    this.updateGhosts();
    if (!on) this.select(null);
  }

  /** Highlight a tile footprint (or hide with null). */
  select(sel: { i: number; j: number; n: number } | null) {
    this.selector.visible = !!sel;
    if (!sel) return;
    this.selector.scale.set(sel.n, 1, sel.n);
    this.selector.position.set((sel.i + (sel.n - 1) / 2) * TILE, DECK_Y + 0.06, (sel.j + (sel.n - 1) / 2) * TILE);
  }

  // ------------------------------------------------------------------ queries
  isDeck(x: number, z: number) {
    const [i, j] = tileAt(x, z);
    return this.store.hasTile(i, j);
  }
  walkableTile(i: number, j: number) {
    return this.store.hasTile(i, j) && !this.store.structAt(i, j);
  }

  /** Which walkable surface a point is on: deck tiles, the staircase, or the floating dock. */
  zoneAt(x: number, z: number): 'deck' | 'stair' | 'dock' | null {
    if (this.isDeck(x, z)) return 'deck';
    const st = this.stair;
    if (!st) return null;
    if (Math.abs(x - st.x) <= 0.47 && z >= st.zTop - 0.05 && z <= st.zBot + 0.15) return 'stair';
    if (Math.abs(x - st.dockX) <= DOCK_HALF && z >= st.dockZ - 1.0 && z <= st.dockEnd) return 'dock';
    return null;
  }

  /** Height of the walking surface (the player follows the stairs down to the dock). */
  heightAt = (x: number, z: number) => {
    const zone = this.zoneAt(x, z);
    const st = this.stair;
    if (zone === 'stair' && st) {
      const t = Math.min(1, Math.max(0, (z - st.zTop) / (st.zBot - st.zTop)));
      return DECK_Y + (DOCK_Y - DECK_Y) * t;
    }
    return zone === 'dock' ? DOCK_Y : DECK_Y;
  };

  /** Body-sized check used by the player's movement. */
  walkable = (x: number, z: number) => {
    const r = 0.28;
    for (const [dx, dz] of [[r, r], [-r, r], [r, -r], [-r, -r]]) {
      const px = x + dx, pz = z + dz;
      const zone = this.zoneAt(px, pz);
      if (zone === 'deck') {
        const [i, j] = tileAt(px, pz);
        if (!this.walkableTile(i, j)) return false;
      } else if (!zone) return false;
    }
    return true;
  };

  /**
   * Route between any two walkable points. Deck-to-deck uses BFS over tiles; anything touching
   * the stairs or floating dock goes through the stair's top/bottom waypoints.
   */
  findPath(from: THREE.Vector3, goal: THREE.Vector3): THREE.Vector3[] | null {
    const zf = this.zoneAt(from.x, from.z) ?? 'deck';
    const zg = this.zoneAt(goal.x, goal.z);
    if (!zg) return null;
    if (zf === 'deck' && zg === 'deck') return this.gridPath(from, goal);
    const st = this.stair;
    if (!st) return null;
    const top = V(st.x, DECK_Y, st.zTop - 0.45);
    const topEdge = V(st.x, DECK_Y, st.zTop + 0.2);
    const bottom = V(st.x, DOCK_Y, st.zBot - 0.1);
    const dockIn = V(st.x, DOCK_Y, st.zBot + 0.45);
    const g = goal.clone();
    if (zf === 'deck') {
      const p = this.gridPath(from, top);
      if (!p) return null;
      p.push(topEdge);
      if (zg === 'dock') p.push(bottom, dockIn);
      p.push(g);
      return p;
    }
    const out: THREE.Vector3[] = [];
    if (zg === 'dock' || zg === 'stair') {
      if (zf === 'stair' && zg === 'dock') out.push(bottom, dockIn);
      if (zf === 'dock' && zg === 'stair') out.push(dockIn, bottom);
      out.push(g);
      return out;
    }
    // climbing back up to the deck
    if (zf === 'dock') out.push(dockIn, bottom);
    out.push(topEdge, top);
    const p = this.gridPath(top, goal);
    return p ? out.concat(p) : null;
  }

  /** BFS over walkable tiles; returns waypoints (tile centers) ending exactly at `goal`. */
  private gridPath(from: THREE.Vector3, goal: THREE.Vector3): THREE.Vector3[] | null {
    const [si, sj] = tileAt(from.x, from.z);
    const [gi, gj] = tileAt(goal.x, goal.z);
    if (!this.walkableTile(gi, gj)) return null;
    const start = key(si, sj);
    const prev = new Map<string, string | null>([[start, null]]);
    const queue: [number, number][] = [[si, sj]];
    const steps: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    while (queue.length) {
      const [i, j] = queue.shift()!;
      if (i === gi && j === gj) break;
      for (const [a, b] of steps) {
        const ni = i + a, nj = j + b, nk = key(ni, nj);
        if (prev.has(nk) || !this.walkableTile(ni, nj)) continue;
        if (a && b && (!this.walkableTile(i + a, j) || !this.walkableTile(i, j + b))) continue;
        prev.set(nk, key(i, j));
        queue.push([ni, nj]);
      }
    }
    const gk = key(gi, gj);
    if (!prev.has(gk)) return null;
    const out: THREE.Vector3[] = [];
    for (let c: string | null | undefined = prev.get(gk); c && c !== start; c = prev.get(c)) {
      const [i, j] = parseKey(c);
      out.unshift(V(i * TILE, DECK_Y, j * TILE));
    }
    out.push(V(goal.x, DECK_Y, goal.z));
    return out;
  }

  /** Best standing spot next to a structure footprint. */
  approach(s: Structure, from: THREE.Vector3) {
    const n = STRUCTS[s.type].size;
    let best: { path: THREE.Vector3[]; face: THREE.Vector3 } | null = null;
    const center = V((s.i + (n - 1) / 2) * TILE, DECK_Y, (s.j + (n - 1) / 2) * TILE);
    for (let a = -1; a <= n; a++)
      for (let b = -1; b <= n; b++) {
        const edge = a === -1 || a === n || b === -1 || b === n;
        const corner = (a === -1 || a === n) && (b === -1 || b === n);
        if (!edge || corner) continue;
        const i = s.i + a, j = s.j + b;
        if (!this.walkableTile(i, j)) continue;
        // stand on the side of the tile that touches the structure
        const tx = i * TILE - Math.sign(i * TILE - center.x) * (Math.abs(i * TILE - center.x) > 0.1 ? TILE * 0.3 : 0);
        const tz = j * TILE - Math.sign(j * TILE - center.z) * (Math.abs(j * TILE - center.z) > 0.1 ? TILE * 0.3 : 0);
        const path = this.findPath(from, V(tx, DECK_Y, tz));
        if (path && (!best || pathLen(from, path) < pathLen(from, best.path))) best = { path, face: center };
      }
    return best;
  }

  /** Best spot to fish toward a water point: any open deck edge, or the floating dock. */
  edgeSpotToward(from: THREE.Vector3, water: THREE.Vector3) {
    const spots: { stand: THREE.Vector3; nx: number; nz: number }[] = [];
    for (const k of this.store.data.tiles) {
      const [i, j] = parseKey(k);
      if (!this.walkableTile(i, j)) continue;
      for (const [a, b] of DIRS) {
        if (this.store.hasTile(i + a, j + b)) continue;
        spots.push({ stand: V(i * TILE + a * (TILE / 2 - 0.36), DECK_Y, j * TILE + b * (TILE / 2 - 0.36)), nx: a, nz: b });
      }
    }
    const st = this.stair;
    if (st) {
      // both sides of every dock bay, plus the seaward end — a long dock reaches deep water
      for (let b = 0; b <= this.store.data.docks; b++) {
        const z = st.dockZ + b * DOCK_SECTION;
        spots.push({ stand: V(st.dockX - 0.72, DOCK_Y, z), nx: -1, nz: 0 });
        spots.push({ stand: V(st.dockX + 0.72, DOCK_Y, z), nx: 1, nz: 0 });
      }
      spots.push({ stand: V(st.dockX, DOCK_Y, st.dockEnd - 0.4), nx: 0, nz: 1 });
    }
    let best: { path: THREE.Vector3[]; score: number } | null = null;
    for (const { stand, nx, nz } of spots) {
      // must be looking roughly toward the water point from this edge
      const dx = water.x - stand.x, dz = water.z - stand.z;
      if (dx * nx + dz * nz < 1) continue;
      const path = this.findPath(from, stand);
      if (!path) continue;
      const score = Math.hypot(dx, dz) + pathLen(from, path) * 0.6;
      if (!best || score < best.score) best = { path, score };
    }
    return best?.path ?? null;
  }

  /** World center of a structure. */
  centerOf(s: Structure) {
    const n = STRUCTS[s.type].size;
    return V((s.i + (n - 1) / 2) * TILE, DECK_Y, (s.j + (n - 1) / 2) * TILE);
  }

  /** Radius that encloses the whole base (for boats, fish, camera). */
  get extent() {
    let r = 0;
    for (const k of this.store.data.tiles) {
      const [i, j] = parseKey(k);
      r = Math.max(r, Math.hypot(i, j) * TILE);
    }
    return r + TILE;
  }

  structFromObject(o: THREE.Object3D | null): Structure | undefined {
    for (let c: THREE.Object3D | null = o; c; c = c.parent) if (c.userData.structId) return this.store.structById(c.userData.structId);
    return undefined;
  }

  // ------------------------------------------------------------------ animation
  update(dt: number, t: number) {
    if (this.foam) this.foam.mat.uniforms.uTime.value = t;
    this.smokeT += dt;
    const puff = this.smokeT > 0.18;
    if (puff) this.smokeT = 0;
    for (const p of this.placed.values()) {
      const idle = p.s.type === 'smelter' && !p.s.smelt?.q;
      if (puff && !idle) for (const s of p.smoke) this.particles.emit({ x: s.x + (Math.random() - 0.5) * 0.15, y: s.y, z: s.z, vx: 0.25, vy: 0.7 + Math.random() * 0.3, vz: 0.1, life: 3, size: 0.4, grow: 0.5, alpha: 0.45, color: '#eceae4' });
      const pop = p.obj.userData.pop as number | undefined;
      if (pop) {
        const left = Math.max(0, pop - dt);
        p.obj.userData.pop = left;
        const k = left / 0.6;
        p.obj.scale.set(1 + Math.sin(k * Math.PI) * 0.08, 1 - Math.sin(k * Math.PI * 2) * 0.1 * k, 1 + Math.sin(k * Math.PI) * 0.08);
        if (!left) p.obj.scale.setScalar(1);
      }
    }
    if (this.selector.visible) (this.selector.material as THREE.MeshBasicMaterial).opacity = 0.35 + Math.sin(t * 6) * 0.15;
  }
}

function pathLen(from: THREE.Vector3, path: THREE.Vector3[]) {
  let d = 0, p = from;
  for (const q of path) (d += Math.hypot(q.x - p.x, q.z - p.z)), (p = q);
  return d;
}
