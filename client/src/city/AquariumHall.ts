// Inside the Aquarium: a hall you walk around in, with a glass tank for every species you have
// caught, swimming in its own shape and colours with the same body motion as out in the sea.
// Tanks stand on a grid of floor cells. The player arranges them (Arrange in the hall's bar), and
// where they put each one is saved (SaveData.tankPos); a new catch takes the first free spot in
// journal order. A coloured rug under each tank shows its kind (fish, shellfish, ... legends).
//
// Rarer fish get more room: wide tanks for rare and epic species, two-by-two showcase tanks for
// legendary and mythic ones. Every caught fish's tank can be dressed up (data/decor.ts): its sand,
// a centrepiece and the colour of its light.
//
// The hall is its own little scene, built each time you walk in. Walls are cut away on the side
// the camera looks from, like a dollhouse, so the diorama camera never stares at a wall.

import * as THREE from 'three';
import { FishKind, KIND_ORDER, RARITY_COLOR, SPECIES, Species } from '../data/content';
import { DECOR_BY_ID, DecorSlot, TANK_SIZE, TankSize } from '../data/decor';
import { DRAGON_LOOKS } from '../data/dragons';
import { creatureMotion } from '../fishing/Creatures';
import { catchScale, fishGeometry, gaitOf, isCreatureLook, lookGeometry, lookKey, Gait } from '../fishing/Looks';
import type { SaveData } from '../state/Store';
import { Kit, shade } from '../world/Kit';
import { clamp, damp, mulberry32 } from '../util/math';
import { C, fishShape, pottedPlant } from './props';

const COLS = 8;
const SPARE_ROWS = 2; // empty rows kept at the front, room to move tanks into
const MAX_ROWS = 24;
const PITCH = 3.4; // tank centre to tank centre
const TANK = 1.9; // footprint of a small tank and its plinth (bigger tanks span more cells)
const PLINTH = 0.55;
/** Cells a tank spans (across, deep), its glass height, and how much bigger its fish may grow. */
const SIZE: Record<TankSize, { cw: number; ch: number; glass: number; grow: number }> = {
  small: { cw: 1, ch: 1, glass: 1.5, grow: 1 },
  wide: { cw: 2, ch: 1, glass: 1.8, grow: 1.3 },
  showcase: { cw: 2, ch: 2, glass: 2.3, grow: 1.85 },
};
const MARGIN = 1.4; // aisle between the outer tanks and the walls
const ENTRY = 4.2; // open floor by the door
const WALL_H = 3.4;
const BODY = 0.32; // how close the player may come to a tank or wall
const CELL = 0.25; // path-finding grid

/** Rug colour under each section. */
const KIND_RUG: Record<FishKind, string> = {
  fish: '#3f7d8c', shell: '#b5673f', ceph: '#7a5a9c', shark: '#56657a', ray: '#3f8c74', odd: '#9c8a3f', dragon: '#9c3f4a', myth: '#c49a3a',
};

export interface Tank {
  species: Species;
  /** Caught at least once: a fish lives here. */
  caught: boolean;
  x: number;
  z: number;
  /** Floor cell of the tank's back-left corner. */
  c: number;
  r: number;
  size: TankSize;
  /** Half the tank's footprint across and deep, and its glass height. */
  hx: number;
  hz: number;
  glassH: number;
  group: THREE.Group;
  fish?: THREE.Mesh;
  mat?: THREE.MeshStandardMaterial;
  swim?: { value: THREE.Vector3 };
  gait?: Gait;
  scale: number;
  /** Position round the tank's swim loop, and the loop's radii. */
  a: number;
  rx: number;
  rz: number;
  dir: number;
  y: number;
  /** 0 = fed, 1 = hungry: eased so a feeding perks the fish up over a second or two. */
  hunger: number;
  color: THREE.Color;
}

export class AquariumHall {
  readonly scene = new THREE.Scene();
  tanks: Tank[] = [];
  /** Where you come in, and the doormat that takes you back out. */
  readonly spawn = new THREE.Vector3();
  private root = new THREE.Group();
  private walls: { obj: THREE.Object3D; n: THREE.Vector3 }[] = [];
  private w = 0; // interior half-width
  private d = 0; // interior depth (z runs 0 at the back wall .. d at the door)
  private blocked: Uint8Array = new Uint8Array(0);
  private gw = 0;
  private gh = 0;
  private t = 0;
  /** Where each tank stands (floor cell of its back-left corner), by species. */
  private slots = new Map<string, { c: number; r: number }>();
  private rows = 0;
  private gridLines: THREE.Object3D | null = null;
  private selMark: THREE.Mesh | null = null;

  constructor() {
    this.scene.background = new THREE.Color('#0d2329');
    this.scene.add(new THREE.HemisphereLight('#d6f1ff', '#203038', 1.5));
    const key = new THREE.DirectionalLight('#fff1dc', 1.3);
    key.position.set(-6, 14, 8);
    this.scene.add(key, this.root);
  }

