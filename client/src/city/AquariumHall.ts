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
// the camera looks from, like a dollhouse, so the diorama camera never stares at a wall. Big
// windows look out on the sea under your base, where the hall sits: the Aquarium building up on
// the base is only the way in, with stairs down to here, so the hall can grow as big as the
// collection needs (AquariumOutside.ts).

import * as THREE from 'three';
import { FishKind, KIND_ORDER, RARITY_COLOR, Rarity, SPECIES, SPECIES_BY_ID, Species } from '../data/content';
import { HALL_ITEM_BY_ID, HallItemDef } from '../data/hallItems';
import { DECOR_BY_ID, DecorSlot, SPACE, TANK_SIZE, TankSize, sharedSize } from '../data/decor';
import { DRAGON_LOOKS } from '../data/dragons';
import { creatureMotion } from '../fishing/Creatures';
import { catchScale, fishGeometry, gaitOf, isCreatureLook, lookGeometry, lookKey, Gait } from '../fishing/Looks';
import type { SaveData } from '../state/Store';
import { Kit, shade } from '../world/Kit';
import { clamp, damp, mulberry32 } from '../util/math';
import { C, fishShape, pottedPlant } from './props';
import { AquariumOutside, OutsideLook } from './AquariumOutside';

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
  grand: { cw: 3, ch: 2, glass: 2.4, grow: 1.85 },
};
const RARITY_RANK: Record<Rarity, number> = { common: 0, uncommon: 1, rare: 2, epic: 3, legendary: 4, mythic: 5 };
const MARGIN = 1.4; // aisle between the outer tanks and the walls
const ENTRY = 4.2; // open floor by the door
const WALL_H = 3.4;
const BODY = 0.32; // how close the player may come to a tank or wall
const CELL = 0.25; // path-finding grid

/** Rug colour under each section. */
const KIND_RUG: Record<FishKind, string> = {
  fish: '#3f7d8c', shell: '#b5673f', ceph: '#7a5a9c', shark: '#56657a', ray: '#3f8c74', odd: '#9c8a3f', dragon: '#9c3f4a', myth: '#c49a3a',
};

/** One creature swimming in a tank. */
export interface Swimmer {
  species: Species;
  fish: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  swim: { value: THREE.Vector3 };
  gait: Gait;
  scale: number;
  /** Position round its swim loop, and the loop's radii. */
  a: number;
  rx: number;
  rz: number;
  dir: number;
  y: number;
  /** 0 = fed, 1 = hungry: eased so a feeding perks the fish up over a second or two. */
  hunger: number;
  color: THREE.Color;
}

export interface Tank {
  /** The species id for a tank of its own, or 's:' + id for a shared tank. */
  key: string;
  /** Everyone living in it (one, or several in a shared tank). */
  members: Species[];
  /** The first resident (names a tank of its own). */
  species: Species;
  shared: boolean;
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
  swimmers: Swimmer[];
}

/** A landmark or item standing in the hall (data/hallItems.ts). */
export interface HallThing {
  key: string;
  uid: string;
  def: HallItemDef;
  x: number;
  z: number;
  c: number;
  r: number;
  hx: number;
  hz: number;
  group: THREE.Group;
}

/** Anything that takes floor cells: a tank or a hall item. */
interface Piece {
  key: string;
  cw: number;
  ch: number;
  size?: TankSize;
  members?: Species[];
  def?: HallItemDef;
  uid?: string;
}

export class AquariumHall {
  readonly scene = new THREE.Scene();
  tanks: Tank[] = [];
  items: HallThing[] = [];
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
  /** Where each piece stands (floor cell of its back-left corner), by key; and what each piece is. */
  private slots = new Map<string, { c: number; r: number }>();
  private pieces = new Map<string, Piece>();
  private rows = 0;
  private gridLines: THREE.Object3D | null = null;
  private selMark: THREE.Mesh | null = null;
  private outside: AquariumOutside;
  private glassMat = new THREE.MeshStandardMaterial({ color: '#d8f3f8', transparent: true, opacity: 0.2, roughness: 0.08, metalness: 0.1, depthWrite: false });

