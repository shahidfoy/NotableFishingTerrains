// The player's sea base: concrete platform tiles on pillars (rebuilt whenever territory changes),
// structures placed on the tile grid, build-mode markers, and walk/path queries for the player and
// the residents. Some buildings leave part of their ground floor open (an arcade, a market floor,
// a shrine approach, garden paths): those cells stay walkable even though the building owns them.

import * as THREE from 'three';
import { STRUCTS, StructType } from '../data/content';
import { DECK_Y, DOCK_Y, STAIR_RUN, TILE, key, landingOf, parseKey, tileAt } from '../data/grid';
import { Store, Structure } from '../state/Store';
import { mulberry32, hashString } from '../util/math';
import { Particles } from '../world/Effects';
import { Kit, disposeGroup, shade } from '../world/Kit';
import { homeFloor } from '../world/Terrain';
import { buildStructure } from './buildings';
import { C, barrel, crate, fishShape, ladder, lanternPost, lifeRing, railing } from './props';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const PILLAR_BOTTOM = -3.5;
const SLAB = 0.6;
const STAIR_HALF = 0.47; // half-width of the walkable staircase

/**
 * Ground cells each building leaves open to walk through, in footprint-local [a, b] (a across, b from
 * back to front, the front facing +z before the building is rotated). Placement still counts the
 * whole footprint as taken; only walking treats these as floor.
 */
const PASSAGES: Partial<Record<StructType, [number, number][]>> = {
  house: [[0, 1], [1, 1]], // the arcade under the upper floors
  market: [[0, 1], [1, 1]], // the market floor in front of the stalls
  shrine: [[0, 1], [1, 1]], // the approach through the torii gate
  garden: [[1, 0], [1, 1], [0, 1]], // the paths round the pond
};

/** Is tile (i, j), which structure `s` covers, one of its open walk-through cells? */
export function passable(s: Structure, i: number, j: number) {
  const cells = PASSAGES[s.type];
  if (!cells) return false;
  const n = STRUCTS[s.type].size;
  // undo the building's rotation about its footprint centre (three.js rotation.y)
  const dx = i - (s.i + (n - 1) / 2), dz = j - (s.j + (n - 1) / 2);
  const th = (s.rot * Math.PI) / 2, c = Math.round(Math.cos(th)), sn = Math.round(Math.sin(th));
  const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
  const a = Math.round(lx + (n - 1) / 2), b = Math.round(lz + (n - 1) / 2);
  return cells.some(([pa, pb]) => pa === a && pb === b);
}