  get halfWidth() { return this.w; }
  get depth() { return this.d; }
  /** Species in journal order. */
  static order() {
    return KIND_ORDER.flatMap((k) => SPECIES.filter((s) => s.kind === k));
  }

  get cols() { return COLS; }

  /** (Re)build the hall for this save: which tanks hold fish, how big each catch was. */
  build(data: SaveData) {
    this.dispose();
    const list = AquariumHall.order().filter((s) => data.journal[s.id]);
    const rows = this.layout(list, data.tankPos ?? {});
    this.rows = rows;
    this.w = (COLS * PITCH) / 2 + MARGIN;
    this.d = MARGIN + rows * PITCH + ENTRY;
    this.spawn.set(0, 0, this.d - 1.3);
    const rng = mulberry32(7);

    // floor, rugs, walls, the door — one baked, opaque mesh each (walls separately so they can hide)
    const k = new Kit();
    k.box(this.w * 2 + 0.6, 0.2, this.d + 0.6, '#2a3c44', { y: -0.1, z: this.d / 2 });
    for (let x = -this.w; x < this.w; x += 1.2) k.box(0.025, 0.012, this.d, '#24343b', { x, y: 0.006, z: this.d / 2 });
    for (let z = 0; z < this.d; z += 1.2) k.box(this.w * 2, 0.012, 0.025, '#24343b', { y: 0.006, z });
    const rugs = new Map<FishKind, { x0: number; x1: number; z0: number; z1: number }[]>();
    list.forEach((s) => {
      const { x, z } = this.centre(s);
      const sz = SIZE[TANK_SIZE[s.rarity]];
      const hw = (sz.cw * PITCH) / 2, hd = (sz.ch * PITCH) / 2;
      const r = rugs.get(s.kind) ?? [];
      r.push({ x0: x - hw + 0.1, x1: x + hw - 0.1, z0: z - hd + 0.1, z1: z + hd - 0.1 });
      rugs.set(s.kind, r);
    });
    for (const [kind, cells] of rugs) for (const c of cells) k.box(c.x1 - c.x0, 0.02, c.z1 - c.z0, KIND_RUG[kind], { x: (c.x0 + c.x1) / 2, y: 0.02, z: (c.z0 + c.z1) / 2 });
    // a welcome mat and a few plants by the door
    k.box(2.4, 0.03, 1.3, '#8f5a3a', { z: this.d - 0.75, y: 0.025 });
    k.box(2.0, 0.035, 1.0, '#c4874f', { z: this.d - 0.75, y: 0.03 });
    for (const sx of [-1, 1]) pottedPlant(k, sx * 2.0, 0, this.d - 0.6, rng, 1.4);
    for (const sx of [-1, 1]) for (const z of [this.d - 3.2]) pottedPlant(k, sx * (this.w - 0.6), 0, z, rng, 1.6);
    const floor = k.build({ receiveShadow: false, castShadow: false });
    this.root.add(floor);

    // walls: back, left, right, and the front with the doorway
    const wall = (build: (k: Kit) => void, n: THREE.Vector3) => {
      const wk = new Kit();
      build(wk);
      const obj = wk.build({ castShadow: false, receiveShadow: false });
      this.root.add(obj);
      this.walls.push({ obj, n });
    };
    const wallColor = '#3d6470', trim = '#d8c9a3';
    const waves = (wk: Kit, len: number, t: { x?: number; z?: number; ry?: number }) => wk.with(t, () => {
      wk.box(len, WALL_H, 0.25, wallColor, { y: WALL_H / 2 });
      wk.box(len, 0.2, 0.32, trim, { y: WALL_H - 0.1 });
      wk.box(len, 0.35, 0.3, shade(wallColor, 0.7), { y: 0.175 });
      for (let i = 0; i < Math.floor(len / 1.1); i++) wk.cyl(0.16, 0.16, 0.05, i % 2 ? '#5fb3c2' : '#7fcbd6', { x: -len / 2 + 0.55 + i * 1.1, y: WALL_H - 0.45, z: 0.13, rx: Math.PI / 2 }, 10);
    });
    wall((wk) => {
      waves(wk, this.w * 2 + 0.5, { z: -0.12 });
      // a big mural tank set into the back wall
      wk.box(6, 2.0, 0.1, '#2d7f95', { y: 1.6, z: 0.02 }, true);
      wk.box(6.3, 0.15, 0.2, C.metalDark, { y: 2.65, z: 0.05 });
      wk.box(6.3, 0.15, 0.2, C.metalDark, { y: 0.55, z: 0.05 });
      for (let i = 0; i < 5; i++) fishShape(wk, -2.2 + i * 1.1, 1.2 + (i % 2) * 0.7, 0.1, 0.5 + (i % 3) * 0.15, ['#f2b43c', '#e0705a', '#9fd6e0', '#f2e6c8', '#e0922f'][i], { ry: i % 2 ? Math.PI : 0 });
    }, new THREE.Vector3(0, 0, -1));
    wall((wk) => waves(wk, this.d + 0.5, { x: -this.w - 0.12, z: this.d / 2, ry: Math.PI / 2 }), new THREE.Vector3(-1, 0, 0));
    wall((wk) => waves(wk, this.d + 0.5, { x: this.w + 0.12, z: this.d / 2, ry: -Math.PI / 2 }), new THREE.Vector3(1, 0, 0));
    wall((wk) => {
      const side = this.w - 1.1;
      for (const sx of [-1, 1]) waves(wk, side + 0.25, { x: sx * (1.1 + side / 2), z: this.d + 0.12, ry: Math.PI });
      // the doorway: a frame, a lintel and a glowing EXIT sign
      wk.box(2.6, 0.5, 0.3, trim, { y: WALL_H - 0.25, z: this.d + 0.12 });
      for (const sx of [-1, 1]) wk.box(0.25, WALL_H, 0.36, trim, { x: sx * 1.15, y: WALL_H / 2, z: this.d + 0.12 });
      wk.box(1.0, 0.3, 0.08, '#3fae5f', { y: WALL_H - 0.75, z: this.d - 0.05 }, true);
    }, new THREE.Vector3(0, 0, 1));

    // the tanks
    list.forEach((s) => this.tanks.push(this.makeTank(s, data)));
    // the floor grid, shown while arranging, and the marker under a picked-up tank
    const gk = new Kit();
    for (let c = 0; c <= COLS; c++) gk.box(0.05, 0.015, rows * PITCH, '#8fd3df', { x: -(COLS * PITCH) / 2 + c * PITCH, y: 0.045, z: MARGIN + (rows * PITCH) / 2 }, true);
    for (let r = 0; r <= rows; r++) gk.box(COLS * PITCH, 0.015, 0.05, '#8fd3df', { y: 0.045, z: MARGIN + r * PITCH }, true);
    this.gridLines = gk.build({ castShadow: false, receiveShadow: false });
    this.gridLines.visible = false;
    this.root.add(this.gridLines);
    this.selMark = new THREE.Mesh(new THREE.BoxGeometry(1, 0.04, 1), new THREE.MeshBasicMaterial({ color: '#f2c14e', transparent: true, opacity: 0.85 }));
    this.selMark.visible = false;
    this.root.add(this.selMark);
    this.grid();
  }