  constructor() {
    this.scene.add(new THREE.HemisphereLight('#d6f1ff', '#203038', 1.5));
    this.outside = new AquariumOutside(this.scene);
    this.scene.add(this.outside.group);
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
    const list = this.piecesOf(data);
    const rows = this.layout(list, data.tankPos ?? {});
    this.rows = rows;
    this.w = (COLS * PITCH) / 2 + MARGIN;
    this.d = MARGIN + rows * PITCH + ENTRY;
    this.spawn.set(0, 0, this.d - 1.3);
    const rng = mulberry32(7);
    this.outside.build(this.w, this.d);

    // floor, rugs, walls, the door — one baked, opaque mesh each (walls separately so they can hide)
    const k = new Kit();
    k.box(this.w * 2 + 0.6, 0.2, this.d + 0.6, '#2a3c44', { y: -0.1, z: this.d / 2 });
    for (let x = -this.w; x < this.w; x += 1.2) k.box(0.025, 0.012, this.d, '#24343b', { x, y: 0.006, z: this.d / 2 });
    for (let z = 0; z < this.d; z += 1.2) k.box(this.w * 2, 0.012, 0.025, '#24343b', { y: 0.006, z });
    const rugs = new Map<FishKind, { x0: number; x1: number; z0: number; z1: number }[]>();
    list.forEach((p) => {
      if (!p.members) return;
      const kind = p.members[0].kind;
      const { x, z } = this.centre(p.key);
      const hw = (p.cw * PITCH) / 2, hd = (p.ch * PITCH) / 2;
      const r = rugs.get(kind) ?? [];
      r.push({ x0: x - hw + 0.1, x1: x + hw - 0.1, z0: z - hd + 0.1, z1: z + hd - 0.1 });
      rugs.set(kind, r);
    });
    for (const [kind, cells] of rugs) for (const c of cells) k.box(c.x1 - c.x0, 0.02, c.z1 - c.z0, KIND_RUG[kind], { x: (c.x0 + c.x1) / 2, y: 0.02, z: (c.z0 + c.z1) / 2 });
    // a welcome mat and a few plants by the door
    k.box(2.4, 0.03, 1.3, '#8f5a3a', { z: this.d - 0.75, y: 0.025 });
    k.box(2.0, 0.035, 1.0, '#c4874f', { z: this.d - 0.75, y: 0.03 });
    for (const sx of [-1, 1]) pottedPlant(k, sx * 2.0, 0, this.d - 0.6, rng, 1.4);
    for (const sx of [-1, 1]) for (const z of [this.d - 3.2]) pottedPlant(k, sx * (this.w - 0.6), 0, z, rng, 1.6);
    const floor = k.build({ receiveShadow: false, castShadow: false });
    this.root.add(floor);

    // walls: back, left, right, and the front with the doorway, with windows looking out
    let glass = new Kit();
    const wall = (build: (k: Kit) => void, n: THREE.Vector3) => {
      const wk = new Kit();
      glass = new Kit();
      build(wk);
      const obj = wk.build({ castShadow: false, receiveShadow: false });
      if (!glass.empty) obj.add(glass.build({ castShadow: false, receiveShadow: false, material: this.glassMat }));
      this.root.add(obj);
      this.walls.push({ obj, n });
    };
    const wallColor = '#3d6470', trim = '#d8c9a3';
    const WW = 2.0, Y0 = 0.95, Y1 = 2.6; // window width, sill and lintel heights
    /** Window centres along a wall `len` long, evenly spread, none closer than `clear` to the middle. */
    const spread = (len: number, clear = 0) => {
      const n = Math.max(0, Math.floor((len - 1.4) / 4.2));
      return Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * 4.2).filter((x) => Math.abs(x) >= clear);
    };
    const waves = (wk: Kit, len: number, t: { x?: number; z?: number; ry?: number }, wins: number[] = spread(len)) => wk.with(t, () => glass.with(t, () => {
      let at = -len / 2;
      const piece = (a: number, b: number) => b - a > 0.01 && wk.box(b - a, WALL_H, 0.25, wallColor, { x: (a + b) / 2, y: WALL_H / 2 });
      for (const cx of wins) {
        piece(at, cx - WW / 2);
        wk.box(WW, Y0, 0.25, wallColor, { x: cx, y: Y0 / 2 });
        wk.box(WW, WALL_H - Y1, 0.25, wallColor, { x: cx, y: (Y1 + WALL_H) / 2 });
        wk.box(WW + 0.24, 0.1, 0.42, trim, { x: cx, y: Y0 });
        wk.box(WW + 0.24, 0.1, 0.34, trim, { x: cx, y: Y1 });
        for (const sx of [-1, 1]) wk.box(0.1, Y1 - Y0, 0.34, trim, { x: cx + (sx * WW) / 2, y: (Y0 + Y1) / 2 });
        wk.box(0.06, Y1 - Y0, 0.3, trim, { x: cx, y: (Y0 + Y1) / 2 });
        glass.box(WW, Y1 - Y0, 0.04, '#ffffff', { x: cx, y: (Y0 + Y1) / 2 });
        at = cx + WW / 2;
      }
      piece(at, len / 2);
      wk.box(len, 0.2, 0.32, trim, { y: WALL_H - 0.1 });
      wk.box(len, 0.35, 0.3, shade(wallColor, 0.7), { y: 0.175 });
      for (let i = 0; i < Math.floor(len / 1.1); i++) wk.cyl(0.16, 0.16, 0.05, i % 2 ? '#5fb3c2' : '#7fcbd6', { x: -len / 2 + 0.55 + i * 1.1, y: WALL_H - 0.45, z: 0.13, rx: Math.PI / 2 }, 10);
    }));
    wall((wk) => {
      waves(wk, this.w * 2 + 0.5, { z: -0.12 }, spread(this.w * 2 + 0.5, 4.5));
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
      for (const sx of [-1, 1]) waves(wk, side + 0.25, { x: sx * (1.1 + side / 2), z: this.d + 0.12, ry: Math.PI }, spread(side + 0.25));
      // the doorway: a frame, a lintel and a glowing EXIT sign
      wk.box(2.6, 0.5, 0.3, trim, { y: WALL_H - 0.25, z: this.d + 0.12 });
      for (const sx of [-1, 1]) wk.box(0.25, WALL_H, 0.36, trim, { x: sx * 1.15, y: WALL_H / 2, z: this.d + 0.12 });
      wk.box(1.0, 0.3, 0.08, '#3fae5f', { y: WALL_H - 0.75, z: this.d - 0.05 }, true);
    }, new THREE.Vector3(0, 0, 1));