/** The two walkable surfaces: concrete platform tiles and the floating wooden dock. */
type Layer = 'deck' | 'dock';
const layerY = (l: Layer) => (l === 'deck' ? DECK_Y : DOCK_Y);
/** Where the light comes from, for the fake pier shadow; follows the time of day (setLight). */
const SHADOW_DIR = new THREE.Vector3(-0.6, 1, -0.25).normalize();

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
  private deckPillars: THREE.Vector3[] = [];
  private dockPilings: THREE.Vector3[] = [];
  private placed = new Map<string, Placed>();
  private tilesKey = '';
  private dockKey = '';
  private ghosts: THREE.InstancedMesh;
  private dockGhosts: THREE.InstancedMesh;
  /** World [x, z] of every platform and dock tile: where ambient fish gather. */
  fishAnchors: [number, number][] = [];
  private shadow: THREE.InstancedMesh;
  private selector: THREE.Mesh;
  private smokeT = 0;
  /** Meshes that taps can hit (structures), mapped back to their id. */
  pickables: THREE.Object3D[] = [];
  buildMode = false;
  private ready = false;

  constructor(private store: Store, private particles: Particles) {
    const tex = ghostTexture();
    const gm = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    const gg = new THREE.PlaneGeometry(TILE * 0.94, TILE * 0.94);
    gg.rotateX(-Math.PI / 2);
    this.ghosts = new THREE.InstancedMesh(gg, gm, 121);
    this.ghosts.count = 0;
    this.ghosts.renderOrder = 5;
    this.ghosts.frustumCulled = false;
    // dock "+" tiles are tinted plank-brown so they read differently from concrete ones
    this.dockGhosts = new THREE.InstancedMesh(gg, new THREE.MeshBasicMaterial({ map: tex, color: '#f0cf96', transparent: true, depthWrite: false }), 400);
    this.dockGhosts.count = 0;
    this.dockGhosts.renderOrder = 5;
    this.dockGhosts.frustumCulled = false;
    this.selector = new THREE.Mesh(new THREE.PlaneGeometry(TILE, TILE).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd54a', transparent: true, opacity: 0.45, depthWrite: false }));
    this.selector.visible = false;
    this.selector.renderOrder = 5;
    const sg = new THREE.PlaneGeometry(TILE, TILE);
    sg.rotateX(-Math.PI / 2);
    this.shadow = new THREE.InstancedMesh(sg, new THREE.MeshBasicMaterial({ color: '#0f5560', transparent: true, opacity: 0.22, depthWrite: false }), 121);
    this.shadow.count = 0;
    this.shadow.renderOrder = 1;
    this.shadow.frustumCulled = false;
    this.group.add(this.ghosts, this.dockGhosts, this.selector, this.shadow);
    this.sync();
    this.ready = true;
  }

  // ------------------------------------------------------------------ building the scene
  sync() {
    const d = this.store.data;
    const tk = `${[...d.tiles].sort().join('|')}#${d.stair}`;
    // the dock's clutter steps aside for buildings, so what stands on it is part of its key
    const onDock = d.structs.filter((s) => this.store.onDock(s)).map((s) => `${s.type}@${s.i},${s.j}`).sort().join('|');
    const dk = `${[...d.dock].sort().join('|')}#${d.stair}#${onDock}`;
    const deckChanged = tk !== this.tilesKey, dockChanged = dk !== this.dockKey;
    if (deckChanged) {
      this.tilesKey = tk;
      this.rebuildDeck();
    }
    if (dockChanged) {
      this.dockKey = dk;
      this.rebuildDock();
    }
    if (deckChanged || dockChanged) {
      this.rebuildFoam();
      this.fishAnchors = this.cells().map(([i, j]) => [i * TILE, j * TILE]);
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
    this.updateGhosts();
  }

  private drop(p: Placed) {
    this.group.remove(p.obj);
    disposeGroup(p.obj);
  }

  private make(s: Structure, k: string, pop: boolean): Placed {
    const n = STRUCTS[s.type].size;
    const { group, out } = buildStructure(s.type, s.level, s.pal, s.id + s.type, s.crop);
    const holder = new THREE.Group();
    holder.position.set((s.i + (n - 1) / 2) * TILE, this.store.onDock(s) ? DOCK_Y : DECK_Y, (s.j + (n - 1) / 2) * TILE);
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
    const k = new Kit();
    const tiles = this.store.data.tiles.map(parseKey);
    const has = (i: number, j: number) => this.store.hasTile(i, j);
    const pillars: THREE.Vector3[] = [];
    const stair = this.store.data.stair;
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
      // the column runs all the way down and stands on a footing sunk into the seabed
      const foot = Math.min(PILLAR_BOTTOM, homeFloor(p.x, p.z) - 0.3);
      const ph = under - foot;
      k.box(0.9, ph, 0.9, column, { x: p.x, y: foot + ph / 2, z: p.z });
      k.box(1.5, 0.6, 1.5, shade(column, 0.82), { x: p.x, y: foot + 0.2, z: p.z });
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
        if (stair[0] === i && stair[1] === j && b === 1) {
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
    this.addStairs(k);
    this.deck = k.build();
    this.group.add(this.deck);
    this.deckPillars = pillars;
    this.updateShadow(tiles);
  }

  /** Foam rings around every platform column and dock piling. */
  private rebuildFoam() {
    if (this.foam) {
      this.group.remove(this.foam.mesh);
      this.foam.mesh.geometry.dispose();
    }
    this.foam = pillarFoam(this.deckPillars.concat(this.dockPilings));
    this.group.add(this.foam.mesh);
  }

  private shadowTiles: [number, number][] = [];
  /** Move the pier's shadow with the sun or moon, and fade it as the light weakens. */
  setLight(dir: THREE.Vector3, strength: number) {
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.22 * strength;
    if (dir.distanceTo(SHADOW_DIR) < 0.01) return;
    SHADOW_DIR.copy(dir);
    this.updateShadow(this.shadowTiles);
  }

  /** The water shader doesn't receive shadow maps, so a soft decal fakes the pier's shadow. */
  private updateShadow(tiles: [number, number][]) {
    this.shadowTiles = tiles;
    const off = V(-SHADOW_DIR.x, 0, -SHADOW_DIR.z).multiplyScalar(DECK_Y / SHADOW_DIR.y);
    const m = new THREE.Matrix4();
    tiles.forEach(([i, j], n) => this.shadow.setMatrixAt(n, m.makeTranslation(i * TILE + off.x, 0.035, j * TILE + off.z)));
    this.shadow.count = tiles.length;
    this.shadow.instanceMatrix.needsUpdate = true;
  }

  /** Geometry of the staircase down to the dock. It leaves the south edge of the `stair` platform
   *  tile and runs STAIR_RUN tiles south, ending exactly at the dock landing's north edge. */
  private get stair() {
    const [si, sj] = this.store.data.stair;
    const zTop = sj * TILE + TILE / 2;
    return { x: si * TILE, zTop, zBot: zTop + STAIR_RUN * TILE };
  }

  private addStairs(k: Kit) {
    const { x: x0, zTop: z0, zBot } = this.stair;
    const run = zBot - z0;
    const drop = DECK_Y - DOCK_Y;
    const steps = Math.ceil(drop / 0.24);
    for (let s = 0; s < steps; s++) {
      const t = (s + 0.5) / steps;
      k.box(0.95, 0.06, run / steps + 0.04, C.wood, { x: x0, y: DECK_Y - t * drop, z: z0 + t * run });
    }
    for (const sx of [-0.5, 0.5]) {
      k.beam(V(x0 + sx, DECK_Y, z0), V(x0 + sx, DOCK_Y, zBot), 0.09, C.woodDark);
      k.beam(V(x0 + sx, DECK_Y + 0.9, z0), V(x0 + sx, DOCK_Y + 0.9, zBot), 0.045, '#4c5559');
      for (let s = 0; s <= 6; s++) {
        const t = s / 6;
        const y = DECK_Y - t * drop;
        k.beam(V(x0 + sx, y, z0 + t * run), V(x0 + sx, y + 0.9, z0 + t * run), 0.04, '#4c5559');
      }
    }
  }

  /**
   * The wooden dock: a plank tile for every dock cell the player owns, pilings at the shared
   * corners, rails along the open edges, and a little clutter that steps aside for buildings.
   */
  private rebuildDock() {
    if (this.dock) {
      this.group.remove(this.dock);
      disposeGroup(this.dock);
    }
    const k = new Kit();
    const cells = this.store.data.dock.map(parseKey);
    const has = (i: number, j: number) => this.store.hasDock(i, j);
    const [li, lj] = landingOf(...this.store.data.stair);
    const pilings: THREE.Vector3[] = [];
    const corners = new Set<string>();
    const boards = Math.round(TILE / 0.36);
    const step = TILE / boards;
    let far: { i: number; j: number; d: number } | null = null;
    for (const [i, j] of cells) {
      const x = i * TILE, z = j * TILE;
      const taken = !!this.store.structAt(i, j);
      const rng = mulberry32(hashString(`dock${key(i, j)}`));
      // planking on a sunken frame
      for (let s = 0; s < boards; s++) {
        k.box(TILE - 0.02, 0.08, step - 0.02, s % 2 ? C.wood : shade(C.wood, 0.9), { x, y: 0.14, z: z - TILE / 2 + step / 2 + s * step });
      }
      k.box(TILE - 0.05, 0.2, TILE - 0.05, C.woodDark, { x, y: 0, z });
      // a piling at every tile corner, shared with the neighbours
      for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const px = x + (cx * TILE) / 2, pz = z + (cz * TILE) / 2;
        const ck = `${Math.round(px * 10)},${Math.round(pz * 10)}`;
        if (corners.has(ck)) continue;
        corners.add(ck);
        k.cyl(0.09, 0.1, 1.6, C.woodDark, { x: px, y: 0.35, z: pz }, 6);
        // driven down into the seabed below
        const bed = homeFloor(px, pz) - 0.3;
        k.cyl(0.1, 0.11, -0.4 - bed, shade(C.woodDark, 0.8), { x: px, y: (bed - 0.4) / 2, z: pz }, 6);
        pilings.push(V(px, 0, pz));
      }
      const open = DIRS.filter(([a, b]) => !has(i + a, j + b));
      for (const [a, b] of open) {
        if (i === li && j === lj && a === 0 && b === -1) continue; // the stairs come in here
        const ex = x + (a * TILE) / 2, ez = z + (b * TILE) / 2;
        k.box(a ? 0.14 : TILE, 0.34, b ? 0.14 : TILE, shade(C.woodDark, 0.9), { x: ex, y: 0.05, z: ez });
        if (taken) continue;
        const rx = ex - a * 0.08, rz = ez - b * 0.08;
        railing(k, a ? [[rx, z - TILE / 2], [rx, z + TILE / 2]] : [[x - TILE / 2, rz], [x + TILE / 2, rz]], DOCK_Y, C.woodDark, 0.62);
      }
      if (taken) continue;
      const d = Math.hypot(i - li, j - lj);
      if (!(i === li && j === lj) && (!far || d > far.d)) far = { i, j, d };
      if (i === li && j === lj) continue; // keep the foot of the stairs clear
      const r = rng();
      if (r < 0.14) {
        crate(k, x - 0.6, DOCK_Y, z + 0.3, 0.42, rng());
        if (rng() < 0.6) fishShape(k, x - 0.6, DOCK_Y + 0.5, z + 0.3, 0.4, '#7d97a3', { ry: rng() });
      } else if (r < 0.28) {
        barrel(k, x + 0.6, DOCK_Y, z - 0.2, rng() < 0.5 ? '#3f7f93' : C.rust);
      } else if (r < 0.38) {
        // rod holders: a rack of spare poles leaning off the rail
        for (let n = 0; n < 3; n++) k.beam(V(x + 0.7, DOCK_Y, z - 0.4 + n * 0.3), V(x + 1.1, DOCK_Y + 1.5, z - 0.5 + n * 0.3), 0.04, C.woodDark);
      }
      if (open.length) {
        const [a, b] = open[0];
        if ((i + j) % 3 === 0) lanternPost(k, x + a * (TILE / 2 - 0.25) + b * 0.8, DOCK_Y, z + b * (TILE / 2 - 0.25) + a * 0.8, 1.5);
        else if (rng() < 0.12) lifeRing(k, x + a * (TILE / 2 - 0.1), DOCK_Y + 0.55, z + b * (TILE / 2 - 0.1), a ? Math.PI / 2 : 0);
      }
      if (rng() < 0.2) k.cyl(0.13, 0.13, 0.08, C.rope, { x: x + 0.6, y: DOCK_Y + 0.04, z: z + 0.7 }, 12); // coiled rope
      // a bollard on the outside corner of tiles that jut out into the water
      const sx = open.reduce((n, [a]) => n + a, 0), sz = open.reduce((n, [, b]) => n + b, 0);
      if (open.length >= 2 && (sx || sz) && rng() < 0.7) {
        const bx = x + Math.sign(sx) * (TILE / 2 - 0.35), bz = z + Math.sign(sz) * (TILE / 2 - 0.35);
        k.cyl(0.12, 0.15, 0.55, C.metalDark, { x: bx, y: DOCK_Y + 0.28, z: bz }, 8);
        k.cyl(0.2, 0.2, 0.1, C.metalDark, { x: bx, y: DOCK_Y + 0.55, z: bz }, 8);
      }
    }
    // a hand crane at the far end of a big dock
    if (far && cells.length >= 8) {
      const x = far.i * TILE, z = far.j * TILE;
      const out = DIRS.find(([a, b]) => !has(far!.i + a, far!.j + b)) ?? [0, 1];
      const px = x - out[0] * 0.6 + out[1] * 0.7, pz = z - out[1] * 0.6 + out[0] * 0.7;
      k.cyl(0.1, 0.12, 2.6, C.metal, { x: px, y: DOCK_Y + 1.3, z: pz }, 8);
      k.beam(V(px, DOCK_Y + 2.5, pz), V(px + out[0] * 1.6, DOCK_Y + 2.3, pz + out[1] * 1.6), 0.1, C.metal);
      k.beam(V(px + out[0] * 1.6, DOCK_Y + 2.3, pz + out[1] * 1.6), V(px + out[0] * 1.6, DOCK_Y + 1.5, pz + out[1] * 1.6), 0.03, C.dark);
      k.box(0.34, 0.34, 0.34, C.rust, { x: px + out[0] * 1.6, y: DOCK_Y + 1.3, z: pz + out[1] * 1.6 });
    }
    this.dock = k.build();
    this.group.add(this.dock);
    this.dockPilings = pilings;
  }

  private updateGhosts() {
    const m = new THREE.Matrix4();
    const spots = this.buildMode ? this.store.expansionSpots() : [];
    spots.forEach(([i, j], n) => this.ghosts.setMatrixAt(n, m.makeTranslation(i * TILE, DECK_Y - 0.15, j * TILE)));
    this.ghosts.count = spots.length;
    this.ghosts.instanceMatrix.needsUpdate = true;
    const dockSpots = this.buildMode ? this.store.dockSpots().slice(0, 400) : [];
    dockSpots.forEach(([i, j], n) => this.dockGhosts.setMatrixAt(n, m.makeTranslation(i * TILE, DOCK_Y - 0.1, j * TILE)));
    this.dockGhosts.count = dockSpots.length;
    this.dockGhosts.instanceMatrix.needsUpdate = true;
  }

  setBuildMode(on: boolean) {
    this.buildMode = on;
    this.updateGhosts();
    if (!on) this.select(null);
  }

  /** Highlight a tile footprint (or hide with null). */
  select(sel: { i: number; j: number; n: number; dock?: boolean } | null) {
    this.selector.visible = !!sel;
    if (!sel) return;
    this.selector.scale.set(sel.n, 1, sel.n);
    this.selector.position.set((sel.i + (sel.n - 1) / 2) * TILE, layerY(sel.dock ? 'dock' : 'deck') + 0.06, (sel.j + (sel.n - 1) / 2) * TILE);
  }

  // ------------------------------------------------------------------ queries
  /** True over any built surface (platform or dock): you cannot cast onto it. */
  isSolid(x: number, z: number) {
    const [i, j] = tileAt(x, z);
    return !!this.store.layerAt(i, j);
  }
  /** A free cell on one surface: the right kind of tile with nothing built on it (or a building's
   *  open walk-through ground). */
  walkableCell(layer: Layer, i: number, j: number) {
    if (this.store.layerAt(i, j) !== layer) return false;
    const s = this.store.structAt(i, j);
    return !s || passable(s, i, j);
  }
  walkableTile(i: number, j: number) {
    return this.walkableCell('deck', i, j);
  }

  /** Which walkable surface a point is on: deck tiles, the staircase, or the floating dock. */
  zoneAt(x: number, z: number): Layer | 'stair' | null {
    const [i, j] = tileAt(x, z);
    const layer = this.store.layerAt(i, j);
    if (layer === 'deck') return 'deck';
    const st = this.stair;
    if (Math.abs(x - st.x) <= STAIR_HALF && z >= st.zTop - 0.05 && z <= st.zBot + 0.15) return 'stair';
    return layer;
  }

  /** Height of the walking surface (the player follows the stairs down to the dock). */
  heightAt = (x: number, z: number) => {
    const zone = this.zoneAt(x, z);
    if (zone === 'stair') {
      const st = this.stair;
      const t = Math.min(1, Math.max(0, (z - st.zTop) / (st.zBot - st.zTop)));
      return DECK_Y + (DOCK_Y - DECK_Y) * t;
    }
    return zone === 'dock' ? DOCK_Y : DECK_Y;
  };

  /** Body-sized check used by the player's movement. */
  walkable = (x: number, z: number) => {
    const r = 0.28;
    let deck = false, dock = false;
    for (const [dx, dz] of [[r, r], [-r, r], [r, -r], [-r, -r]]) {
      const px = x + dx, pz = z + dz;
      const zone = this.zoneAt(px, pz);
      if (!zone) return false;
      if (zone === 'stair') continue;
      const [i, j] = tileAt(px, pz);
      if (!this.walkableCell(zone, i, j)) return false;
      if (zone === 'deck') deck = true;
      else dock = true;
    }
    // a dock tile can sit right beside a platform tile, four metres below it: never straddle both
    return !(deck && dock);
  };

  /** Nearest free standing spot on the same surface as `p`, for when something is built on top of the player. */
  nearestFree(p: THREE.Vector3) {
    const layer: Layer = this.zoneAt(p.x, p.z) === 'dock' ? 'dock' : 'deck';
    let best: THREE.Vector3 | null = null, bd = Infinity;
    for (const k of layer === 'dock' ? this.store.data.dock : this.store.data.tiles) {
      const [i, j] = parseKey(k);
      if (!this.walkableCell(layer, i, j)) continue;
      const d = Math.hypot(i * TILE - p.x, j * TILE - p.z);
      if (d < bd) (bd = d), (best = V(i * TILE, layerY(layer), j * TILE));
    }
    return best;
  }

  /**
   * Route between any two walkable points. Same-surface routes use BFS over tiles; anything that
   * changes surface goes down (or up) the staircase through its top/bottom waypoints.
   */
  findPath(from: THREE.Vector3, goal: THREE.Vector3): THREE.Vector3[] | null {
    const zf = this.zoneAt(from.x, from.z) ?? 'deck';
    const zg = this.zoneAt(goal.x, goal.z);
    if (!zg) return null;
    if (zf === zg && zf !== 'stair') return this.gridPath(from, goal, zf);
    const st = this.stair;
    const top = V(st.x, DECK_Y, st.zTop - 0.45);
    const topEdge = V(st.x, DECK_Y, st.zTop + 0.2);
    const bottom = V(st.x, DOCK_Y, st.zBot - 0.1);
    const dockIn = V(st.x, DOCK_Y, st.zBot + 0.45);
    const out: THREE.Vector3[] = [];
    // 1. get onto the stairs, at whichever end we are nearer to
    let atTop: boolean;
    if (zf === 'deck') {
      const p = this.gridPath(from, top, 'deck');
      if (!p) return null;
      out.push(...p, topEdge);
      atTop = true;
    } else if (zf === 'dock') {
      const p = this.gridPath(from, dockIn, 'dock');
      if (!p) return null;
      out.push(...p, bottom);
      atTop = false;
    } else {
      atTop = from.z < (st.zTop + st.zBot) / 2;
    }
    // 2. get off the stairs again
    if (zg === 'stair') return [...out, goal.clone()];
    if (zg === 'dock') {
      const p = this.gridPath(dockIn, goal, 'dock');
      if (!p) return null;
      if (atTop) out.push(bottom);
      return [...out, dockIn, ...p];
    }
    const p = this.gridPath(top, goal, 'deck');
    if (!p) return null;
    if (!atTop) out.push(topEdge);
    return [...out, top, ...p];
  }

  /** BFS over walkable cells of one surface; returns waypoints (tile centers) ending exactly at `goal`. */
  private gridPath(from: THREE.Vector3, goal: THREE.Vector3, layer: Layer): THREE.Vector3[] | null {
    const [si, sj] = tileAt(from.x, from.z);
    const [gi, gj] = tileAt(goal.x, goal.z);
    if (!this.walkableCell(layer, gi, gj)) return null;
    const y = layerY(layer);
    const start = key(si, sj);
    const prev = new Map<string, string | null>([[start, null]]);
    const queue: [number, number][] = [[si, sj]];
    const steps: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    while (queue.length) {
      const [i, j] = queue.shift()!;
      if (i === gi && j === gj) break;
      for (const [a, b] of steps) {
        const ni = i + a, nj = j + b, nk = key(ni, nj);
        if (prev.has(nk) || !this.walkableCell(layer, ni, nj)) continue;
        if (a && b && (!this.walkableCell(layer, i + a, j) || !this.walkableCell(layer, i, j + b))) continue;
        prev.set(nk, key(i, j));
        queue.push([ni, nj]);
      }
    }
    const gk = key(gi, gj);
    if (!prev.has(gk)) return null;
    const out: THREE.Vector3[] = [];
    for (let c: string | null | undefined = prev.get(gk); c && c !== start; c = prev.get(c)) {
      const [i, j] = parseKey(c);
      out.unshift(V(i * TILE, y, j * TILE));
    }
    out.push(V(goal.x, y, goal.z));
    return out;
  }

  /** Best standing spot next to a structure footprint. */
  approach(s: Structure, from: THREE.Vector3) {
    const n = STRUCTS[s.type].size;
    const layer: Layer = this.store.onDock(s) ? 'dock' : 'deck';
    const y = layerY(layer);
    let best: { path: THREE.Vector3[]; face: THREE.Vector3 } | null = null;
    const center = V((s.i + (n - 1) / 2) * TILE, y, (s.j + (n - 1) / 2) * TILE);
    for (let a = -1; a <= n; a++)
      for (let b = -1; b <= n; b++) {
        const edge = a === -1 || a === n || b === -1 || b === n;
        const corner = (a === -1 || a === n) && (b === -1 || b === n);
        const i = s.i + a, j = s.j + b;
        // the tiles around it, or its own open ground (stand in the arcade, facing in)
        if ((edge && corner) || (!edge && !passable(s, i, j))) continue;
        if (!this.walkableCell(layer, i, j)) continue;
        // stand on the side of the tile that touches the structure
        const tx = i * TILE - Math.sign(i * TILE - center.x) * (Math.abs(i * TILE - center.x) > 0.1 ? TILE * 0.3 : 0);
        const tz = j * TILE - Math.sign(j * TILE - center.z) * (Math.abs(j * TILE - center.z) > 0.1 ? TILE * 0.3 : 0);
        const path = this.findPath(from, V(tx, y, tz));
        if (path && (!best || pathLen(from, path) < pathLen(from, best.path))) best = { path, face: center };
      }
    return best;
  }

  /** Best spot to fish toward a water point: any open edge of the platform or the dock. */
  edgeSpotToward(from: THREE.Vector3, water: THREE.Vector3) {
    const spots: { stand: THREE.Vector3; nx: number; nz: number }[] = [];
    for (const layer of ['deck', 'dock'] as Layer[]) {
      const y = layerY(layer);
      for (const k of layer === 'deck' ? this.store.data.tiles : this.store.data.dock) {
        const [i, j] = parseKey(k);
        if (!this.walkableCell(layer, i, j)) continue;
        for (const [a, b] of DIRS) {
          // a neighbouring tile on the same surface, or the other surface's tile above/under it, is no open water
          if (this.store.layerAt(i + a, j + b) || this.isStairWater(i + a, j + b)) continue;
          spots.push({ stand: V(i * TILE + a * (TILE / 2 - 0.36), y, j * TILE + b * (TILE / 2 - 0.36)), nx: a, nz: b });
        }
      }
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

  private isStairWater(i: number, j: number) {
    return this.store.isReserved(i, j) && !this.store.layerAt(i, j);
  }

  /** World center of a structure. */
  centerOf(s: Structure) {
    const n = STRUCTS[s.type].size;
    return V((s.i + (n - 1) / 2) * TILE, this.store.onDock(s) ? DOCK_Y : DECK_Y, (s.j + (n - 1) / 2) * TILE);
  }

  private cells() {
    return this.store.data.tiles.concat(this.store.data.dock).map(parseKey);
  }

  /** Radius that encloses the whole base, docks included (for boats, debris, fish). */
  get extent() {
    let r = 0;
    for (const [i, j] of this.cells()) r = Math.max(r, Math.hypot(i, j) * TILE);
    return r + TILE;
  }

  /** Centre and radius of the platform and dock together, for framing the build camera. */
  get bounds() {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [i, j] of this.cells()) {
      x0 = Math.min(x0, i * TILE); x1 = Math.max(x1, i * TILE);
      z0 = Math.min(z0, j * TILE); z1 = Math.max(z1, j * TILE);
    }
    return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.max(x1 - x0, z1 - z0) / 2 + TILE };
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