  /** Cells a species' tank takes across and deep. */
  static span(s: Species) {
    const { cw, ch } = SIZE[TANK_SIZE[s.rarity]];
    return { cw, ch };
  }

  private centre(s: Species) {
    const { c, r } = this.slots.get(s.id)!;
    const { cw, ch } = AquariumHall.span(s);
    return { x: -(COLS * PITCH) / 2 + (c + cw / 2) * PITCH, z: MARGIN + (r + ch / 2) * PITCH };
  }

  /**
   * Where every tank stands: saved spots first (where they still fit), then each tank without one
   * takes the first free gap in journal order, so small tanks fill in beside the big ones.
   * Returns the rows the hall needs, with a couple spare at the front to move tanks into.
   */
  private layout(list: Species[], saved: Record<string, [number, number]>) {
    const used: boolean[][] = [];
    const fits = (c: number, r: number, cw: number, ch: number) => {
      if (c < 0 || r < 0 || c + cw > COLS || r + ch > MAX_ROWS) return false;
      for (let a = 0; a < ch; a++) for (let b = 0; b < cw; b++) if (used[r + a]?.[c + b]) return false;
      return true;
    };
    const take = (s: Species, c: number, r: number) => {
      const { cw, ch } = AquariumHall.span(s);
      for (let a = 0; a < ch; a++) for (let b = 0; b < cw; b++) (used[r + a] ??= [])[c + b] = true;
      this.slots.set(s.id, { c, r });
    };
    this.slots.clear();
    const later: Species[] = [];
    for (const s of list) {
      const p = saved[s.id];
      const { cw, ch } = AquariumHall.span(s);
      if (p && fits(p[0], p[1], cw, ch)) take(s, p[0], p[1]);
      else later.push(s);
    }
    for (const s of later) {
      const { cw, ch } = AquariumHall.span(s);
      search: for (let r = 0; r < MAX_ROWS; r++) for (let c = 0; c + cw <= COLS; c++) if (fits(c, r, cw, ch)) {
        take(s, c, r);
        break search;
      }
    }
    return Math.min(MAX_ROWS, Math.max(3, used.length + SPARE_ROWS));
  }

  /** Every tank's spot (back-left floor cell), to save. */
  positions(): Record<string, [number, number]> {
    return Object.fromEntries([...this.slots].map(([id, p]) => [id, [p.c, p.r]]));
  }

