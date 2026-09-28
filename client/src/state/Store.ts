// Game state + economy. Every mutation is a named command (craft tile, place, plant, sell...)
// so in Phase 2 each maps 1:1 onto a server endpoint and the server becomes authoritative.

import {
  BAIT_COST, CROP_BY_ID, Cost, DEBRIS, HOOK_COST, MATS, MAT_NAME, MAX_BOATS, Mat, PALETTES, ROD_CRAFT, ROPE_RECIPE, SMELT_COST,
  SMELT_SECONDS, STRUCTS, StructType, boatCost, boatIncome, boatUpgradeCost, scaleCost, upgradeCost, wetSeconds,
} from '../data/content';
import { BOUND, inBounds, key, parseKey, tileCost } from '../data/grid';

export interface Structure { id: string; type: StructType; i: number; j: number; level: number; rot: number; pal: number; crop?: CropState; smelt?: SmeltState }
export interface SmeltState { q: number; t: number } // queued ingots, seconds into the current one
export type StoreEvent = { kind: 'metal'; id: string } | { kind: 'sprinkled'; id: string };
export interface CropState { id: string; growth: number; wet: number } // growth 0..1, wet = seconds of moisture left
export interface BoatState { id: string; level: number; pal: number }
/** [speciesId, sizeCm, rawValue] — tuple keeps saves small (Telegram CloudStorage is 4 KB/key). */
export type CatchEntry = [string, number, number];

export interface SaveData {
  v: 2;
  coins: number;
  earned: number;
  mats: Record<Mat, number>;
  water: number;
  seeds: Record<string, number>;
  crops: Record<string, number>; // harvested produce
  rod: number;
  bait: number;
  hook: number;
  hat: boolean;
  cooler: CatchEntry[];
  tiles: string[];
  structs: Structure[];
  boats: BoatState[];
  journal: Record<string, { n: number; best: number }>;
  harvests: Record<string, number>;
  player: { x: number; z: number };
  seen: number;
  tips: number;
}

const START_TILES: string[] = [];
for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) START_TILES.push(key(i, j));

export const defaultSave = (): SaveData => ({
  v: 2,
  coins: 25,
  earned: 0,
  mats: { wood: 6, fiber: 0, scrap: 0, rope: 2, metal: 0 },
  water: 0,
  seeds: { radish: 3 },
  crops: {},
  rod: 1,
  bait: 1,
  hook: 1,
  hat: true,
  cooler: [],
  tiles: START_TILES,
  structs: [{ id: 'home', type: 'house', i: -1, j: -1, level: 1, rot: 0, pal: 0 }],
  boats: [],
  journal: {},
  harvests: {},
  player: { x: 1.2, z: 2.4 },
  seen: Date.now(),
  tips: 0,
});

export type Result = { ok: true; msg?: string; amount?: number } | { ok: false; msg: string };
const fail = (msg: string): Result => ({ ok: false, msg });
const OK: Result = { ok: true };

const OFFLINE_CAP_S = 8 * 3600;
const OFFLINE_RATE = 0.5;

let uid = 0;
const newId = () => Date.now().toString(36) + (uid++).toString(36);

export class Store {
  private listeners = new Set<() => void>();
  private tileSet: Set<string>;
  /** Side-effect notifications for the view (floating text etc.). */
  onEvent?: (e: StoreEvent) => void;
  constructor(public data: SaveData) {
    // older saves predate crafting: fill in new fields
    for (const m of MATS) data.mats[m] ??= 0;
    data.hook ??= 1;
    data.hat ??= true;
    this.tileSet = new Set(data.tiles);
  }

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit() {
    for (const fn of this.listeners) fn();
  }