    // the tanks, and the landmarks and items
    for (const p of list) {
      if (p.members) this.tanks.push(this.makeTank(p, data));
      else if (p.def) this.items.push(this.makeItem(p));
    }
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

  /** Every tank (single or shared) in journal order, then the hall's items. */
  private piecesOf(data: SaveData): Piece[] {
    const out: Piece[] = [];
    const shared = data.shared ?? {};
    const sharedOf = (id: string) => Object.keys(shared).find((sid) => shared[sid].includes(id));
    const seen = new Set<string>();
    for (const s of AquariumHall.order()) {
      if (!data.journal[s.id]) continue;
      const sid = sharedOf(s.id);
      if (sid) {
        const key = `s:${sid}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const members = shared[sid].map((id) => SPECIES_BY_ID[id]).filter((m): m is Species => !!m && !!data.journal[m.id]);
        if (!members.length) continue;
        const size = sharedSize(members.reduce((n, m) => n + SPACE[m.rarity], 0)) ?? 'grand';
        out.push({ key, cw: SIZE[size].cw, ch: SIZE[size].ch, size, members });
      } else {
        const size = TANK_SIZE[s.rarity];
        out.push({ key: s.id, cw: SIZE[size].cw, ch: SIZE[size].ch, size, members: [s] });
      }
    }
    for (const it of data.hallItems ?? []) {
      const def = HALL_ITEM_BY_ID[it.id];
      if (def) out.push({ key: `i:${it.uid}`, cw: def.cw, ch: def.ch, def, uid: it.uid });
    }
    return out;
  }

  /** Cells a piece takes across and deep. */
  span(key: string) {
    const p = this.pieces.get(key);
    return p ? { cw: p.cw, ch: p.ch } : { cw: 1, ch: 1 };
  }

  private centre(key: string) {
    const { c, r } = this.slots.get(key)!;
    const { cw, ch } = this.span(key);
    return { x: -(COLS * PITCH) / 2 + (c + cw / 2) * PITCH, z: MARGIN + (r + ch / 2) * PITCH };
  }

  /**
   * Where everything stands: saved spots first (where they still fit), then each piece without one
   * takes the first free gap in order, so small tanks fill in beside the big ones.
   * Returns the rows the hall needs, with a couple spare at the front to move things into.
   */
  private layout(list: Piece[], saved: Record<string, [number, number]>) {
    const used: boolean[][] = [];
    const fits = (c: number, r: number, cw: number, ch: number) => {
      if (c < 0 || r < 0 || c + cw > COLS || r + ch > MAX_ROWS) return false;
      for (let a = 0; a < ch; a++) for (let b = 0; b < cw; b++) if (used[r + a]?.[c + b]) return false;
      return true;
    };
    const take = (p: Piece, c: number, r: number) => {
      for (let a = 0; a < p.ch; a++) for (let b = 0; b < p.cw; b++) (used[r + a] ??= [])[c + b] = true;
      this.slots.set(p.key, { c, r });
    };
    this.slots.clear();
    this.pieces.clear();
    for (const p of list) this.pieces.set(p.key, p);
    const later: Piece[] = [];
    for (const p of list) {
      const s = saved[p.key];
      if (s && fits(s[0], s[1], p.cw, p.ch)) take(p, s[0], s[1]);
      else later.push(p);
    }
    for (const p of later) {
      search: for (let r = 0; r < MAX_ROWS; r++) for (let c = 0; c + p.cw <= COLS; c++) if (fits(c, r, p.cw, p.ch)) {
        take(p, c, r);
        break search;
      }
    }
    return Math.min(MAX_ROWS, Math.max(3, used.length + SPARE_ROWS));
  }

  /** Everything's spot (back-left floor cell), to save. */
  positions(): Record<string, [number, number]> {
    return Object.fromEntries([...this.slots].map(([id, p]) => [id, [p.c, p.r]]));
  }

  /** The spot a piece would take if dropped centred on this floor point. */
  spotAt(key: string, x: number, z: number) {
    const { cw, ch } = this.span(key);
    const c = Math.round((x + (COLS * PITCH) / 2) / PITCH - cw / 2);
    const r = Math.round((z - MARGIN) / PITCH - ch / 2);
    // a tap near a wall still counts, the piece just stays inside the hall
    return { c: Math.max(0, Math.min(COLS - cw, c)), r: Math.max(0, Math.min(this.rows - ch, r)) };
  }

  /** Could this piece stand at (c, r), ignoring where it stands now? */
  canPlace(key: string, c: number, r: number) {
    const { cw, ch } = this.span(key);
    if (c < 0 || r < 0 || c + cw > COLS || r + ch > this.rows) return false;
    for (const [k, p] of this.slots) {
      if (k === key) continue;
      const o = this.span(k);
      if (c < p.c + o.cw && p.c < c + cw && r < p.r + o.ch && p.r < r + ch) return false;
    }
    return true;
  }

  /** Arranging: show the floor grid, and mark the piece picked up (null: none). */
  arranging(on: boolean, picked: string | null = null) {
    if (this.gridLines) this.gridLines.visible = on;
    if (!this.selMark) return;
    const has = !!picked && this.slots.has(picked);
    this.selMark.visible = on && has;
    if (has) {
      const { x, z } = this.centre(picked!);
      const { cw, ch } = this.span(picked!);
      this.selMark.scale.set(cw * PITCH - (PITCH - TANK) + 0.5, 1, ch * PITCH - (PITCH - TANK) + 0.5);
      this.selMark.position.set(x, 0.04, z);
    }
  }

  /** Rebuild one tank in place, after its decorations change. */
  restyle(key: string, data: SaveData) {
    const n = this.tanks.findIndex((t) => t.key === key);
    const p = this.pieces.get(key);
    if (n < 0 || !p) return;
    const old = this.tanks[n];
    this.root.remove(old.group);
    disposeTree(old.group);
    this.tanks[n] = this.makeTank(p, data);
  }

  private makeTank(p: Piece, data: SaveData): Tank {
    const members = p.members!;
    const s = members[0];
    const { x, z } = this.centre(p.key);
    const { c, r } = this.slots.get(p.key)!;
    let seed = 7;
    for (const ch of p.key) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    const rng = mulberry32(seed);
    const caught = true;
    const size = p.size!;
    const dims = SIZE[size];
    const TW = dims.cw * PITCH - (PITCH - TANK), TD = dims.ch * PITCH - (PITCH - TANK);
    const GH = dims.glass;
    const look = data.tankLook?.[p.key] ?? {};
    const pick = (slot: DecorSlot, fallback: string | null) => {
      const id = look[slot];
      return id && (data.decor ?? []).includes(id) ? DECOR_BY_ID[id] : fallback ? DECOR_BY_ID[fallback] : undefined;
    };
    const sand = pick('sand', 'sand')!;
    const light = pick('light', 'day')!;
    const prop = pick('prop', null);
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.userData.piece = p.key;
    const k = new Kit();
    const top = members.reduce((a, m) => (RARITY_RANK[m.rarity] > RARITY_RANK[a.rarity] ? m : a), s);
    const rar = RARITY_COLOR[top.rarity];
    // plinth with a brass plaque on every side, in the (rarest resident's) rarity colour
    k.box(TW, PLINTH, TD, '#4a3426', { y: PLINTH / 2 });
    k.box(TW + 0.08, 0.06, TD + 0.08, '#2e2018', { y: PLINTH });
    for (let i = 0; i < 4; i++) k.with({ ry: (i * Math.PI) / 2 }, () => {
      const face = i % 2 ? TW : TD;
      k.box(0.7, 0.18, 0.03, '#c9a24a', { y: PLINTH * 0.55, z: face / 2 + 0.01 });
      k.box(0.56, 0.06, 0.02, rar, { y: PLINTH * 0.55, z: face / 2 + 0.03 });
    });
    const iw = TW - 0.16, id = TD - 0.16;
    const y0 = PLINTH + 0.03;
    // sand, a rock and some weed
    k.box(iw, 0.12, id, sand.color, { y: y0 + 0.06 }, sand.id === 'abysssand');
    if (sand.id === 'abysssand') for (let i = 0; i < 6; i++) k.sphere(0.03, '#7fe8ff', { x: (rng() - 0.5) * iw * 0.9, y: y0 + 0.13, z: (rng() - 0.5) * id * 0.9 }, 5, 4, true);
    if (sand.id === 'pearlsand') for (let i = 0; i < 5; i++) k.sphere(0.045, '#fffaf0', { x: (rng() - 0.5) * iw * 0.9, y: y0 + 0.14, z: (rng() - 0.5) * id * 0.9 }, 8, 6);
    k.sphere(0.22, '#7a8a8c', { x: -iw / 2 + 0.45 + rng() * 0.2, y: y0 + 0.14, z: -id / 2 + 0.45, sx: 1.4, sy: 0.8 }, 8, 6);
    for (let i = 0; i < 3; i++) k.cyl(0.02, 0.035, (0.35 + rng() * 0.45) * (GH / 1.5), i % 2 ? '#4f9a6f' : '#6fb38a', { x: iw / 2 - 0.3 - i * 0.12, y: y0 + 0.3 * (GH / 1.5), z: -id / 2 + 0.3 + rng() * 0.2, rz: (rng() - 0.5) * 0.4 }, 5);
    // the centrepiece, at the back of the tank, sized to the tank
    if (prop) k.with({ x: -iw * 0.22, y: y0 + 0.12, z: -id / 2 + 0.42 * Math.min(1.6, TD / TANK), s: Math.min(TW, TD) / TANK }, () => centrepiece(k, prop.id, rng));
    // frame: corner posts and rims (the glass itself is a separate see-through box)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(0.06, GH, 0.06, '#9fb9bd', { x: (sx * TW) / 2 - sx * 0.03, y: y0 + GH / 2, z: (sz * TD) / 2 - sz * 0.03 });
    // an open rim (a solid lid would hide the tank from the diorama camera above)
    for (const sx of [-1, 1]) k.box(0.08, 0.08, TD, C.metalDark, { x: sx * (TW / 2 - 0.04), y: y0 + GH + 0.04 });
    for (const sz of [-1, 1]) k.box(TW, 0.08, 0.08, C.metalDark, { z: sz * (TD / 2 - 0.04), y: y0 + GH + 0.04 });
    // a light bar along the back rim, in the tank's light colour
    k.box(TW * 0.8, 0.07, 0.14, light.color, { y: y0 + GH + 0.1, z: -TD / 2 + 0.1 }, true);
    g.add(k.build({ castShadow: false, receiveShadow: false }));

    // the water
    const lit = light.id !== 'day';
    const glow = members.some((m) => m.glow);
    const water = lit ? light.water! : glow ? '#1f4f6a' : '#5fc0cf';
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(iw, GH - 0.14, id),
      new THREE.MeshStandardMaterial({
        color: water,
        transparent: true,
        opacity: 0.32,
        roughness: 0.1,
        depthWrite: false,
        emissive: lit ? shade(water, 0.45) : glow ? '#0f2f45' : '#1d5f6a',
        emissiveIntensity: light.glow ?? 0.5,
      }),
    );
    glass.position.y = y0 + 0.12 + (GH - 0.14) / 2;
    glass.renderOrder = 2;
    g.add(glass);

    const tank: Tank = {
      key: p.key, members, species: s, shared: p.key.startsWith('s:'), caught,
      x, z, c, r, size, hx: TW / 2, hz: TD / 2, glassH: GH, group: g, swimmers: [],
    };
    members.forEach((m, i) => this.addSwimmer(tank, m, data.journal[m.id]?.best ?? 40, y0, i, members.length, rng));
    this.root.add(g);
    return tank;
  }

  /** A resident: the species' own model (or fish outline), sized from your best catch. */
  private addSwimmer(t: Tank, s: Species, best: number, y0: number, i: number, n: number, rng: () => number) {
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
    // true to size but squeezed to fit: a whale is still the biggest thing in the room.
    // Each creature grows as big as its own kind of tank allows, shared tank or not.
    const grow = SIZE[TANK_SIZE[s.rarity]].grow;
    const sc = clamp(0.38 + 0.22 * catchScale(best), 0.5, 1.15) * grow;
    mesh.scale.setScalar(sc);
    mesh.renderOrder = 1;
    t.group.add(mesh);
    // in a shared tank each swims its own loop, nested and spread round, so they don't all bunch up
    const f = n > 1 ? 0.45 + 0.55 * ((i + 1) / n) : 1;
    const rx = Math.max(0.12, (t.hx - 0.08 - sc * 0.45) * f);
    const rz = Math.max(0.12, (t.hz - 0.08 - sc * 0.45) * 0.8 * f);
    const inner = t.glassH - 0.3;
    let y = gait.zone === 'bottom' ? y0 + 0.16 + (gait.lift ?? 0.1) * 0.6 + sc * 0.08
      : gait.zone === 'shallow' ? y0 + inner * 0.78
        : gait.zone === 'deep' ? y0 + inner * 0.42 : y0 + inner * 0.58;
    if (n > 1 && gait.zone !== 'bottom') y = clamp(y + ((i % 3) - 1) * 0.15, y0 + 0.3, y0 + inner);
    t.swimmers.push({
      species: s, fish: mesh, mat, swim: fx.uSwim, gait, scale: sc,
      a: (i / n) * Math.PI * 2 + rng() * 0.6, rx, rz, dir: (i % 2 ? -1 : 1) * (rng() < 0.5 ? 1 : -1), y, hunger: 0,
      color: painted ? new THREE.Color('#ffffff') : new THREE.Color(s.color),
    });
  }

  /** A landmark or item, on its spot. */
  private makeItem(p: Piece): HallThing {
    const { x, z } = this.centre(p.key);
    const { c, r } = this.slots.get(p.key)!;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.userData.piece = p.key;
    const k = new Kit();
    const w = p.cw * PITCH - (PITCH - TANK), d = p.ch * PITCH - (PITCH - TANK);
    // models are drawn about life size; shown a bit larger so they hold their own beside the tanks
    const sc = p.def!.id === 'whale' ? 1.2 : 1.4;
    k.with({ s: sc }, () => hallItemModel(k, p.def!.id, w / sc, d / sc, mulberry32(p.uid!.length * 977 + p.uid!.charCodeAt(0))));
    g.add(k.build({ castShadow: false, receiveShadow: false }));
    this.root.add(g);
    // most items stand smaller than their cell, so the player can walk closer round them
    const fill = p.def!.id === 'whale' ? 0.92 : 0.75;
    return { key: p.key, uid: p.uid!, def: p.def!, x, z, c, r, hx: (w / 2) * fill, hz: (d / 2) * fill, group: g };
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
    for (const t of this.items) if (Math.abs(x - t.x) < t.hx + BODY && Math.abs(z - t.z) < t.hz + BODY) return false;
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

  /** The key of the tank or item an object belongs to. */
  pieceFromObject(o: THREE.Object3D | null): string | null {
    for (; o; o = o.parent) if (o.userData.piece) return o.userData.piece as string;
    return null;
  }

  tankFromObject(o: THREE.Object3D | null): Tank | null {
    const key = this.pieceFromObject(o);
    return key ? this.tanks.find((t) => t.key === key) ?? null : null;
  }

  /** The tank a species lives in. */
  tankOf(speciesId: string) {
    return this.tanks.find((t) => t.members.some((m) => m.id === speciesId));
  }

  /** A piece's name, for hints while arranging. */
  nameOf(key: string) {
    const t = this.tanks.find((k) => k.key === key);
    if (t) return t.shared ? 'shared tank' : `${t.species.name} tank`;
    return this.items.find((k) => k.key === key)?.def.name ?? 'item';
  }

  get pickables() {
    return [...this.tanks.map((t) => t.group), ...this.items.map((t) => t.group)];
  }

  /** Name tags for the tanks near you: who lives there, and whether anyone is hungry. */
  tags(p: THREE.Vector3, tanks: SaveData['tanks'], range = 5.2) {
    return this.tanks
      .filter((t) => Math.hypot(t.x - p.x, t.z - p.z) < range + Math.max(t.hx, t.hz) - 1)
      .map((t) => {
        const hungry = t.members.filter((m) => (tanks[m.id] ?? 0) <= 0).length;
        const top = t.members.reduce((a, m) => (RARITY_RANK[m.rarity] > RARITY_RANK[a.rarity] ? m : a), t.species);
        const name = t.members.length === 1 ? t.species.name : t.members.length === 2 ? `${t.members[0].name} & ${t.members[1].name}` : `Shared tank · ${t.members.length}`;
        return {
          world: { x: t.x, y: PLINTH + t.glassH + 0.45, z: t.z },
          text: `${name}${hungry ? (t.members.length > 1 ? ` · ${hungry} hungry` : ' · hungry') : ''}`,
          color: hungry ? '#e0455f' : RARITY_COLOR[top.rarity],
        };
      });
  }

  // ------------------------------------------------------------------ frame
  update(dt: number, camera: THREE.Camera, tanks: SaveData['tanks']) {
    this.t += dt;
    this.outside.update(dt, camera);
    // dollhouse cut-away: hide the walls between the camera and the room
    const look = new THREE.Vector3();
    camera.getWorldDirection(look);
    for (const w of this.walls) w.obj.visible = w.n.dot(look) < 0.15;

    const grey = new THREE.Color('#7d8784');
    for (const t of this.tanks) for (const f of t.swimmers) {
      const want = (tanks[f.species.id] ?? 0) <= 0 ? 1 : 0;
      f.hunger += (want - f.hunger) * damp(1.5, dt);
      const pace = 1 - 0.7 * f.hunger;
      const sp = (f.gait.speed[0] + f.gait.speed[1]) / 2 * 0.55 * pace;
      f.a += (f.dir * sp * dt) / Math.max(0.2, (f.rx + f.rz) / 2);
      const x = Math.cos(f.a) * f.rx, z = Math.sin(f.a) * f.rz;
      const bob = Math.sin(this.t * 0.7 + t.x + f.a * 0.1) * 0.05 * pace;
      f.fish.position.set(x, f.y + bob, z);
      // face along the loop
      const vx = -Math.sin(f.a) * f.rx * f.dir, vz = Math.cos(f.a) * f.rz * f.dir;
      f.fish.rotation.set(0, Math.atan2(vx, vz) + (f.gait.sideways ? Math.PI / 2 : 0), 0);
      if (f.species.kind === 'ray' || f.gait.style === 7) f.fish.rotation.z = Math.sin(this.t * 0.8) * 0.08;
      const sw = f.swim.value;
      sw.x += dt * f.gait.beat * (0.55 + 0.45 * pace);
      sw.y = f.gait.amp * (0.5 + 0.5 * pace);
      sw.z = 0.04 * f.dir;
      // a hungry fish loses its colour
      f.mat.color.copy(f.color).lerp(grey, f.hunger * 0.65);
    }
  }

  /** The light in the water outside the windows, to match the island's time of day. */
  setOutside(look: OutsideLook) {
    this.outside.setLook(look);
  }

  dispose() {
    this.outside.dispose();
    disposeTree(this.root);
    this.root.clear();
    this.tanks = [];
    this.items = [];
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

/** A hall item (data/hallItems.ts), built round the centre of its floor space (w by d metres). */
function hallItemModel(k: Kit, id: string, w: number, d: number, rng: () => number) {
  const gold = '#f2c14e', brass = '#c9a24a', stone = C.stone;
  const plinth = (pw: number, pd: number, h = 0.3, color = '#4a3426') => {
    k.box(pw, h, pd, color, { y: h / 2 });
    k.box(pw + 0.08, 0.05, pd + 0.08, shade(color, 0.7), { y: h });
    return h;
  };
  switch (id) {
    case 'bench': {
      for (const sx of [-1, 1]) k.box(0.1, 0.42, 0.5, C.metalDark, { x: sx * 0.75, y: 0.21 });
      k.box(1.7, 0.08, 0.55, C.wood, { y: 0.45 });
      k.box(1.7, 0.4, 0.07, C.woodDark, { y: 0.7, z: -0.26, rx: -0.12 });
      break;
    }
    case 'palm': {
      k.cyl(0.32, 0.24, 0.5, '#c0643c', { y: 0.25 }, 12);
      k.cyl(0.34, 0.34, 0.07, '#a8532f', { y: 0.5 }, 12);
      k.cyl(0.07, 0.1, 1.6, '#8a6a42', { y: 1.3, rz: 0.06 }, 7);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        k.box(0.9, 0.04, 0.22, i % 2 ? C.leaf : C.leafLight, { x: Math.cos(a) * 0.4, y: 2.05, z: Math.sin(a) * 0.4, ry: -a, rz: -0.45 });
      }
      break;
    }
    case 'fountain': {
      k.cyl(0.85, 0.9, 0.35, stone, { y: 0.17 }, 18);
      k.cyl(0.72, 0.72, 0.06, '#5fc0cf', { y: 0.33 }, 18, true);
      k.cyl(0.14, 0.18, 0.8, C.stoneDark, { y: 0.6 }, 10);
      k.cyl(0.42, 0.3, 0.14, stone, { y: 1.02 }, 14);
      k.cyl(0.34, 0.34, 0.04, '#5fc0cf', { y: 1.08 }, 14, true);
      fishShape(k, 0, 1.35, 0, 0.45, '#e0922f', { rz: 0.9 });
      for (let i = 0; i < 6; i++) k.sphere(0.04, '#bfeaf2', { x: (rng() - 0.5) * 0.9, y: 0.45 + rng() * 0.6, z: (rng() - 0.5) * 0.9 }, 5, 4, true);
      break;
    }
    case 'kelp': {
      k.cyl(0.5, 0.55, 0.25, C.metalDark, { y: 0.12 }, 14);
      k.cyl(0.5, 0.55, 0.2, C.metalDark, { y: 2.6 }, 14);
      for (let i = 0; i < 7; i++) {
        const a = rng() * Math.PI * 2, r = rng() * 0.3, h = 1.4 + rng() * 0.8;
        k.cyl(0.03, 0.05, h, i % 2 ? '#4f9a6f' : '#6fb38a', { x: Math.cos(a) * r, y: 0.25 + h / 2, z: Math.sin(a) * r, rz: (rng() - 0.5) * 0.2 }, 5);
      }
      for (let i = 0; i < 3; i++) fishShape(k, (rng() - 0.5) * 0.4, 0.9 + i * 0.5, (rng() - 0.5) * 0.3, 0.22, ['#f2b43c', '#9fd6e0', '#e0705a'][i], { ry: rng() * 6 });
      k.cyl(0.46, 0.46, 2.3, '#5fc0cf', { y: 1.4 }, 16, true);
      break;
    }
    case 'lighthouse': {
      const h = plinth(0.9, 0.9);
      k.cyl(0.22, 0.32, 1.3, '#f2ece0', { y: h + 0.65 }, 12);
      for (let i = 0; i < 3; i++) k.cyl(0.33 - i * 0.04 - 0.02, 0.33 - i * 0.04, 0.16, '#c84b3c', { y: h + 0.2 + i * 0.42 }, 12);
      k.cyl(0.26, 0.26, 0.06, C.metalDark, { y: h + 1.33 }, 12);
      k.cyl(0.14, 0.14, 0.24, '#fff3b0', { y: h + 1.48 }, 10, true);
      k.cone(0.2, 0.22, '#c84b3c', { y: h + 1.71 }, 10);
      break;
    }
    case 'ship': {
      const h = plinth(1.3, 0.6);
      k.with({ y: h + 0.18 }, () => {
        k.box(1.0, 0.22, 0.32, C.woodDark, { y: 0.0 });
        k.cone(0.16, 0.3, C.woodDark, { x: 0.62, rz: -Math.PI / 2 }, 4);
        k.box(0.3, 0.14, 0.3, C.wood, { x: -0.38, y: 0.17 });
        for (const [x, mh] of [[-0.15, 0.95], [0.25, 0.8]]) {
          k.cyl(0.018, 0.018, mh, C.woodDark, { x, y: mh / 2 });
          k.box(0.04, mh * 0.6, 0.4, '#f2ece0', { x: x + 0.03, y: mh * 0.55, ry: Math.PI / 2 });
        }
      });
      break;
    }
    case 'treasure': {
      k.box(0.6, 0.32, 0.42, '#8a5a2e', { y: 0.16 });
      for (const sx of [-1, 0, 1]) k.box(0.04, 0.33, 0.43, brass, { x: sx * 0.26, y: 0.165 });
      k.box(0.6, 0.08, 0.42, '#7a4e26', { y: 0.42, z: -0.16, rx: -0.9 });
      k.sphere(0.5, gold, { y: 0.05, z: 0.35, sy: 0.35 }, 10, 6, true);
      for (let i = 0; i < 14; i++) k.cyl(0.06, 0.06, 0.02, gold, { x: (rng() - 0.5) * 1.2, y: 0.02 + rng() * 0.05, z: 0.3 + rng() * 0.5 }, 8, true);
      k.sphere(0.07, '#e0455f', { x: -0.2, y: 0.36, z: 0.12 }, 8, 6, true);
      k.sphere(0.06, '#5fb3f2', { x: 0.15, y: 0.34, z: 0.15 }, 8, 6, true);
      break;
    }
    case 'anchor': {
      const h = plinth(0.8, 0.8, 0.35, '#3a3348');
      k.with({ y: h }, () => {
        k.cyl(0.05, 0.05, 1.2, gold, { y: 0.75 }, 8, true);
        k.box(0.6, 0.06, 0.06, gold, { y: 1.2 }, true);
        k.cyl(0.1, 0.1, 0.04, gold, { y: 1.42, rx: Math.PI / 2 }, 10, true);
        k.cyl(0.45, 0.45, 0.06, gold, { y: 0.4, rx: Math.PI / 2 }, 16, true);
        for (const sx of [-1, 1]) k.cone(0.09, 0.2, gold, { x: sx * 0.44, y: 0.5, rz: sx * 0.3 }, 4, true);
      });
      break;
    }
    case 'trophy': {
      k.box(0.9, 0.7, 0.9, C.woodDark, { y: 0.35 });
      k.box(0.8, 0.9, 0.8, '#bfeaf2', { y: 1.15 }, true);
      k.cyl(0.12, 0.16, 0.12, gold, { y: 0.78 }, 10, true);
      k.cyl(0.03, 0.03, 0.3, gold, { y: 0.98 }, 6, true);
      fishShape(k, 0, 1.25, 0, 0.5, gold, { rz: 0.2 });
      break;
    }
    case 'whale': {
      const bone = '#ece3cf';
      const len = Math.min(w * 0.9, 4.4);
      for (const x of [-len * 0.3, len * 0.3]) {
        k.box(0.5, 0.18, 0.5, '#4a3426', { x, y: 0.09 });
        k.cyl(0.05, 0.05, 0.9, C.metalDark, { x, y: 0.55 }, 6);
      }
      k.with({ y: 1.05 }, () => {
        k.sphere(0.5, bone, { x: len * 0.42, sx: 1.4, sy: 0.7 }, 10, 6); // skull
        k.cyl(0.05, 0.08, len * 0.9, bone, { rz: Math.PI / 2 }, 6); // spine
        for (let i = 0; i < 9; i++) {
          const x = len * 0.28 - i * (len * 0.075), r = 0.5 - Math.abs(i - 2) * 0.05;
          for (const sz of [-1, 1]) k.cyl(0.025, 0.025, r * 1.3, bone, { x, y: -r * 0.35, z: sz * r * 0.42, rx: sz * 0.8 }, 5);
        }
        k.box(0.5, 0.05, 0.25, bone, { x: -len * 0.46, ry: 0.4 });
        k.box(0.5, 0.05, 0.25, bone, { x: -len * 0.46, ry: -0.4 });
      });
      break;
    }
    case 'dragon': {
      const h = plinth(1.0, 1.0, 0.35, C.stoneDark);
      const bronze = '#b07a3c';
      k.with({ y: h }, () => {
        for (let i = 0; i < 8; i++) {
          const a = i * 0.8, r = 0.38 - i * 0.02;
          k.sphere(0.15 - i * 0.008, bronze, { x: Math.cos(a) * r, y: 0.15 + i * 0.13, z: Math.sin(a) * r }, 8, 6);
        }
        k.sphere(0.18, bronze, { x: 0.1, y: 1.25, z: 0.05, sx: 1.4 }, 10, 7);
        for (const sz of [-1, 1]) k.cone(0.04, 0.22, '#8a5a2e', { x: 0.0, y: 1.42, z: sz * 0.08, rz: 0.5 }, 5);
        for (const sz of [-1, 1]) k.sphere(0.035, '#f2c14e', { x: 0.3, y: 1.3, z: sz * 0.07 }, 6, 4, true);
      });
      break;
    }
    case 'lanterns': {
      const red = '#c8423c';
      for (const sx of [-1, 1]) k.cyl(0.07, 0.08, 2.1, red, { x: sx * 0.75, y: 1.05 }, 8);
      k.box(2.0, 0.12, 0.18, red, { y: 2.05 });
      k.box(2.2, 0.1, 0.22, '#2e2018', { y: 2.18 });
      k.box(1.6, 0.08, 0.12, red, { y: 1.75 });
      for (const x of [-0.45, 0, 0.45]) {
        k.cyl(0.01, 0.01, 0.2, '#2e2018', { x, y: 1.6 }, 4);
        k.sphere(0.13, '#ffb04a', { x, y: 1.42, sy: 1.2 }, 9, 7, true);
      }
      break;
    }
  }
  void d;
}