  /** The spot a tank would take if dropped centred on this floor point. */
  spotAt(s: Species, x: number, z: number) {
    const { cw, ch } = AquariumHall.span(s);
    const c = Math.round((x + (COLS * PITCH) / 2) / PITCH - cw / 2);
    const r = Math.round((z - MARGIN) / PITCH - ch / 2);
    // a tap near a wall still counts, the tank just stays inside the hall
    return { c: Math.max(0, Math.min(COLS - cw, c)), r: Math.max(0, Math.min(this.rows - ch, r)) };
  }

  /** Could this species' tank stand at (c, r), ignoring where it stands now? */
  canPlace(s: Species, c: number, r: number) {
    const { cw, ch } = AquariumHall.span(s);
    if (c < 0 || r < 0 || c + cw > COLS || r + ch > this.rows) return false;
    for (const t of this.tanks) {
      if (t.species.id === s.id) continue;
      const o = AquariumHall.span(t.species);
      if (c < t.c + o.cw && t.c < c + cw && r < t.r + o.ch && t.r < r + ch) return false;
    }
    return true;
  }

  /** Arranging: show the floor grid, and mark the tank picked up (null: none). */
  arranging(on: boolean, picked: string | null = null) {
    if (this.gridLines) this.gridLines.visible = on;
    const t = picked ? this.tanks.find((k) => k.species.id === picked) : undefined;
    if (!this.selMark) return;
    this.selMark.visible = on && !!t;
    if (t) {
      this.selMark.scale.set(t.hx * 2 + 0.5, 1, t.hz * 2 + 0.5);
      this.selMark.position.set(t.x, 0.04, t.z);
    }
  }

  /** Rebuild one tank in place, after its decorations change. */
  restyle(speciesId: string, data: SaveData) {
    const n = this.tanks.findIndex((t) => t.species.id === speciesId);
    if (n < 0) return;
    const old = this.tanks[n];
    this.root.remove(old.group);
    disposeTree(old.group);
    this.tanks[n] = this.makeTank(old.species, data);
  }

  private makeTank(s: Species, data: SaveData): Tank {
    const { x, z } = this.centre(s);
    const { c, r } = this.slots.get(s.id)!;
    const rng = mulberry32(7 + SPECIES.indexOf(s) * 131);
    const entry = data.journal[s.id];
    const caught = !!entry;
    const size = TANK_SIZE[s.rarity];
    const dims = SIZE[size];
    const TW = dims.cw * PITCH - (PITCH - TANK), TD = dims.ch * PITCH - (PITCH - TANK);
    const GH = dims.glass;
    const look = data.tankLook?.[s.id] ?? {};
    const pick = (slot: DecorSlot, fallback: string | null) => {
      const id = look[slot];
      return id && (data.decor ?? []).includes(id) ? DECOR_BY_ID[id] : fallback ? DECOR_BY_ID[fallback] : undefined;
    };
    const sand = caught ? pick('sand', 'sand')! : undefined;
    const light = caught ? pick('light', 'day')! : undefined;
    const prop = caught ? pick('prop', null) : undefined;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.userData.species = s.id;
    const k = new Kit();
    const rar = RARITY_COLOR[s.rarity];
    // plinth with a brass plaque on every side, in the rarity's colour
    k.box(TW, PLINTH, TD, '#4a3426', { y: PLINTH / 2 });
    k.box(TW + 0.08, 0.06, TD + 0.08, '#2e2018', { y: PLINTH });
    for (let i = 0; i < 4; i++) k.with({ ry: (i * Math.PI) / 2 }, () => {
      const face = i % 2 ? TW : TD;
      k.box(0.7, 0.18, 0.03, '#c9a24a', { y: PLINTH * 0.55, z: face / 2 + 0.01 });
      k.box(0.56, 0.06, 0.02, caught ? rar : '#6a6052', { y: PLINTH * 0.55, z: face / 2 + 0.03 });
    });
    const iw = TW - 0.16, id = TD - 0.16;
    const y0 = PLINTH + 0.03;
    // sand, a rock and some weed (empty tanks get pale, dry sand and no weed)
    k.box(iw, 0.12, id, sand ? sand.color : '#b9b2a2', { y: y0 + 0.06 }, sand?.id === 'abysssand');
    if (sand?.id === 'abysssand') for (let i = 0; i < 6; i++) k.sphere(0.03, '#7fe8ff', { x: (rng() - 0.5) * iw * 0.9, y: y0 + 0.13, z: (rng() - 0.5) * id * 0.9 }, 5, 4, true);
    if (sand?.id === 'pearlsand') for (let i = 0; i < 5; i++) k.sphere(0.045, '#fffaf0', { x: (rng() - 0.5) * iw * 0.9, y: y0 + 0.14, z: (rng() - 0.5) * id * 0.9 }, 8, 6);
    k.sphere(0.22, caught ? '#7a8a8c' : '#8f8a80', { x: -iw / 2 + 0.45 + rng() * 0.2, y: y0 + 0.14, z: -id / 2 + 0.45, sx: 1.4, sy: 0.8 }, 8, 6);
    if (caught) for (let i = 0; i < 3; i++) k.cyl(0.02, 0.035, (0.35 + rng() * 0.45) * (GH / 1.5), i % 2 ? '#4f9a6f' : '#6fb38a', { x: iw / 2 - 0.3 - i * 0.12, y: y0 + 0.3 * (GH / 1.5), z: -id / 2 + 0.3 + rng() * 0.2, rz: (rng() - 0.5) * 0.4 }, 5);
    // the centrepiece, at the back of the tank, sized to the tank
    if (prop) k.with({ x: -iw * 0.22, y: y0 + 0.12, z: -id / 2 + 0.42 * Math.min(1.6, TD / TANK), s: Math.min(TW, TD) / TANK }, () => centrepiece(k, prop.id, rng));
    // frame: corner posts and rims (the glass itself is a separate see-through box)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(0.06, GH, 0.06, '#9fb9bd', { x: (sx * TW) / 2 - sx * 0.03, y: y0 + GH / 2, z: (sz * TD) / 2 - sz * 0.03 });
    // an open rim (a solid lid would hide the tank from the diorama camera above)
    for (const sx of [-1, 1]) k.box(0.08, 0.08, TD, C.metalDark, { x: sx * (TW / 2 - 0.04), y: y0 + GH + 0.04 });
    for (const sz of [-1, 1]) k.box(TW, 0.08, 0.08, C.metalDark, { z: sz * (TD / 2 - 0.04), y: y0 + GH + 0.04 });
    // a light bar along the back rim, in the tank's light colour: lit for caught tanks
    k.box(TW * 0.8, 0.07, 0.14, light ? light.color : '#5a6467', { y: y0 + GH + 0.1, z: -TD / 2 + 0.1 }, caught);
    g.add(k.build({ castShadow: false, receiveShadow: false }));

    // water (caught) or bare glass (empty)
    const lit = light && light.id !== 'day';
    const water = lit ? light.water! : s.glow ? '#1f4f6a' : '#5fc0cf';
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(iw, GH - 0.14, id),
      new THREE.MeshStandardMaterial({
        color: caught ? water : '#d7eef2',
        transparent: true,
        opacity: caught ? 0.32 : 0.12,
        roughness: 0.1,
        depthWrite: false,
        emissive: caught ? (lit ? shade(water, 0.45) : s.glow ? '#0f2f45' : '#1d5f6a') : '#000000',
        emissiveIntensity: light?.glow ?? 0.5,
      }),
    );
    glass.position.y = y0 + 0.12 + (GH - 0.14) / 2;
    glass.renderOrder = 2;
    g.add(glass);