  // ---------- derived stats ----------
  levels(type: StructType) {
    let n = 0;
    for (const s of this.data.structs) if (s.type === type) n += s.level;
    return n;
  }
  get coolerCap() { return Math.min(40, 12 + 4 * this.levels('house')); }
  get sellMult() { return 1 + 0.08 * this.levels('market'); }
  get luck() { return this.data.bait - 1 + 0.5 * this.levels('bait'); }
  get boatSlots() { return Math.min(MAX_BOATS, this.levels('boathouse')); }
  get boatMult() { return 1 + 0.15 * this.levels('lighthouse') + 0.05 * this.levels('boathouse'); }
  get charm() { return 1 + 0.03 * this.levels('garden'); }
  get waterCap() { return 8 * this.levels('collector'); }
  /** Seconds per unit of rain water collected, across all collectors. */
  get waterRate() { return this.levels('collector') * (1 / 30); }
  boatRate(level: number) { return boatIncome(level) * this.boatMult * this.charm; }
  get income() {
    const base = 0.25 * this.levels('house') + 0.8 * this.levels('smoke');
    const boats = this.data.boats.reduce((s, b) => s + boatIncome(b.level) * this.boatMult, 0);
    return (base + boats) * this.charm;
  }
  get coolerValue() { return this.data.cooler.reduce((s, c) => s + c[2], 0) * this.sellMult; }
  get cropValue() { return Object.entries(this.data.crops).reduce((s, [id, n]) => s + CROP_BY_ID[id].price * n, 0) * this.sellMult; }
  get extraTiles() { return this.data.tiles.length - 9; }
  get nextTileCost(): Cost { return tileCost(this.extraTiles); }

  // ---------- costs ----------
  canAfford(c: Cost) {
    for (const [m, v] of Object.entries(c)) {
      const have = m === 'coins' ? this.data.coins : this.data.mats[m as Mat];
      if ((have ?? 0) < (v ?? 0)) return false;
    }
    return true;
  }
  missing(c: Cost) {
    const out: string[] = [];
    for (const [m, v] of Object.entries(c)) {
      const have = m === 'coins' ? this.data.coins : this.data.mats[m as Mat];
      if ((have ?? 0) < (v ?? 0)) out.push(`${(v ?? 0) - (have ?? 0)} ${MAT_NAME[m as Mat]}`);
    }
    return out.length ? `Need ${out.join(', ')} more.` : '';
  }
  private pay(c: Cost): boolean {
    if (!this.canAfford(c)) return false;
    for (const [m, v] of Object.entries(c)) {
      if (m === 'coins') this.data.coins -= v ?? 0;
      else this.data.mats[m as Mat] -= v ?? 0;
    }
    return true;
  }
  private gain(n: number) {
    this.data.coins += n;
    this.data.earned += n;
  }

  // ---------- time ----------
  private frac = 0;
  private waterFrac = 0;
  tick(dt: number) {
    let changed = false;
    this.frac += this.income * dt;
    if (this.frac >= 1) {
      const whole = Math.floor(this.frac);
      this.frac -= whole;
      this.gain(whole);
      changed = true;
    }
    if (this.simulate(dt, true)) changed = true;
    if (changed) this.emit();
  }

  /** Advances water, sprinklers, crops and smelters. Shared by live play and offline catch-up. */
  private simulate(dt: number, live: boolean) {
    let changed = false;
    if (this.data.water < this.waterCap) {
      this.waterFrac += this.waterRate * dt;
      if (this.waterFrac >= 1) {
        const n = Math.floor(this.waterFrac);
        this.waterFrac -= n;
        this.data.water = Math.min(this.waterCap, this.data.water + n);
        changed = true;
      }
    }
    for (const s of this.data.structs) {
      if (s.type === 'sprinkler') for (const bed of this.bedsNear(s)) {
        const c = bed.crop!;
        if (c.growth < 1 && c.wet <= 0 && this.data.water >= 1) {
          this.data.water--;
          c.wet = wetSeconds(CROP_BY_ID[c.id]);
          if (live) this.onEvent?.({ kind: 'sprinkled', id: bed.id });
          changed = true;
        }
      }
      if (s.crop && this.growCrop(s.crop, dt)) changed = true;
      if (s.smelt && s.smelt.q > 0) {
        s.smelt.t += dt;
        const each = SMELT_SECONDS[s.level - 1] ?? 15;
        while (s.smelt.q > 0 && s.smelt.t >= each) {
          s.smelt.t -= each;
          s.smelt.q--;
          this.data.mats.metal++;
          if (live) this.onEvent?.({ kind: 'metal', id: s.id });
          changed = true;
        }
        if (s.smelt.q === 0) s.smelt.t = 0;
      }
    }
    return changed;
  }

  /** Planted beds a sprinkler reaches (Chebyshev distance = its level). */
  bedsNear(sp: Structure) {
    return this.data.structs.filter((b) => b.type === 'bed' && b.crop && Math.max(Math.abs(b.i - sp.i), Math.abs(b.j - sp.j)) <= sp.level);
  }
  /** Advances one crop; returns true when it visibly changes stage. */
  private growCrop(c: CropState, dt: number) {
    if (c.growth >= 1 || c.wet <= 0) return false;
    const def = CROP_BY_ID[c.id];
    const t = Math.min(dt, c.wet);
    const before = Math.floor(c.growth * 4);
    c.wet = Math.max(0, c.wet - dt);
    c.growth = Math.min(1, c.growth + t / def.grow);
    return Math.floor(c.growth * 4) !== before || c.wet === 0;
  }
  applyOffline(now = Date.now()) {
    const secs = Math.min(OFFLINE_CAP_S, Math.max(0, (now - this.data.seen) / 1000));
    const amount = Math.floor(secs * this.income * OFFLINE_RATE);
    if (amount > 0) this.gain(amount);
    // step in chunks so sprinklers can re-water crops while the player was away
    for (let left = secs; left > 0; left -= 20) this.simulate(Math.min(20, left), false);
    return { secs, amount };
  }

  // ---------- gathering ----------
  addLoot(debrisId: string): { text: string; seed?: string } {
    const d = DEBRIS.find((x) => x.id === debrisId)!;
    const parts: string[] = [];
    const bonus = this.data.hook >= 3 ? 1 : 0;
    for (const m of MATS) {
      const n = (d.loot[m] ?? 0) + (d.loot[m] ? bonus : 0);
      if (n) {
        this.data.mats[m] += n;
        parts.push(`+${n} ${m}`);
      }
    }
    let seed: string | undefined;
    if (d.seedChance && Math.random() < d.seedChance) {
      const pool = ['radish', 'radish', 'carrot', 'carrot', 'tomato', 'cabbage', 'eggplant'];
      seed = pool[Math.floor(Math.random() * pool.length)];
      this.data.seeds[seed] = (this.data.seeds[seed] ?? 0) + 1;
      parts.push(`+1 ${CROP_BY_ID[seed].name} seed`);
    }
    this.emit();
    return { text: parts.join(' '), seed };
  }

  // ---------- fishing ----------
  addCatch(speciesId: string, size: number, value: number) {
    const j = (this.data.journal[speciesId] ??= { n: 0, best: 0 });
    const firstTime = j.n === 0;
    const record = size > j.best;
    j.n++;
    j.best = Math.max(j.best, Math.round(size));
    const kept = this.data.cooler.length < this.coolerCap;
    if (kept) this.data.cooler.push([speciesId, Math.round(size), Math.round(value * 10) / 10]);
    this.emit();
    return { kept, firstTime, record };
  }
  sellAll(): Result {
    const amount = Math.round(this.coolerValue + this.cropValue);
    if (amount <= 0) return fail('Nothing to sell yet.');
    this.data.cooler = [];
    this.data.crops = {};
    this.gain(amount);
    this.emit();
    return { ok: true, amount };
  }

  // ---------- gear & seeds ----------
  // ---------- crafting ----------
  has(type: StructType) {
    return this.data.structs.some((s) => s.type === type);
  }
  craftRope(n: number): Result {
    if (!this.has('workbench')) return fail('Build a Workbench first.');
    const cost = scaleCost(ROPE_RECIPE, n);
    if (!this.pay(cost)) return fail(this.missing(cost));
    this.data.mats.rope += n;
    this.emit();
    return OK;
  }
  upgradeRod(): Result {
    if (!this.has('workbench')) return fail('Rod upgrades are crafted at a Workbench.');
    const cost = ROD_CRAFT[this.data.rod - 1];
    if (!cost) return fail('Rod is maxed out.');
    if ((cost.metal ?? 0) > 0 && !this.has('smelter') && this.data.mats.metal < (cost.metal ?? 0)) return fail('Needs metal — build a Smelter.');
    if (!this.pay(cost)) return fail(this.missing(cost));
    this.data.rod++;
    this.emit();
    return OK;
  }
  upgradeHook(): Result {
    if (!this.has('workbench')) return fail('Build a Workbench first.');
    const cost = HOOK_COST[this.data.hook - 1];
    if (!cost) return fail('Hook is maxed out.');
    if (!this.pay(cost)) return fail(this.missing(cost));
    this.data.hook++;
    this.emit();
    return OK;
  }
  /** Queue `n` metal ingots in a smelter (pays scrap + fuel up front). */
  smelt(id: string, n: number): Result {
    const s = this.structById(id);
    if (!s || s.type !== 'smelter') return fail('Not a smelter.');
    const queued = s.smelt?.q ?? 0;
    if (queued + n > 10) return fail('The smelter holds up to 10 at a time.');
    const cost = scaleCost(SMELT_COST, n);
    if (!this.pay(cost)) return fail(this.missing(cost));
    s.smelt = { q: queued + n, t: s.smelt?.t ?? 0 };
    this.emit();
    return OK;
  }
  upgradeBait(): Result {
    const cost = BAIT_COST[this.data.bait - 1];
    if (cost === undefined) return fail('Bait is maxed out.');
    if (!this.pay({ coins: cost })) return fail('Not enough coins.');
    this.data.bait++;
    this.emit();
    return OK;
  }
  buySeeds(cropId: string, n = 1): Result {
    const c = CROP_BY_ID[cropId];
    if (!c) return fail('Unknown seed.');
    if (!this.pay({ coins: c.seed * n })) return fail('Not enough coins.');
    this.data.seeds[cropId] = (this.data.seeds[cropId] ?? 0) + n;
    this.emit();
    return OK;
  }