    const tank: Tank = {
      species: s, caught, x, z, c, r, size, hx: TW / 2, hz: TD / 2, glassH: GH, group: g, scale: 1,
      a: rng() * Math.PI * 2, rx: 0.4, rz: 0.4, dir: rng() < 0.5 ? 1 : -1, y: y0 + GH / 2, hunger: 0, color: new THREE.Color(s.color),
    };
    if (caught) this.addFish(tank, entry.best, y0, dims.grow);
    this.root.add(g);
    return tank;
  }

  /** The tank's resident: the species' own model (or fish outline), sized from your best catch. */
  private addFish(t: Tank, best: number, y0: number, grow: number) {
    const s = t.species;
    const dragon = !!DRAGON_LOOKS[s.id];
    const key = lookKey(s);
    const shared = dragon ? null : lookGeometry(key);
    const geo = shared ?? fishGeometry(dragon ? 'eel' : 'std');
    const painted = !!shared && isCreatureLook(key);
    const mat = new THREE.MeshStandardMaterial(painted ? { vertexColors: true, roughness: 0.6 } : { color: s.color, roughness: 0.55 });
    if (s.glow) {
      mat.emissive.set(s.glow);
      mat.emissiveIntensity = 0.6;
    }
    const fx = creatureMotion(mat);
    const gait = dragon ? gaitOf('fish:eel') : gaitOf(key);
    fx.uStyle.value = gait.style;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.sharedGeo = !!shared;
    // true to size but squeezed to fit: a whale is still the biggest thing in the room
    // (bigger tanks let their fish grow bigger)
    const sc = clamp(0.38 + 0.22 * catchScale(best), 0.5, 1.15) * grow;
    mesh.scale.setScalar(sc);
    mesh.renderOrder = 1;
    t.group.add(mesh);
    t.rx = Math.max(0.12, t.hx - 0.08 - sc * 0.45);
    t.rz = Math.max(0.12, (t.hz - 0.08 - sc * 0.45) * 0.8);
    const inner = t.glassH - 0.3;
    t.y = gait.zone === 'bottom' ? y0 + 0.16 + (gait.lift ?? 0.1) * 0.6 + sc * 0.08
      : gait.zone === 'shallow' ? y0 + inner * 0.78
        : gait.zone === 'deep' ? y0 + inner * 0.42 : y0 + inner * 0.58;
    t.fish = mesh;
    t.mat = mat;
    t.swim = fx.uSwim;
    t.gait = gait;
    t.scale = sc;
    t.color = painted ? new THREE.Color('#ffffff') : new THREE.Color(s.color);
  }

  // ------------------------------------------------------------------ walking
  /** Mark grid cells the player can't stand in: outside the walls, or against a tank. */
  private grid() {
    this.gw = Math.ceil((this.w * 2) / CELL);
    this.gh = Math.ceil(this.d / CELL);
    this.blocked = new Uint8Array(this.gw * this.gh);
    for (let j = 0; j < this.gh; j++) for (let i = 0; i < this.gw; i++) {
      const x = -this.w + (i + 0.5) * CELL, z = (j + 0.5) * CELL;
      this.blocked[j * this.gw + i] = this.walkable(x, z) ? 0 : 1;
    }
  }

  walkable = (x: number, z: number) => {
    if (x < -this.w + BODY || x > this.w - BODY || z < BODY || z > this.d - 0.25) return false;
    for (const t of this.tanks) if (Math.abs(x - t.x) < t.hx + BODY && Math.abs(z - t.z) < t.hz + BODY) return false;
    return true;
  };

  heightAt = () => 0;

  /** Standing on the doormat: time to go back outside. */
  atDoor(p: THREE.Vector3) {
    return Math.abs(p.x) < 1.0 && p.z > this.d - 0.5;
  }

  private cellOf(x: number, z: number): [number, number] {
    return [clamp(Math.floor((x + this.w) / CELL), 0, this.gw - 1), clamp(Math.floor(z / CELL), 0, this.gh - 1)];
  }

  /** A walking route (grid search, then straightened) or null if there is no way there. */
  findPath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] | null {
    const [si, sj] = this.cellOf(from.x, from.z);
    let [gi, gj] = this.cellOf(to.x, to.z);
    const free = (i: number, j: number) => i >= 0 && j >= 0 && i < this.gw && j < this.gh && !this.blocked[j * this.gw + i];
    if (!free(gi, gj)) {
      // tapped on a tank or a wall: aim for the nearest free cell instead
      let best: [number, number] | null = null, bd = Infinity;
      for (let r = 1; r < 12 && !best; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (!free(gi + di, gj + dj)) continue;
        const dd = di * di + dj * dj;
        if (dd < bd) (bd = dd), (best = [gi + di, gj + dj]);
      }
      if (!best) return null;
      [gi, gj] = best;
    }
    const prev = new Int32Array(this.gw * this.gh).fill(-1);
    const start = sj * this.gw + si, goal = gj * this.gw + gi;
    prev[start] = start;
    const q = [start];
    for (let h = 0; h < q.length && prev[goal] < 0; h++) {
      const c = q[h], ci = c % this.gw, cj = (c - ci) / this.gw;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const ni = ci + di, nj = cj + dj;
        if (!free(ni, nj)) continue;
        if (di && dj && (!free(ci + di, cj) || !free(ci, cj + dj))) continue; // no corner cutting
        const n = nj * this.gw + ni;
        if (prev[n] >= 0) continue;
        prev[n] = c;
        q.push(n);
      }
    }
    if (prev[goal] < 0) return null;
    const cells: THREE.Vector3[] = [];
    for (let c = goal; c !== start; c = prev[c]) {
      const ci = c % this.gw;
      cells.push(new THREE.Vector3(-this.w + (ci + 0.5) * CELL, 0, ((c - ci) / this.gw + 0.5) * CELL));
    }
    cells.reverse();
    if (cells.length && (to.x !== cells[cells.length - 1].x || to.z !== cells[cells.length - 1].z) && this.walkable(to.x, to.z)) cells.push(to.clone().setY(0));
    // string-pull: keep only the corners a straight walk can't skip
    const out: THREE.Vector3[] = [];
    let a = from.clone();
    for (let n = 0; n < cells.length; n++) {
      const next = cells[n + 1];
      if (next && this.clear(a, next)) continue;
      out.push(cells[n]);
      a = cells[n];
    }
    return out;
  }

  private clear(a: THREE.Vector3, b: THREE.Vector3) {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.ceil(len / (CELL * 0.5));
    for (let s = 1; s <= steps; s++) {
      const f = s / steps;
      if (!this.walkable(a.x + (b.x - a.x) * f, a.z + (b.z - a.z) * f)) return false;
    }
    return true;
  }

  /** The closest spot beside a tank to stand and look in from. */
  approach(t: Tank, from: THREE.Vector3) {
    const ox = t.hx + BODY + 0.25, oz = t.hz + BODY + 0.25;
    const spots = [[0, oz], [0, -oz], [ox, 0], [-ox, 0]]
      .map(([dx, dz]) => new THREE.Vector3(t.x + dx, 0, t.z + dz))
      .filter((p) => this.walkable(p.x, p.z))
      .sort((p, q) => p.distanceToSquared(from) - q.distanceToSquared(from));
    for (const p of spots) {
      const path = this.findPath(from, p);
      if (path) return { path, face: new THREE.Vector3(t.x, 0, t.z) };
    }
    return null;
  }

  tankFromObject(o: THREE.Object3D | null): Tank | null {
    for (; o; o = o.parent) if (o.userData.species) return this.tanks.find((t) => t.species.id === o!.userData.species) ?? null;
    return null;
  }

  get pickables() {
    return this.tanks.map((t) => t.group);
  }

  /** Name tags for the tanks near you: the species, and whether it is hungry. */
  tags(p: THREE.Vector3, tanks: SaveData['tanks'], range = 5.2) {
    return this.tanks
      .filter((t) => Math.hypot(t.x - p.x, t.z - p.z) < range)
      .map((t) => {
        const hungry = t.caught && (tanks[t.species.id] ?? 0) <= 0;
        return {
          world: { x: t.x, y: PLINTH + t.glassH + 0.45, z: t.z },
          text: t.caught ? `${t.species.name}${hungry ? ' · hungry' : ''}` : '???',
          color: t.caught ? (hungry ? '#e0455f' : RARITY_COLOR[t.species.rarity]) : '#9aa39f',
        };
      });
  }

  // ------------------------------------------------------------------ frame
  update(dt: number, camera: THREE.Camera, tanks: SaveData['tanks']) {
    this.t += dt;
    // dollhouse cut-away: hide the walls between the camera and the room
    const look = new THREE.Vector3();
    camera.getWorldDirection(look);
    for (const w of this.walls) w.obj.visible = w.n.dot(look) < 0.15;

    const grey = new THREE.Color('#7d8784');
    for (const t of this.tanks) {
      if (!t.fish || !t.gait || !t.swim || !t.mat) continue;
      const want = (tanks[t.species.id] ?? 0) <= 0 ? 1 : 0;
      t.hunger += (want - t.hunger) * damp(1.5, dt);
      const pace = 1 - 0.7 * t.hunger;
      const sp = (t.gait.speed[0] + t.gait.speed[1]) / 2 * 0.55 * pace;
      t.a += (t.dir * sp * dt) / Math.max(0.2, (t.rx + t.rz) / 2);
      const x = Math.cos(t.a) * t.rx, z = Math.sin(t.a) * t.rz;
      const bob = Math.sin(this.t * 0.7 + t.x) * 0.05 * pace;
      t.fish.position.set(x, t.y + bob, z);
      // face along the loop
      const vx = -Math.sin(t.a) * t.rx * t.dir, vz = Math.cos(t.a) * t.rz * t.dir;
      t.fish.rotation.set(0, Math.atan2(vx, vz) + (t.gait.sideways ? Math.PI / 2 : 0), 0);
      if (t.species.kind === 'ray' || t.gait.style === 7) t.fish.rotation.z = Math.sin(this.t * 0.8) * 0.08;
      const sw = t.swim.value;
      sw.x += dt * t.gait.beat * (0.55 + 0.45 * pace);
      sw.y = t.gait.amp * (0.5 + 0.5 * pace);
      sw.z = 0.04 * t.dir;
      // a hungry fish loses its colour
      t.mat.color.copy(t.color).lerp(grey, t.hunger * 0.65);
    }
  }

  dispose() {
    disposeTree(this.root);
    this.root.clear();
    this.tanks = [];
    this.gridLines = null;
    this.selMark = null;
    this.walls = [];
  }
}