  // ---------- territory ----------
  hasTile(i: number, j: number) {
    return this.tileSet.has(key(i, j));
  }
  canExpand(i: number, j: number) {
    return inBounds(i, j) && !this.hasTile(i, j) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => this.hasTile(i + a, j + b));
  }
  expansionSpots(): [number, number][] {
    const out: [number, number][] = [];
    for (let i = -BOUND; i <= BOUND; i++) for (let j = -BOUND; j <= BOUND; j++) if (this.canExpand(i, j)) out.push([i, j]);
    return out;
  }
  addTile(i: number, j: number): Result {
    if (!this.canExpand(i, j)) return fail('Platforms must connect to your base.');
    const cost = this.nextTileCost;
    if (!this.pay(cost)) return fail(this.missing(cost));
    this.data.tiles.push(key(i, j));
    this.tileSet.add(key(i, j));
    this.emit();
    return OK;
  }
  removeTile(i: number, j: number): Result {
    if (!this.hasTile(i, j)) return fail('No platform here.');
    if (this.structAt(i, j)) return fail('Clear this tile first.');
    if (this.data.tiles.length <= 9) return fail('Your starting platform must stay.');
    const rest = this.data.tiles.filter((k) => k !== key(i, j));
    if (!connected(rest)) return fail('That would cut your base in two.');
    this.data.tiles = rest;
    this.tileSet.delete(key(i, j));
    const cost = tileCost(this.extraTiles);
    this.data.mats.wood += Math.floor((cost.wood ?? 0) / 2);
    this.emit();
    return OK;
  }

  // ---------- structures ----------
  structAt(i: number, j: number): Structure | undefined {
    return this.data.structs.find((s) => {
      const n = STRUCTS[s.type].size;
      return i >= s.i && i < s.i + n && j >= s.j && j < s.j + n;
    });
  }
  structById(id: string) {
    return this.data.structs.find((s) => s.id === id);
  }
  /** Can a structure of `type` be anchored with its min corner at (i, j)? */
  fits(type: StructType, i: number, j: number) {
    const n = STRUCTS[type].size;
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) if (!this.hasTile(i + a, j + b) || this.structAt(i + a, j + b)) return false;
    return true;
  }
  /** Anchor for a structure that should cover the tapped tile, or null. */
  anchorFor(type: StructType, i: number, j: number): [number, number] | null {
    const n = STRUCTS[type].size;
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) if (this.fits(type, i - a, j - b)) return [i - a, j - b];
    return null;
  }
  place(type: StructType, i: number, j: number): Result {
    const need = STRUCTS[type].requires;
    if (need && !this.has(need)) return fail(`Requires a ${STRUCTS[need].name}.`);
    const at = this.anchorFor(type, i, j);
    if (!at) return fail(STRUCTS[type].size > 1 ? 'Needs a free 2×2 area of platform.' : 'This tile is taken.');
    if (!this.pay(STRUCTS[type].cost)) return fail(this.missing(STRUCTS[type].cost));
    this.data.structs.push({ id: newId(), type, i: at[0], j: at[1], level: 1, rot: 0, pal: Math.floor(Math.random() * PALETTES.length) });
    this.emit();
    return OK;
  }
  upgrade(id: string): Result {
    const s = this.structById(id);
    if (!s) return fail('Nothing to upgrade.');
    if (s.level >= STRUCTS[s.type].maxLevel) return fail('Already max level.');
    const cost = upgradeCost(s.type, s.level);
    if (!this.pay(cost)) return fail(this.missing(cost));
    s.level++;
    this.emit();
    return OK;
  }
  remove(id: string): Result {
    const s = this.structById(id);
    if (!s) return fail('Nothing here.');
    if (s.id === 'home') return fail('You can’t tear down your home.');
    if (s.type === 'boathouse' && this.data.boats.length > this.boatSlots - s.level) return fail('Your boats need this boathouse.');
    this.data.structs = this.data.structs.filter((x) => x !== s);
    const refund = STRUCTS[s.type].cost;
    for (const m of MATS) this.data.mats[m] += Math.floor((refund[m] ?? 0) / 2);
    this.data.water = Math.min(this.data.water, this.waterCap);
    this.emit();
    return OK;
  }
  repaint(id: string, pal: number): Result {
    const s = this.structById(id);
    if (!s) return fail('Nothing here.');
    s.pal = ((pal % PALETTES.length) + PALETTES.length) % PALETTES.length;
    this.emit();
    return OK;
  }
  rotate(id: string): Result {
    const s = this.structById(id);
    if (!s) return fail('Nothing here.');
    s.rot = (s.rot + 1) % 4;
    this.emit();
    return OK;
  }

  // ---------- farming ----------
  plant(id: string, cropId: string): Result {
    const s = this.structById(id);
    if (!s || s.type !== 'bed') return fail('Not a garden bed.');
    if (s.crop) return fail('Something is already growing.');
    if (!this.data.seeds[cropId]) return fail('No seeds of that kind.');
    this.data.seeds[cropId]--;
    s.crop = { id: cropId, growth: 0, wet: 0 };
    this.emit();
    return { ok: true, msg: 'Planted! Now water it.' };
  }
  water(id: string): Result {
    const s = this.structById(id);
    if (!s?.crop) return fail('Nothing planted.');
    if (s.crop.growth >= 1) return fail('Ready to harvest!');
    if (s.crop.wet > 5) return fail('The soil is still wet.');
    if (this.data.water < 1) return fail(this.levels('collector') ? 'Out of water — wait for rain.' : 'Build a Rain Collector for water.');
    this.data.water--;
    s.crop.wet = wetSeconds(CROP_BY_ID[s.crop.id]);
    this.emit();
    return OK;
  }
  harvest(id: string): Result {
    const s = this.structById(id);
    if (!s?.crop || s.crop.growth < 1) return fail('Not ready yet.');
    const c = s.crop.id;
    this.data.crops[c] = (this.data.crops[c] ?? 0) + 1;
    this.data.harvests[c] = (this.data.harvests[c] ?? 0) + 1;
    if (Math.random() < 0.35) this.data.seeds[c] = (this.data.seeds[c] ?? 0) + 1;
    s.crop = undefined;
    this.emit();
    return { ok: true, msg: CROP_BY_ID[c].name };
  }

  // ---------- boats ----------
  buyBoat(): Result {
    if (this.data.boats.length >= this.boatSlots) return fail(this.boatSlots ? 'Upgrade a Boathouse for more slots.' : 'Build a Boathouse first.');
    if (!this.pay({ coins: boatCost(this.data.boats.length) })) return fail('Not enough coins.');
    this.data.boats.push({ id: newId(), level: 1, pal: this.data.boats.length % 6 });
    this.emit();
    return OK;
  }
  upgradeBoat(id: string): Result {
    const b = this.data.boats.find((x) => x.id === id);
    if (!b) return fail('No such boat.');
    if (b.level >= 5) return fail('Boat is maxed out.');
    if (!this.pay({ coins: boatUpgradeCost(b.level) })) return fail('Not enough coins.');
    b.level++;
    this.emit();
    return OK;
  }
  repaintBoat(id: string): Result {
    const b = this.data.boats.find((x) => x.id === id);
    if (!b) return fail('No such boat.');
    b.pal = (b.pal + 1) % 6;
    this.emit();
    return OK;
  }

  toggleHat(): Result {
    this.data.hat = !this.data.hat;
    this.emit();
    return OK;
  }

  setTip(bit: number) { this.data.tips |= bit; }
  hasTip(bit: number) { return (this.data.tips & bit) !== 0; }
}

function connected(tiles: string[]) {
  if (!tiles.length) return true;
  const set = new Set(tiles);
  const seen = new Set([tiles[0]]);
  const stack = [tiles[0]];
  while (stack.length) {
    const [i, j] = parseKey(stack.pop()!);
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = key(i + a, j + b);
      if (set.has(k) && !seen.has(k)) (seen.add(k), stack.push(k));
    }
  }
  return seen.size === set.size;
}