/** For the tank card: how long the tank stays fed, as text. */
export function fedFor(secs: number) {
  if (secs <= 0) return 'Hungry';
  const m = Math.ceil(secs / 60);
  return m >= 60 ? `Fed for ${Math.floor(m / 60)}h ${m % 60}m` : `Fed for ${m}m`;
}

function disposeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    // the species models belong to Looks.ts and are shared: drop only what the hall made itself
    if (!m.userData.sharedGeo) m.geometry.dispose();
    (Array.isArray(m.material) ? m.material : [m.material]).forEach((mm) => mm.dispose());
  });
}

/** A tank's centrepiece (data/decor.ts), built round its own base at the origin, about 0.7 m across. */
function centrepiece(k: Kit, id: string, rng: () => number) {
  switch (id) {
    case 'castle': {
      const stone = '#c9b48a', dark = '#8f7a55';
      k.box(0.46, 0.3, 0.3, stone, { y: 0.15 });
      k.box(0.14, 0.14, 0.04, '#3a3026', { y: 0.07, z: 0.15 });
      for (const sx of [-1, 1]) {
        k.cyl(0.09, 0.1, 0.5, stone, { x: sx * 0.24, y: 0.25 });
        k.cone(0.12, 0.18, '#b0503e', { x: sx * 0.24, y: 0.59 }, 8);
      }
      k.cyl(0.1, 0.11, 0.62, stone, { y: 0.31, z: -0.06 });
      k.cone(0.13, 0.22, '#b0503e', { y: 0.73, z: -0.06 }, 8);
      for (let i = 0; i < 4; i++) k.box(0.06, 0.06, 0.05, dark, { x: -0.15 + i * 0.1, y: 0.33, z: 0.13 });
      break;
    }
    case 'coral': {
      const cols = ['#f0705a', '#f2b43c', '#e86fa8', '#9b6fe0'];
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2, r = 0.1 + rng() * 0.18, h = 0.2 + rng() * 0.3;
        const c = cols[i % cols.length], x = Math.cos(a) * r, z = Math.sin(a) * r * 0.7;
        k.cyl(0.025, 0.04, h, c, { x, y: h / 2, z, rz: (rng() - 0.5) * 0.5, rx: (rng() - 0.5) * 0.4 }, 6);
        k.sphere(0.06, c, { x, y: h, z }, 7, 5);
      }
      k.sphere(0.13, '#e86fa8', { y: 0.06, sy: 0.5 }, 10, 6);
      break;
    }
    case 'chest': {
      k.box(0.42, 0.22, 0.28, '#8a5a2e', { y: 0.11 });
      for (const sx of [-1, 0, 1]) k.box(0.03, 0.23, 0.29, '#c9a24a', { x: sx * 0.18, y: 0.115 });
      k.box(0.42, 0.06, 0.28, '#7a4e26', { y: 0.29, z: -0.1, rx: -0.9 });
      for (let i = 0; i < 9; i++) k.cyl(0.035, 0.035, 0.015, '#f2c14e', { x: (rng() - 0.5) * 0.5, y: 0.01 + (i % 3) * 0.015, z: 0.18 + rng() * 0.12 }, 8, true);
      k.sphere(0.12, '#f2c14e', { y: 0.2, sy: 0.4 }, 8, 5, true);
      break;
    }
    case 'wreck': {
      const wood = '#7a5a3e';
      k.with({ rz: 0.25, ry: 0.4 }, () => {
        k.box(0.7, 0.18, 0.24, wood, { y: 0.12 });
        k.box(0.5, 0.06, 0.26, '#5e4430', { y: 0.24 });
        k.cone(0.13, 0.22, wood, { x: 0.43, y: 0.12, rz: -Math.PI / 2 }, 4);
        k.cyl(0.02, 0.02, 0.6, '#5e4430', { y: 0.5 });
        k.box(0.3, 0.22, 0.01, '#d8cfb0', { y: 0.55, x: 0.04 });
      });
      k.sphere(0.05, '#9fd6e0', { x: -0.2, y: 0.35, z: 0.1 }, 6, 4);
      break;
    }
    case 'vent': {
      k.cyl(0.1, 0.2, 0.45, '#2f2a3a', { y: 0.22 }, 9);
      k.cyl(0.07, 0.11, 0.25, '#3a3348', { y: 0.55 }, 9);
      k.sphere(0.08, '#5be0c8', { y: 0.7 }, 8, 6, true);
      for (let i = 0; i < 4; i++) k.sphere(0.03 + rng() * 0.02, '#5be0c8', { x: (rng() - 0.5) * 0.12, y: 0.8 + i * 0.12, z: (rng() - 0.5) * 0.1 }, 6, 4, true);
      for (const sx of [-1, 1]) k.cyl(0.05, 0.09, 0.22, '#2f2a3a', { x: sx * 0.2, y: 0.11, z: 0.06 }, 7);
      break;
    }
    case 'palace': {
      const pearl = '#f2e6ff';
      k.cyl(0.3, 0.32, 0.12, '#e6d8f0', { y: 0.06 }, 14);
      k.cyl(0.18, 0.2, 0.32, pearl, { y: 0.28 }, 14);
      k.sphere(0.19, pearl, { y: 0.44, sy: 0.9 }, 14, 8);
      for (const [x, z] of [[-0.24, 0.05], [0.24, 0.05], [0, -0.22]]) {
        k.cyl(0.06, 0.07, 0.3, pearl, { x, y: 0.2, z }, 10);
        k.sphere(0.08, '#f8d8ec', { x, y: 0.38, z }, 10, 6);
      }
      k.sphere(0.07, '#ffffff', { y: 0.68 }, 12, 8, true);
      for (let i = 0; i < 3; i++) k.box(0.06, 0.1, 0.02, '#c9a24a', { x: -0.06 + i * 0.06, y: 0.2, z: 0.2 });
      break;
    }
  }
}
