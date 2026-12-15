// Game state + economy. Every mutation is a named command (craft tile, place, plant, sell...)
// so in Phase 2 each maps 1:1 onto a server endpoint and the server becomes authoritative.
//
// Economy shape: coins come out of *selling what you catch and grow*, never out of thin air.
// Buildings and boats produce materials, preserved fish and reach — not a coins-per-second tap.
// Pearls and dragon scales only drop off rare catches, so the top of every gear ladder is gated
// by fishing skill and luck rather than by how long you left the game open.

import {
  CROPS, CROP_BY_ID, Cost, DEBRIS, FEED_SECONDS, FEED_TOPUP, FIND_BY_ID, FIND_RESPAWN_MS, GEAR, GearKind, HOOKS, LURES, MATS, MAT_NAME, MAX_BOATS, Mat, PALETTES, REELS, RODS, ROPE_RECIPE,
  NURSERY_RANGE, SMELT_COST, SMELT_SECONDS, SPECIES, SPECIES_BY_ID, STRUCTS, StructType, TREE_LOOT, TREE_REGROW_MS, TreeKind, boatCost, boatLootPool, boatTripSeconds, boatUpgradeCost, boatYield,
  feederReserve, feederSeconds, foodOf, nurseryRare, nurseryReach, scaleCost, smokeBatch, smokeMult, smokeSeconds, upgradeCost, wetSeconds,
} from '../data/content';
import { ACHIEVEMENTS, Achievement } from '../data/achievements';
import { DECOR_BY_ID, DECOR_DEFAULT, DecorSlot, SPACE, TankLook, sharedSize } from '../data/decor';
import { HALL_ITEM_BY_ID } from '../data/hallItems';
import { GRAM_ITEMS, GramGrant } from '../data/gram';
import { HATS, HAT_BY_ID } from '../data/hats';
import { ROD_SKIN_BY_ID } from '../data/rodSkins';
import { PerkKind, RESIDENTS, RESIDENT_BY_ID, ResidentDef, WANDERER } from '../data/residents';
import { HULLS, MODULES, SHIP_STYLES, STYLE_BY_ID, ShipPart, StyleSlot, holdSlots, isFreeStyle, shipSpeed } from '../data/ships';
import {
  BOUND, DEFAULT_STAIR, MAX_DOCK_TILES, dockBoatBonus, dockLuck, dockTileCost, inBounds, inDockBounds, key, landingOf, parseKey, stairCells, tileCost,
} from '../data/grid';

export interface Structure { id: string; type: StructType; i: number; j: number; level: number; rot: number; pal: number; crop?: CropState; smelt?: SmeltState; cure?: CureState; grind?: number }
export interface SmeltState { q: number; t: number } // queued ingots, seconds into the current one
export interface CureState { n: number; value: number; t: number } // fish curing, their raw value, seconds elapsed
export type StoreEvent =
  | { kind: 'metal'; id: string }
  | { kind: 'sprinkled'; id: string }
  | { kind: 'smoked'; id: string; text: string }
  | { kind: 'haul'; id: string; text: string }
  | { kind: 'harvested'; id: string; text: string };
export interface CropState { id: string; growth: number; wet: number } // growth 0..1, wet = seconds of moisture left
export interface BoatState { id: string; level: number; pal: number; t?: number } // t = seconds into the current trip
/** looted: island key -> [bitmask of emptied item spots, when the first was taken (ms)].
 *  chopped: island key -> [indices of felled trees, when the first came down (ms)]. */
export interface SeaState { seed: number; charted: string[]; looted: Record<string, [number, number]>; chopped?: Record<string, [number[], number]> }
/** Your own ship: hull tier (1-based), module levels, the look, and the finery you own. */
export interface ShipState {
  hull: number; engine: number; sonar: number; hold: number;
  paint: string; trim: string; sail: string; flag: string; figure: string;
  owned: string[];
}
const newShip = (): ShipState => ({ hull: 1, engine: 0, sonar: 0, hold: 0, paint: 'paint:harbor', trim: 'trim:white', sail: 'sail:canvas', flag: 'flag:pennant', figure: 'figure:none', owned: [] });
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
  bait: number; // lure tier (field name kept for save compatibility)
  reel: number;
  hook: number;
  /** Legacy (before dock tiles): bays beyond the first. Migrated into `dock` on load, then dropped. */
  docks?: number;
  dock: string[]; // wooden dock tiles; the first is the landing at the foot of the stairs
  stair: [number, number]; // platform tile the staircase down to the dock leaves from (it runs south)
  smoked: number; // coins-worth of cured fish waiting to be sold
  hat: boolean; // wearing a hat at all
  hatId: string; // which one
  hats: string[]; // owned (bought or unlocked)
  rodSkin: string; // the rod finish fitted (data/rodSkins.ts); looks only
  rodSkins: string[]; // finishes owned
  /** GRAM purchases already delivered into this save, by Tamamo payment id (see deliverGram). */
  gram: string[];
  /**
   * Items held through a Tamamogram NFT, by grant id ("nft:<address>"): which hats and rod finishes
   * that grant added, so they can be taken back when the wallet no longer holds the NFT.
   */
  gramNft: Record<string, { item: string; hats: string[]; rodSkins: string[]; decor?: string[] }>;
  /** Achievements earned (data/achievements.ts), in the order they were earned. */
  ach: string[];
  cooler: CatchEntry[];
  tiles: string[];
  structs: Structure[];
  boats: BoatState[];
  journal: Record<string, { n: number; best: number }>;
  harvests: Record<string, number>;
  /** Portions of fish food ground from crops (see FEED_SECONDS in content.ts). */
  food: number;
  /** Aquarium tanks by species id: seconds of feeding left (0 = hungry). */
  tanks: Record<string, number>;
  /** Tank decorations owned (data/decor.ts; the free defaults are not listed). */
  decor: string[];
  /** Each tank's decorations, by species id. */
  tankLook: Record<string, TankLook>;
  /**
   * Where the player put each thing in the Aquarium hall: [column, row] of its back-left floor cell.
   * Keyed by species id (a tank of its own), 's:' + shared tank id, or 'i:' + hall item uid.
   */
  tankPos: Record<string, [number, number]>;
  /** Shared tanks: id -> the species living together in it (two or more). */
  shared: Record<string, string[]>;
  /** Landmarks and items standing in the Aquarium hall (data/hallItems.ts). */
  hallItems: { uid: string; id: string }[];
  /** The open ocean: this save's island seed, islands charted, and beach spots already picked clean. */
  sea: SeaState;
  ship: ShipState;
  /** Island treasures waiting to be sold, and how many of each you have ever found. */
  finds: Record<string, number>;
  foundLog: Record<string, number>;
  player: { x: number; z: number };
  /** Who you are playing as: 'wanderer', or the id of a resident (data/residents.ts). */
  char?: string;
  seen: number;
  tips: number;
}

const newSea = (): SeaState => ({ seed: Math.floor(Math.random() * 1e9), charted: [], looted: {} });

const START_TILES: string[] = [];
for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) START_TILES.push(key(i, j));

export const defaultSave = (): SaveData => ({
  v: 2,
  coins: 25,
  earned: 0,
  mats: { wood: 6, fiber: 0, scrap: 0, rope: 2, metal: 0, pearl: 0, scale: 0 },
  water: 0,
  seeds: { radish: 3 },
  crops: {},
  rod: 1,
  bait: 1,
  reel: 1,
  hook: 1,
  dock: [key(...landingOf(...DEFAULT_STAIR))],
  stair: [...DEFAULT_STAIR],
  smoked: 0,
  hat: true,
  hatId: 'bamboo',
  hats: ['bamboo'],
  rodSkin: 'classic',
  rodSkins: ['classic'],
  gram: [],
  gramNft: {},
  ach: [],
  cooler: [],
  tiles: START_TILES,
  structs: [{ id: 'home', type: 'house', i: -1, j: -1, level: 1, rot: 0, pal: 0 }],
  boats: [],
  journal: {},
  harvests: {},
  food: 0,
  tanks: {},
  decor: [],
  tankLook: {},
  tankPos: {},
  shared: {},
  hallItems: [],
  sea: newSea(),
  ship: newShip(),
  finds: {},
  foundLog: {},
  player: { x: 1.2, z: 2.4 },
  seen: Date.now(),
  tips: 0,
});

export type Result = { ok: true; msg?: string; amount?: number } | { ok: false; msg: string };
const fail = (msg: string): Result => ({ ok: false, msg });
const OK: Result = { ok: true };

const OFFLINE_CAP_S = 8 * 3600;
/** Smelters, smokers and passive rent keep working while you are away, at half pace. Boats do not. */
const OFFLINE_RATE = 0.5;

let uid = 0;
const newId = () => Date.now().toString(36) + (uid++).toString(36);

export class Store {
  private listeners = new Set<() => void>();
  private tileSet: Set<string>;
  private dockSet: Set<string>;
  /** Side-effect notifications for the view (floating text etc.). */
  onEvent?: (e: StoreEvent) => void;
  /** Achievements just earned, in play (not the ones credited to an older save on load). */
  onAchieve?: (list: Achievement[]) => void;
  constructor(public data: SaveData) {
    // older saves predate crafting, reels, docks and the pearl economy: fill in new fields
    for (const m of MATS) data.mats[m] ??= 0;
    data.hook ??= 1;
    data.reel ??= 1;
    migrateDock(data);
    data.smoked ??= 0;
    data.hat ??= true;
    data.hatId ??= 'bamboo';
    data.hats ??= ['bamboo'];
    data.rodSkin ??= 'classic';
    data.rodSkins ??= ['classic'];
    data.gram ??= [];
    data.gramNft ??= {};
    data.sea ??= newSea();
    data.ship ??= newShip();
    for (const st of SHIP_STYLES) if (st.unlock?.some((id) => data.journal[id]) && !data.ship.owned.includes(st.id)) data.ship.owned.push(st.id);
    data.finds ??= {};
    data.foundLog ??= {};
    data.food ??= 0;
    data.decor ??= [];
    data.tankLook ??= {};
    data.tankPos ??= {};
    data.shared ??= {};
    data.hallItems ??= [];
    if (!data.tanks) {
      // saves from before aquarium care: every fish already caught moves in fed, so nobody's
      // aquarium luck drops the moment they update
      data.tanks = {};
      for (const id of Object.keys(data.journal)) data.tanks[id] = FEED_SECONDS;
    }
    for (const h of HATS) if (h.unlock?.some((id) => data.journal[id]) && !data.hats.includes(h.id)) data.hats.push(h.id);
    // saves from before achievements: credit what they already did, quietly (no toasts on load)
    data.ach ??= [];
    this.checkAchievements();
    this.tileSet = new Set(data.tiles);
    this.dockSet = new Set(data.dock);
  }

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit() {
    const earned = this.checkAchievements();
    if (earned.length) this.onAchieve?.(earned);
    for (const fn of this.listeners) fn();
  }

  // ---------- achievements ----------
  /** Award every achievement the save now qualifies for; returns the new ones. */
  checkAchievements(): Achievement[] {
    const have = new Set(this.data.ach);
    const earned = ACHIEVEMENTS.filter((a) => !have.has(a.id) && a.done(this.data));
    for (const a of earned) this.data.ach.push(a.id);
    return earned;
  }

  // ---------- derived stats ----------
  /** Total levels of a building type. Every stat built on this is capped, so stacking twelve
   *  markets can't inflate prices forever. */
  levels(type: StructType) {
    let n = 0;
    for (const s of this.data.structs) if (s.type === type) n += s.level;
    return n;
  }
  get rodTier() { return RODS[Math.min(this.data.rod, RODS.length) - 1]; }
  get reelTier() { return REELS[Math.min(this.data.reel, REELS.length) - 1]; }
  get lureTier() { return LURES[Math.min(this.data.bait, LURES.length) - 1]; }
  get hookTier() { return HOOKS[Math.min(this.data.hook, HOOKS.length) - 1]; }
  get coolerCap() { return Math.min(64, 12 + 3 * this.levels('house') + 2 * this.levels('aquarium')) + holdSlots(this.data.ship.hold); }
  get sellMult() { return (1 + Math.min(0.9, 0.06 * this.levels('market'))) * (1 + this.perk('sell')); }
  /** Garden beds pay off for the farm specifically. */
  get cropMult() { return this.sellMult * (1 + Math.min(0.6, 0.08 * this.levels('garden'))); }
  /** Id of the hat on the player's head, or null when bare-headed. */
  get hatWorn() { return this.data.hat ? this.data.hatId : null; }
  get discovered() { return SPECIES.filter((s) => this.data.journal[s.id]).length; }
  /** Only fed tanks count: a hungry aquarium brings no luck until it is looked after. */
  get aquariumLuck() { return Math.min(0.3 * this.levels('aquarium'), 0.06 * this.fedCount); }
  /** Species in the aquarium whose tank still has food in it. */
  get fedCount() { return SPECIES.filter((s) => this.data.journal[s.id] && (this.data.tanks[s.id] ?? 0) > 0).length; }
  /** Caught species whose tank is empty. */
  get hungry() { return SPECIES.filter((s) => this.data.journal[s.id] && (this.data.tanks[s.id] ?? 0) <= 0); }
  /** Caught species whose tank could take food now (empty or less than half full). */
  get wantsFood() { return SPECIES.filter((s) => this.data.journal[s.id] && (this.data.tanks[s.id] ?? 0) < FEED_SECONDS * FEED_TOPUP); }
  get luck() {
    return this.lureTier.luck + Math.min(4, 0.35 * this.levels('bait')) + this.aquariumLuck + dockLuck(this.extraDock);
  }
  /** How much likelier rare, epic and legendary fish are at a spot `off` metres from home (Coral Nursery). */
  nurseryRare(off: number, sea: boolean) {
    return sea || off > NURSERY_RANGE ? 0 : nurseryRare(this.levels('nursery'));
  }
  /** Metres the Coral Nursery shaves off every species' offshore gate near the base. */
  nurseryReach(off: number, sea: boolean) {
    return sea || off > NURSERY_RANGE ? 0 : nurseryReach(this.levels('nursery'));
  }
  /** Extra pull the Dragon Shrine gives mythic spawns, on top of normal luck. */
  get mythicLuck() { return 0.5 * this.levels('shrine') + this.perk('mythic'); }

  // ---------- residents ----------
  /** Everyone living on the base: the Wanderer, plus a resident for each kind of building you have. */
  get residents(): ResidentDef[] {
    return RESIDENTS.filter((r) => !r.building || this.has(r.building));
  }
  /** Who you are playing as (back to the Wanderer if their building is gone). */
  get active(): ResidentDef {
    const r = RESIDENT_BY_ID[this.data.char ?? 'wanderer'];
    return r && (!r.building || this.has(r.building)) ? r : WANDERER;
  }
  /** The active character's perk of this kind (0 when they don't have it). */
  perk(kind: PerkKind) {
    const p = this.active.perk;
    return p && p.kind === kind ? p.value : 0;
  }
  setChar(id: string): Result {
    const r = RESIDENT_BY_ID[id];
    if (!r || !this.residents.includes(r)) return fail('They don’t live here yet.');
    if (this.active === r) return fail(`You are already ${r.name}.`);
    this.data.char = id;
    this.emit();
    return { ok: true, msg: `Playing as ${r.name}` };
  }
  get hasShrine() { return this.has('shrine'); }
  get boatSlots() { return Math.min(MAX_BOATS, this.levels('boathouse')); }
  /** Boats bring back materials; towers, boathouses and a long dock make each trip richer. */
  get boatMult() {
    return 1 + Math.min(1.2, 0.12 * this.levels('lighthouse')) + 0.06 * this.levels('boathouse') + dockBoatBonus(this.extraDock);
  }
  /** Passive coins per second: house rent and smokehouse trade. Boats never earn coins. */
  get income() { return 0.3 * this.levels('house') + 0.4 * this.levels('smoke'); }
  get waterCap() { return 8 * this.levels('collector') + 2 * this.levels('garden'); }
  /** Seconds per unit of rain water collected, across all collectors. */
  get waterRate() { return this.levels('collector') * (1 / 30); }
  /** Units of material a boat of this level lands per trip. */
  boatRate(level: number) { return boatYield(level) * this.boatMult; }
  get coolerValue() { return this.data.cooler.reduce((s, c) => s + c[2], 0) * this.sellMult; }
  get smokedValue() { return this.data.smoked * this.sellMult; }
  /** Island treasures sell through the market like fish do. */
  get findValue() { return Object.entries(this.data.finds).reduce((s, [id, n]) => s + (FIND_BY_ID[id]?.value ?? 0) * n, 0) * this.sellMult; }
  /** Everything waiting in the Bag to be sold. */
  get pendingValue() { return this.coolerValue + this.cropValue + this.smokedValue + this.findValue; }
  /** Top speed of your ship, m/s. */
  get shipSpeed() { return shipSpeed(this.data.ship.hull, this.data.ship.engine); }
  get cropValue() { return Object.entries(this.data.crops).reduce((s, [id, n]) => s + CROP_BY_ID[id].price * n, 0) * this.cropMult; }
  get extraTiles() { return this.data.tiles.length - 9; }
  get nextTileCost(): Cost { return tileCost(this.extraTiles); }
  /** Dock tiles beyond the landing, which is free. */
  get extraDock() { return this.data.dock.length - 1; }
  get nextDockCost(): Cost { return dockTileCost(this.extraDock); }
  /** The stairs' top tile, the water they cross and the dock tile at their foot stay clear so the dock is always reachable. */
  isReserved(i: number, j: number) {
    const [si, sj] = this.data.stair, [li, lj] = landingOf(si, sj);
    return (i === si && j === sj) || (i === li && j === lj) || this.isStairCell(i, j);
  }
  private isStairCell(i: number, j: number) {
    return stairCells(...this.data.stair).some(([a, b]) => a === i && b === j);
  }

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
  private waterFrac = 0;
  private coinFrac = 0;
  tick(dt: number) {
    let changed = false;
    this.coinFrac += this.income * dt;
    if (this.coinFrac >= 1) {
      const whole = Math.floor(this.coinFrac);
      this.coinFrac -= whole;
      this.gain(whole);
      changed = true;
    }
    if (this.simulate(dt, 1)) changed = true;
    if (changed) this.emit();
  }

  /** Advances water, sprinklers, crops, smelters, smokers and boat trips. Shared by live play
   *  and offline catch-up; `rate` slows the production lines down while the player is away, and boats only sail while the game is open. */
  private simulate(dt: number, rate: number, boats = true) {
    let changed = false;
    const live = rate >= 1;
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
        s.smelt.t += dt * rate;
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
      if (s.cure) {
        s.cure.t += dt * rate * (1 + this.perk('cure'));
        if (s.cure.t >= smokeSeconds(s.level)) {
          const amount = Math.round(s.cure.value * smokeMult(s.level));
          this.data.smoked += amount;
          if (live) this.onEvent?.({ kind: 'smoked', id: s.id, text: `${s.cure.n} smoked` });
          s.cure = undefined;
          changed = true;
        }
      }
    }
    if (this.runHarvesters(live)) changed = true;
    if (this.runAquarium(dt * rate)) changed = true;
    if (boats && this.runBoats(dt * rate * (1 + this.perk('ship')), live)) changed = true;
    return changed;
  }

  /** Harvesters pick every ripe bed in reach and replant it from the seed bag when they can. */
  private runHarvesters(live: boolean) {
    let changed = false;
    for (const h of this.data.structs) {
      if (h.type !== 'harvester') continue;
      for (const b of this.data.structs) {
        if (b.type !== 'bed' || !b.crop || b.crop.growth < 1) continue;
        if (Math.max(Math.abs(b.i - h.i), Math.abs(b.j - h.j)) > h.level) continue;
        const c = this.pick(b);
        if (live) this.onEvent?.({ kind: 'harvested', id: b.id, text: `+1 ${CROP_BY_ID[c].name}` });
        if ((this.data.seeds[c] ?? 0) > 0) {
          this.data.seeds[c]--;
          b.crop = { id: c, growth: 0, wet: 0 };
        }
        changed = true;
      }
    }
    return changed;
  }

  /**
   * The tanks get hungry (only while there is an Aquarium to keep them in), and Fish Feeders grind
   * crops into food up to their reserve and top up any tank that wants it, smallest crops first.
   */
  private runAquarium(dt: number) {
    if (!this.has('aquarium')) return false;
    let changed = false;
    const t = this.data.tanks;
    for (const id of Object.keys(this.data.journal)) {
      const before = t[id] ?? 0;
      if (before <= 0) continue;
      t[id] = Math.max(0, before - dt);
      if (t[id] === 0) changed = true; // just went hungry
    }
    let reserve = 0;
    for (const f of this.data.structs) {
      if (f.type !== 'feeder') continue;
      reserve = Math.max(reserve, feederReserve(f.level));
      f.grind = (f.grind ?? 0) + dt;
      const every = feederSeconds(f.level);
      while (f.grind >= every) {
        f.grind -= every;
        if (this.data.food >= feederReserve(f.level)) continue;
        const crop = CROPS.find((c) => (this.data.crops[c.id] ?? 0) > 0);
        if (!crop) continue;
        this.data.crops[crop.id]--;
        if (!this.data.crops[crop.id]) delete this.data.crops[crop.id];
        this.data.food += foodOf(crop);
        changed = true;
      }
    }
    if (reserve > 0) for (const s of this.wantsFood) {
      if (this.data.food < 1) break;
      this.data.food--;
      t[s.id] = FEED_SECONDS;
      changed = true;
    }
    return changed;
  }

  /** Boat trips: every boat is away for a while, then lands a crate of salvage. */
  private runBoats(dt: number, live: boolean) {
    let changed = false;
    for (const b of this.data.boats) {
      const trip = boatTripSeconds(b.level);
      b.t = (b.t ?? 0) + dt;
      while (b.t >= trip) {
        b.t -= trip;
        const loot = this.rollBoatLoot(b.level);
        const parts: string[] = [];
        for (const m of MATS) if (loot[m]) {
          this.data.mats[m] += loot[m]!;
          parts.push(`+${loot[m]} ${m}`);
        }
        if (live && parts.length) this.onEvent?.({ kind: 'haul', id: b.id, text: parts.join(' ') });
        changed = true;
      }
    }
    return changed;
  }

  private rollBoatLoot(level: number): Partial<Record<Mat, number>> {
    const pool = boatLootPool(level);
    const total = pool.reduce((s, [, w]) => s + w, 0);
    const units = Math.max(1, Math.round(this.boatRate(level)));
    const out: Partial<Record<Mat, number>> = {};
    for (let n = 0; n < units; n++) {
      let r = Math.random() * total;
      for (const [mat, w] of pool) {
        if ((r -= w) <= 0) {
          out[mat] = (out[mat] ?? 0) + 1;
          break;
        }
      }
    }
    return out;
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

  /** Catch-up for time spent away: rent coins accrue and smelters/smokers ran, but boats stay in port. */
  applyOffline(now = Date.now()) {
    const secs = Math.min(OFFLINE_CAP_S, Math.max(0, (now - this.data.seen) / 1000));
    const before = { ...this.data.mats };
    const coins = Math.floor(secs * this.income * OFFLINE_RATE);
    if (coins > 0) this.gain(coins);
    const smokedBefore = this.data.smoked;
    // step in chunks so sprinklers can re-water crops and boats can run several trips
    for (let left = secs; left > 0; left -= 20) this.simulate(Math.min(20, left), OFFLINE_RATE, false);
    const loot: Partial<Record<Mat, number>> = {};
    for (const m of MATS) {
      const d = this.data.mats[m] - before[m];
      if (d > 0) loot[m] = d;
    }
    return { secs, loot, coins, smoked: this.data.smoked - smokedBefore };
  }

  // ---------- gathering ----------
  addLoot(debrisId: string): { text: string; seed?: string; pearl?: boolean } {
    const d = DEBRIS.find((x) => x.id === debrisId)!;
    const parts: string[] = [];
    const bonus = this.hookTier.bonus;
    for (const m of MATS) {
      const n = (d.loot[m] ?? 0) + (d.loot[m] ? bonus : 0);
      if (n) {
        this.data.mats[m] += n;
        parts.push(`+${n} ${m}`);
      }
    }
    let seed: string | undefined;
    if (d.seedChance && Math.random() < d.seedChance) {
      const pool = ['radish', 'radish', 'carrot', 'carrot', 'tomato', 'cabbage', 'eggplant', 'pumpkin'];
      seed = pool[Math.floor(Math.random() * pool.length)];
      this.data.seeds[seed] = (this.data.seeds[seed] ?? 0) + 1;
      parts.push(`+1 ${CROP_BY_ID[seed].name} seed`);
    }
    let pearl = false;
    if (d.pearlChance && Math.random() < d.pearlChance) {
      this.data.mats.pearl++;
      pearl = true;
      parts.push('+1 pearl');
    }
    this.emit();
    return { text: parts.join(' '), seed, pearl };
  }

  // ---------- fishing ----------
  addCatch(speciesId: string, size: number, value: number) {
    const def = SPECIES.find((s) => s.id === speciesId);
    const j = (this.data.journal[speciesId] ??= { n: 0, best: 0 });
    const firstTime = j.n === 0;
    // a new species moves into its aquarium tank already fed
    if (firstTime) this.data.tanks[speciesId] = FEED_SECONDS;
    const record = size > j.best;
    j.n++;
    j.best = Math.max(j.best, Math.round(size));
    const kept = this.data.cooler.length < this.coolerCap;
    if (kept) this.data.cooler.push([speciesId, Math.round(size), Math.round(value * 10) / 10]);
    // rare drops land even when the cooler is full — they never sat in the cooler anyway
    const pearls = def?.pearls ?? 0;
    const scales = def?.scales ?? 0;
    this.data.mats.pearl += pearls;
    this.data.mats.scale += scales;
    const unlocked = HATS.filter((h) => h.unlock?.includes(speciesId) && !this.data.hats.includes(h.id));
    for (const h of unlocked) this.data.hats.push(h.id);
    const styles = SHIP_STYLES.filter((st) => st.unlock?.includes(speciesId) && !this.data.ship.owned.includes(st.id));
    for (const st of styles) this.data.ship.owned.push(st.id);
    this.emit();
    return {
      kept, firstTime, record, pearls, scales,
      hatUnlocked: unlocked.map((h) => h.name).join(' & ') || undefined,
      shipUnlocked: styles.map((st) => `${st.name} ${st.slot === 'figure' ? 'figurehead' : st.slot}`).join(' & ') || undefined,
    };
  }
  sellAll(): Result {
    const amount = Math.round(this.pendingValue);
    if (amount <= 0) return fail('Nothing to sell yet.');
    this.data.cooler = [];
    this.data.crops = {};
    this.data.smoked = 0;
    this.data.finds = {};
    this.gain(amount);
    this.emit();
    return { ok: true, amount };
  }

  // ---------- crafting & gear ----------
  has(type: StructType) {
    return this.data.structs.some((s) => s.type === type);
  }
  /** Highest gear tier the player's Tackle Shop stocks (0 when they haven't built one). */
  get shopTier() {
    const l = this.levels('tackle');
    return l ? Math.min(l, STRUCTS.tackle.maxLevel) : 0;
  }
  craftRope(n: number): Result {
    if (!this.has('workbench')) return fail('Build a Workbench first.');
    const cost = scaleCost(ROPE_RECIPE, n);
    if (!this.pay(cost)) return fail(this.missing(cost));
    this.data.mats.rope += n;
    this.emit();
    return OK;
  }
  private gearLevel(kind: GearKind) {
    return kind === 'rod' ? this.data.rod : kind === 'reel' ? this.data.reel : kind === 'lure' ? this.data.bait : this.data.hook;
  }
  /** What it takes to reach the next tier of a ladder, or null when it is maxed. */
  nextGear(kind: GearKind) {
    const tier = GEAR[kind][this.gearLevel(kind)];
    return tier ? { tier, level: this.gearLevel(kind) + 1 } : null;
  }
  /** Why this tier isn't buyable yet, or '' when it is. */
  gearBlocked(kind: GearKind): string {
    const next = this.nextGear(kind);
    if (!next) return 'Maxed out.';
    const shop = next.tier.shop;
    if (shop === undefined) return this.has('workbench') ? '' : 'Craft this at a Workbench.';
    if (!this.shopTier) return 'Build a Tackle Shop (2×2) to stock this.';
    if (this.shopTier < shop) return `Tackle Shop Lv ${shop} stocks this.`;
    return '';
  }
  /** Buy or craft the next tier of rod / reel / lure / hook. */
  upgradeGear(kind: GearKind): Result {
    const next = this.nextGear(kind);
    if (!next) return fail('Already the best there is.');
    const why = this.gearBlocked(kind);
    if (why) return fail(why);
    const cost = next.tier.cost ?? {};
    if (!this.pay(cost)) return fail(this.missing(cost));
    if (kind === 'rod') this.data.rod++;
    else if (kind === 'reel') this.data.reel++;
    else if (kind === 'lure') this.data.bait++;
    else this.data.hook++;
    this.emit();
    return { ok: true, msg: next.tier.name };
  }
  /** Queue `n` metal ingots in a smelter (pays scrap + fuel up front). */
  smelt(id: string, n: number): Result {
    const s = this.structById(id);
    if (!s || s.type !== 'smelter') return fail('Not a smelter.');
    const queued = s.smelt?.q ?? 0;
    const cap = 10 + 5 * (s.level - 1);
    if (queued + n > cap) return fail(`This smelter holds up to ${cap} at a time.`);
    const cost = scaleCost(SMELT_COST, n);
    if (!this.pay(cost)) return fail(this.missing(cost));
    s.smelt = { q: queued + n, t: s.smelt?.t ?? 0 };
    this.emit();
    return OK;
  }
  /** Load the smokehouse with the most valuable fish in the cooler. */
  cure(id: string): Result {
    const s = this.structById(id);
    if (!s || s.type !== 'smoke') return fail('Not a smokehouse.');
    if (s.cure) return fail('Still curing this batch.');
    if (!this.data.cooler.length) return fail('Catch some fish first.');
    const n = Math.min(smokeBatch(s.level), this.data.cooler.length);
    const sorted = [...this.data.cooler].sort((a, b) => b[2] - a[2]);
    const take = sorted.slice(0, n);
    const value = take.reduce((acc, c) => acc + c[2], 0);
    for (const c of take) this.data.cooler.splice(this.data.cooler.indexOf(c), 1);
    s.cure = { n, value, t: 0 };
    this.emit();
    return { ok: true, msg: `Curing ${n} fish`, amount: n };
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
  hasDock(i: number, j: number) {
    return this.dockSet.has(key(i, j));
  }
  /** Which surface a cell is: a concrete platform tile, a wooden dock tile, or open water. */
  layerAt(i: number, j: number): 'deck' | 'dock' | null {
    return this.hasTile(i, j) ? 'deck' : this.hasDock(i, j) ? 'dock' : null;
  }
  private touches(i: number, j: number, has: (i: number, j: number) => boolean) {
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => has(i + a, j + b));
  }
  /** Open water next to the platform where a new tile could go (never under the stairs). */
  canExpand(i: number, j: number) {
    return inBounds(i, j) && !this.layerAt(i, j) && !this.isStairCell(i, j) && this.touches(i, j, (a, b) => this.hasTile(a, b));
  }
  /** Open water next to the dock where a new dock tile could go. */
  canExpandDock(i: number, j: number) {
    return inDockBounds(i, j) && this.data.dock.length < MAX_DOCK_TILES && !this.layerAt(i, j) && !this.isStairCell(i, j) && this.touches(i, j, (a, b) => this.hasDock(a, b));
  }
  expansionSpots(): [number, number][] {
    const out: [number, number][] = [];
    for (let i = -BOUND; i <= BOUND; i++) for (let j = -BOUND; j <= BOUND; j++) if (this.canExpand(i, j)) out.push([i, j]);
    return out;
  }
  dockSpots(): [number, number][] {
    const seen = new Set<string>();
    const out: [number, number][] = [];
    for (const k of this.data.dock) {
      const [i, j] = parseKey(k);
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const spot = key(i + a, j + b);
        if (seen.has(spot) || !this.canExpandDock(i + a, j + b)) continue;
        seen.add(spot);
        out.push([i + a, j + b]);
      }
    }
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
    if (i === this.data.stair[0] && j === this.data.stair[1]) return fail('The stairs down to the dock start here.');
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

  // ---------- the wooden dock ----------
  addDockTile(i: number, j: number): Result {
    if (this.data.dock.length >= MAX_DOCK_TILES) return fail('The dock is as big as the moorings allow.');
    if (!this.canExpandDock(i, j)) return fail('Dock tiles must connect to your dock.');
    const cost = this.nextDockCost;
    if (!this.pay(cost)) return fail(this.missing(cost));
    this.data.dock.push(key(i, j));
    this.dockSet.add(key(i, j));
    this.emit();
    return { ok: true, msg: `Dock grown to ${this.data.dock.length} tiles` };
  }
  removeDockTile(i: number, j: number): Result {
    if (!this.hasDock(i, j)) return fail('No dock here.');
    const [li, lj] = landingOf(...this.data.stair);
    if (i === li && j === lj) return fail('The stairs land here.');
    if (this.structAt(i, j)) return fail('Clear this tile first.');
    const rest = this.data.dock.filter((k) => k !== key(i, j));
    if (!connectedTo(rest, key(li, lj))) return fail('That would cut part of the dock adrift.');
    this.data.dock = rest;
    this.dockSet.delete(key(i, j));
    this.data.mats.wood += Math.floor((dockTileCost(this.extraDock).wood ?? 0) / 2);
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
  /** Can a structure of `type` be anchored with its min corner at (i, j)? The whole footprint has
   *  to sit on one surface (all platform or all dock), clear of other buildings and the stairs. */
  fits(type: StructType, i: number, j: number) {
    const n = STRUCTS[type].size;
    const layer = this.layerAt(i, j);
    if (!layer || (layer === 'dock' && STRUCTS[type].deckOnly)) return false;
    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) if (this.layerAt(i + a, j + b) !== layer || this.structAt(i + a, j + b) || this.isReserved(i + a, j + b)) return false;
    }
    return true;
  }
  /** Free dock tiles you can walk to from the stairs' landing, optionally with a footprint built over. */
  private reachableDock(blocked?: (i: number, j: number) => boolean) {
    const [li, lj] = landingOf(...this.data.stair);
    const seen = new Set([key(li, lj)]);
    const stack: [number, number][] = [[li, lj]];
    while (stack.length) {
      const [i, j] = stack.pop()!;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const k = key(i + a, j + b);
        if (seen.has(k) || !this.hasDock(i + a, j + b) || this.structAt(i + a, j + b) || blocked?.(i + a, j + b)) continue;
        seen.add(k);
        stack.push([i + a, j + b]);
      }
    }
    return seen;
  }
  /** Would a structure over this footprint cut part of the dock off from the stairs? The dock has
   *  one way in, so a building must never wall in the landing or a stretch of planking. */
  wouldBlockDock(type: StructType, at: [number, number]) {
    const n = STRUCTS[type].size;
    const covers = (i: number, j: number) => i >= at[0] && i < at[0] + n && j >= at[1] && j < at[1] + n;
    const after = this.reachableDock(covers);
    for (const k of this.reachableDock()) {
      const [i, j] = parseKey(k);
      if (!covers(i, j) && !after.has(k)) return true;
    }
    return false;
  }
  /** True when the structure stands on a wooden dock rather than a concrete platform. */
  onDock(s: Structure) {
    return this.hasDock(s.i, s.j);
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
    if (STRUCTS[type].deckOnly && this.hasDock(i, j)) return fail(`A ${STRUCTS[type].name} is too heavy for a dock. Build it on a platform.`);
    const at = this.anchorFor(type, i, j);
    if (!at) return fail(this.isReserved(i, j) ? 'Keep the stairs clear.' : STRUCTS[type].size > 1 ? 'Needs a free 2×2 area of platform or dock.' : 'This tile is taken.');
    if (this.hasDock(at[0], at[1]) && this.wouldBlockDock(type, at)) return fail('That would block the way along your dock.');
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
    if (s.cure) return fail('Wait for the smokehouse to finish.');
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
    let more = 0;
    const reach = this.perk('water');
    if (reach) for (const b of this.data.structs) {
      if (b === s || b.type !== 'bed' || !b.crop || b.crop.growth >= 1 || b.crop.wet > 5) continue;
      if (Math.max(Math.abs(b.i - s.i), Math.abs(b.j - s.j)) > reach) continue;
      b.crop.wet = wetSeconds(CROP_BY_ID[b.crop.id]);
      more++;
    }
    this.emit();
    return more ? { ok: true, msg: `${more + 1} beds watered` } : OK;
  }
  harvest(id: string): Result {
    const s = this.structById(id);
    if (!s?.crop || s.crop.growth < 1) return fail('Not ready yet.');
    const c = this.pick(s);
    this.emit();
    return { ok: true, msg: CROP_BY_ID[c].name };
  }
  /** Take a ripe crop off its bed into the produce bag (a seed sometimes falls out too). */
  private pick(s: Structure) {
    const c = s.crop!.id;
    this.data.crops[c] = (this.data.crops[c] ?? 0) + 1;
    this.data.harvests[c] = (this.data.harvests[c] ?? 0) + 1;
    if (Math.random() < 0.35) this.data.seeds[c] = (this.data.seeds[c] ?? 0) + 1;
    s.crop = undefined;
    return c;
  }

  // ---------- aquarium care ----------
  /** Grind `n` of a crop (or all of it) into fish food. */
  makeFood(cropId: string, n: number | 'all'): Result {
    const c = CROP_BY_ID[cropId];
    const have = this.data.crops[cropId] ?? 0;
    if (!c || have <= 0) return fail('None of that crop to grind.');
    const k = n === 'all' ? have : Math.min(n, have);
    this.data.crops[cropId] = have - k;
    if (!this.data.crops[cropId]) delete this.data.crops[cropId];
    this.data.food += k * foodOf(c);
    this.emit();
    return { ok: true, msg: `+${k * foodOf(c)} fish food`, amount: k * foodOf(c) };
  }
  /** Feed one tank. */
  feed(speciesId: string): Result {
    if (!this.has('aquarium')) return fail('Build an Aquarium first.');
    if (!this.data.journal[speciesId]) return fail('That tank is still empty.');
    if ((this.data.tanks[speciesId] ?? 0) >= FEED_SECONDS * FEED_TOPUP) return fail('Not hungry yet.');
    if (this.data.food < 1) return fail('No fish food. Grind some crops first.');
    this.data.food--;
    this.data.tanks[speciesId] = FEED_SECONDS;
    this.emit();
    return { ok: true, msg: 'Fed!' };
  }
  /** Feed every tank that wants it, as far as the food goes. */
  feedAll(): Result {
    if (!this.has('aquarium')) return fail('Build an Aquarium first.');
    const want = this.wantsFood;
    if (!want.length) return fail('Every tank is well fed.');
    if (this.data.food < 1) return fail('No fish food. Grind some crops first.');
    let n = 0;
    for (const s of want) {
      if (this.data.food < 1) break;
      this.data.food--;
      this.data.tanks[s.id] = FEED_SECONDS;
      n++;
    }
    this.emit();
    return { ok: true, msg: n < want.length ? `Fed ${n} tanks · out of food for ${want.length - n} more` : `Fed ${n} tank${n > 1 ? 's' : ''}`, amount: n };
  }

  // ---------- boats ----------
  buyBoat(): Result {
    if (this.data.boats.length >= this.boatSlots) return fail(this.boatSlots ? 'Upgrade a Boathouse for another berth.' : 'Build a Boathouse first.');
    const cost = boatCost(this.data.boats.length);
    if (!this.pay(cost)) return fail(this.missing(cost));
    this.data.boats.push({ id: newId(), level: 1, pal: this.data.boats.length % 6, t: 0 });
    this.emit();
    return OK;
  }
  upgradeBoat(id: string): Result {
    const b = this.data.boats.find((x) => x.id === id);
    if (!b) return fail('No such boat.');
    if (b.level >= 8) return fail('Boat is maxed out.');
    const cost = boatUpgradeCost(b.level);
    if (!this.pay(cost)) return fail(this.missing(cost));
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

  // ---------- your ship ----------
  /** The next step up for a hull or module, or null when it is maxed. */
  shipNext(part: ShipPart) {
    const sh = this.data.ship;
    if (part === 'hull') {
      const def = HULLS[sh.hull];
      return def ? { name: def.name, info: def.info, cost: def.cost ?? {}, level: sh.hull + 1 } : null;
    }
    const def = MODULES[part][sh[part] + 1];
    return def ? { name: def.name, info: def.info, cost: def.cost ?? {}, level: sh[part] + 1 } : null;
  }
  /** Why the next step can't be bought yet, or ''. */
  shipBlocked(part: ShipPart): string {
    const next = this.shipNext(part);
    if (!next) return 'Maxed out.';
    if (!this.has('boathouse')) return 'Build a Boathouse first.';
    if (part === 'hull') {
      const need = HULLS[next.level - 1].boathouse;
      return this.levels('boathouse') >= need ? '' : `Needs Boathouse levels totalling ${need} (a bigger slipway).`;
    }
    // a small hull only has room for small machinery
    return next.level > this.data.ship.hull ? `Needs a bigger hull (${HULLS[next.level - 1]?.name ?? 'the next one'}).` : '';
  }
  upgradeShip(part: ShipPart): Result {
    const next = this.shipNext(part);
    if (!next) return fail('Already the best there is.');
    const why = this.shipBlocked(part);
    if (why) return fail(why);
    if (!this.pay(next.cost)) return fail(this.missing(next.cost));
    this.data.ship[part]++;
    this.emit();
    return { ok: true, msg: next.name };
  }
  ownsStyle(id: string) {
    const st = STYLE_BY_ID[id];
    return !!st && (isFreeStyle(st) || this.data.ship.owned.includes(id));
  }
  /** Put a look on the ship, buying it first if it is for sale. */
  setStyle(id: string): Result {
    const st = STYLE_BY_ID[id];
    if (!st) return fail('Unknown style.');
    if (!this.ownsStyle(id)) {
      if (!st.cost) return fail(st.hint ? `${st.hint} to unlock this.` : 'Locked.');
      if (!this.pay(st.cost)) return fail(this.missing(st.cost));
      this.data.ship.owned.push(id);
    }
    this.data.ship[st.slot as StyleSlot] = id;
    this.emit();
    return { ok: true, msg: st.name };
  }

  // ---------- the open ocean ----------
  /** Mark an island as charted; true the first time. */
  chart(key: string) {
    if (this.data.sea.charted.includes(key)) return false;
    this.data.sea.charted.push(key);
    this.emit();
    return true;
  }
  /** Has this beach spot been picked clean (and not yet washed up again)? */
  isLooted(island: string, idx: number, now = Date.now()) {
    const e = this.data.sea.looted[island];
    if (!e) return false;
    if (now - e[1] > FIND_RESPAWN_MS) {
      delete this.data.sea.looted[island];
      return false;
    }
    return (e[0] & (1 << idx)) !== 0;
  }
  /** Pick up a find from an island beach. Materials land at once; treasures wait in the Bag. */
  collectFind(island: string, idx: number, findId: string): { text: string; pearl: boolean; treasure: boolean } | null {
    const f = FIND_BY_ID[findId];
    if (!f || this.isLooted(island, idx)) return null;
    const e = (this.data.sea.looted[island] ??= [0, Date.now()]);
    e[0] |= 1 << idx;
    const parts: string[] = [];
    for (const m of MATS) {
      const n = f.loot?.[m] ?? 0;
      if (n) {
        this.data.mats[m] += n;
        parts.push(`+${n} ${m}`);
      }
    }
    let pearl = false;
    if (f.pearlChance && Math.random() < f.pearlChance) {
      this.data.mats.pearl++;
      pearl = true;
      parts.push('+1 pearl');
    }
    if (f.value) {
      this.data.finds[f.id] = (this.data.finds[f.id] ?? 0) + 1;
      parts.unshift(`+1 ${f.name}`);
    }
    this.data.foundLog[f.id] = (this.data.foundLog[f.id] ?? 0) + 1;
    this.emit();
    return { text: parts.join(' '), pearl, treasure: !!f.value };
  }

  /** Has this island tree been felled (and not yet grown back)? */
  isChopped(island: string, idx: number, now = Date.now()) {
    const e = this.data.sea.chopped?.[island];
    if (!e) return false;
    if (now - e[1] > TREE_REGROW_MS) {
      delete this.data.sea.chopped![island];
      return false;
    }
    return e[0].includes(idx);
  }
  /** Fell an island tree for its wood. */
  chopTree(island: string, idx: number, kind: TreeKind): { text: string } | null {
    if (this.isChopped(island, idx)) return null;
    const chopped = (this.data.sea.chopped ??= {});
    const e = (chopped[island] ??= [[], Date.now()]);
    e[0].push(idx);
    const parts: string[] = [];
    for (const m of MATS) {
      const n = TREE_LOOT[kind].loot[m] ?? 0;
      if (n) {
        this.data.mats[m] += n;
        parts.push(`+${n} ${m}`);
      }
    }
    this.emit();
    return { text: parts.join(' ') };
  }

  /** Put on an owned hat, or take it off with null. */
  wearHat(id: string | null): Result {
    if (id !== null) {
      if (!this.data.hats.includes(id)) return fail('You do not own that hat.');
      this.data.hatId = id;
    }
    this.data.hat = id !== null;
    this.emit();
    return OK;
  }

  // ---------- aquarium tank decorations ----------
  /** Free defaults and everything bought (for coins or in the GRAM shop). */
  ownsDecor(id: string) {
    return Object.values(DECOR_DEFAULT).includes(id) || this.data.decor.includes(id);
  }
  /** The decoration a tank shows in a slot (null: no centrepiece). */
  decorOf(tank: string, slot: DecorSlot): string | null {
    const id = this.data.tankLook[tank]?.[slot];
    return id && this.ownsDecor(id) ? id : DECOR_DEFAULT[slot];
  }
  /** Buy a decoration with coins: it can then go in any tank. */
  buyDecor(id: string): Result {
    const d = DECOR_BY_ID[id];
    if (!d?.cost) return fail(d?.gram ? 'Sold in the GRAM shop.' : 'That is not for sale.');
    if (this.ownsDecor(id)) return fail('You already own it.');
    if (!this.pay(d.cost)) return fail(this.missing(d.cost));
    this.data.decor.push(id);
    this.emit();
    return { ok: true, msg: `${d.name} bought` };
  }
  /** Put a decoration you own in a tank (id null: take the centrepiece out). */
  setDecor(speciesId: string, slot: DecorSlot, id: string | null): Result {
    if (!this.isTank(speciesId)) return fail('That tank is still empty.');
    if (id !== null && (DECOR_BY_ID[id]?.slot !== slot || !this.ownsDecor(id))) return fail('You don’t own that yet.');
    if (id === null && slot !== 'prop') return fail('Pick one.');
    const look = (this.data.tankLook[speciesId] ??= {});
    if (id === null || id === DECOR_DEFAULT[slot]) delete look[slot];
    else look[slot] = id;
    if (!Object.keys(look).length) delete this.data.tankLook[speciesId];
    this.emit();
    return OK;
  }

  // ---------- the Aquarium hall: shared tanks and landmarks ----------
  /** The shared tank a species lives in, if any. */
  sharedOf(speciesId: string): string | null {
    for (const [sid, m] of Object.entries(this.data.shared)) if (m.includes(speciesId)) return sid;
    return null;
  }
  /** A tank in the hall: a caught species in a tank of its own, or a shared tank ('s:' + id). */
  isTank(key: string) {
    if (key.startsWith('s:')) return !!this.data.shared[key.slice(2)];
    return !!this.data.journal[key] && !this.sharedOf(key);
  }
  /** The species living in a tank. */
  membersOf(key: string): string[] {
    if (key.startsWith('s:')) return this.data.shared[key.slice(2)] ?? [];
    return this.data.journal[key] ? [key] : [];
  }
  /** Room the creatures in a tank take (data/decor.ts SPACE). */
  spaceOf(ids: string[]) {
    return ids.reduce((n, id) => n + (SPECIES_BY_ID[id] ? SPACE[SPECIES_BY_ID[id].rarity] : 0), 0);
  }
  /** Could this creature move into that tank? (A shared tank grows up to a grand tank.) */
  canJoin(key: string, speciesId: string) {
    if (!this.isTank(key) || !this.isTank(speciesId) || key === speciesId) return false;
    return !!sharedSize(this.spaceOf([...this.membersOf(key), speciesId]));
  }
  /** Move a creature with a tank of its own in with another tank's: two single tanks become a shared one. */
  joinTank(key: string, speciesId: string): Result & { key?: string } {
    if (!this.canJoin(key, speciesId)) return fail('There isn’t room for it in that tank.');
    const d = this.data;
    let sid = key.startsWith('s:') ? key.slice(2) : '';
    if (!sid) {
      for (let n = 1; !sid; n++) if (!d.shared[`t${n}`]) sid = `t${n}`;
      d.shared[sid] = [key];
      // the shared tank takes the first tank's spot and look
      if (d.tankPos[key]) d.tankPos[`s:${sid}`] = d.tankPos[key];
      if (d.tankLook[key]) d.tankLook[`s:${sid}`] = d.tankLook[key];
      delete d.tankPos[key];
    }
    d.shared[sid].push(speciesId);
    delete d.tankPos[speciesId];
    this.emit();
    return { ok: true, msg: `${SPECIES_BY_ID[speciesId].name} moved in`, key: `s:${sid}` };
  }
  /** Give a creature in a shared tank its own tank again (a tank left with one creature stops being shared). */
  leaveTank(speciesId: string): Result & { key?: string } {
    const sid = this.sharedOf(speciesId);
    if (!sid) return fail('It already has a tank of its own.');
    const d = this.data;
    const rest = d.shared[sid].filter((x) => x !== speciesId);
    let left = `s:${sid}`;
    if (rest.length > 1) d.shared[sid] = rest;
    else {
      left = rest[0];
      // one left: it keeps the tank, its spot and its look
      const last = rest[0];
      delete d.shared[sid];
      if (d.tankPos[`s:${sid}`]) d.tankPos[last] = d.tankPos[`s:${sid}`];
      if (d.tankLook[`s:${sid}`]) d.tankLook[last] = d.tankLook[`s:${sid}`];
      delete d.tankPos[`s:${sid}`];
      delete d.tankLook[`s:${sid}`];
    }
    this.emit();
    return { ok: true, msg: `${SPECIES_BY_ID[speciesId].name} has its own tank again`, key: left };
  }
  /** How many of a hall item stand in the hall. */
  hallItemCount(id: string) {
    return this.data.hallItems.filter((x) => x.id === id).length;
  }
  /** Put an unlocked landmark or item in the hall (it takes the first free spot until moved). */
  addHallItem(id: string): Result & { uid?: string } {
    const def = HALL_ITEM_BY_ID[id];
    if (!def) return fail('Unknown item.');
    if (!def.unlocked(this.data)) return fail(`Locked: ${def.how ?? ''}`);
    if (this.hallItemCount(id) >= def.max) return fail(def.max > 1 ? `The hall has room for ${def.max} of these.` : 'It’s already in the hall.');
    let uid = '';
    for (let n = 1; !uid; n++) if (!this.data.hallItems.some((x) => x.uid === `${id}${n}`)) uid = `${id}${n}`;
    this.data.hallItems.push({ uid, id });
    this.emit();
    return { ok: true, msg: `${def.name} added`, uid };
  }
  /** Take an item back out of the hall (it can be put back any time). */
  removeHallItem(uid: string): Result {
    const n = this.data.hallItems.findIndex((x) => x.uid === uid);
    if (n < 0) return fail('That isn’t in the hall.');
    const def = HALL_ITEM_BY_ID[this.data.hallItems[n].id];
    this.data.hallItems.splice(n, 1);
    delete this.data.tankPos[`i:${uid}`];
    this.emit();
    return { ok: true, msg: `${def?.name ?? 'Item'} put away` };
  }

  /** Save where everything in the hall stands (after the player moves something). */
  setTankPositions(pos: Record<string, [number, number]>): Result {
    const next: Record<string, [number, number]> = {};
    for (const [id, p] of Object.entries(pos)) {
      const known = id.startsWith('i:') ? this.data.hallItems.some((x) => `i:${x.uid}` === id) : this.isTank(id);
      if (!known || !Array.isArray(p) || p.length !== 2) continue;
      const [c, r] = p;
      if (!Number.isInteger(c) || !Number.isInteger(r) || c < 0 || r < 0) continue;
      next[id] = [c, r];
    }
    this.data.tankPos = next;
    this.emit();
    return OK;
  }

  buyHat(id: string): Result {
    const h = HAT_BY_ID[id];
    if (!h?.cost) return fail('That hat is not for sale.');
    if (this.data.hats.includes(id)) return fail('You already own it.');
    if (!this.pay(h.cost)) return fail(this.missing(h.cost));
    this.data.hats.push(id);
    this.data.hatId = id;
    this.data.hat = true;
    this.emit();
    return { ok: true, msg: `${h.name} bought — wearing it!` };
  }

  /** Fit an owned rod finish. */
  setRodSkin(id: string): Result {
    if (!this.data.rodSkins.includes(id)) return fail('You do not own that finish.');
    this.data.rodSkin = id;
    this.emit();
    return { ok: true, msg: `${ROD_SKIN_BY_ID[id]?.name ?? 'Rod'} fitted` };
  }

  /**
   * Hand out GRAM purchases the shop server has confirmed (it only lists a purchase after Tamamo's
   * signed webhook, or Tamamo's own entitlement record, says it was paid). Each payment is
   * delivered into a save exactly once, so syncing again — or on every launch — never doubles a
   * crate. A brand-new save gets everything it paid for back, which is the point.
   * Returns the names of what arrived, for the toast.
   */
  deliverGram(grants: GramGrant[]): string[] {
    const got: string[] = [];
    const changed = this.releaseGramNfts(grants);
    for (const g of grants) {
      const item = GRAM_ITEMS[g.item];
      // an id this client does not know yet (an older build): leave it undelivered for a newer one
      if (!item || this.data.gram.includes(g.paymentId)) continue;
      const hatsBefore = new Set(this.data.hats);
      const skinsBefore = new Set(this.data.rodSkins);
      const decorBefore = new Set(this.data.decor);
      for (const [m, n] of Object.entries(item.mats ?? {})) this.data.mats[m as Mat] += n ?? 0;
      for (const [c, n] of Object.entries(item.seeds ?? {})) this.data.seeds[c] = (this.data.seeds[c] ?? 0) + n;
      if (item.hat && HAT_BY_ID[item.hat]) {
        if (!this.data.hats.includes(item.hat)) this.data.hats.push(item.hat);
        this.data.hatId = item.hat;
        this.data.hat = true;
      }
      for (const h of item.hats ?? []) if (HAT_BY_ID[h] && !this.data.hats.includes(h)) this.data.hats.push(h);
      if (item.rodSkin && ROD_SKIN_BY_ID[item.rodSkin]) {
        if (!this.data.rodSkins.includes(item.rodSkin)) this.data.rodSkins.push(item.rodSkin);
        this.data.rodSkin = item.rodSkin;
      }
      for (const d of item.decor ?? []) if (DECOR_BY_ID[d] && !this.data.decor.includes(d)) this.data.decor.push(d);
      this.data.gram.push(g.paymentId);
      if (g.heldAsNft) {
        this.data.gramNft[g.paymentId] = {
          item: g.item,
          hats: this.data.hats.filter((h) => !hatsBefore.has(h)),
          rodSkins: this.data.rodSkins.filter((s) => !skinsBefore.has(s)),
          decor: this.data.decor.filter((d) => !decorBefore.has(d)),
        };
      }
      got.push(item.label);
    }
    if (got.length || changed) this.emit();
    return got;
  }

  /**
   * Takes back what an NFT-held grant added (hats, rod finishes) once the server no longer lists it:
   * the NFT was sold or moved out of the wallet. Only what that grant itself added goes, and nothing
   * while another grant in the list is the same item (it was also bought outright). Its payment id is
   * forgotten, so holding the NFT again delivers it again. `grants` is the whole inventory.
   */
  private releaseGramNfts(grants: GramGrant[]): boolean {
    const listed = new Set(grants.map((g) => g.paymentId));
    const items = new Set(grants.map((g) => g.item));
    let changed = false;
    for (const [paymentId, held] of Object.entries(this.data.gramNft)) {
      if (listed.has(paymentId)) continue;
      delete this.data.gramNft[paymentId];
      this.data.gram = this.data.gram.filter((p) => p !== paymentId);
      changed = true;
      if (items.has(held.item)) continue;
      this.data.hats = this.data.hats.filter((h) => !held.hats.includes(h));
      this.data.rodSkins = this.data.rodSkins.filter((s) => !held.rodSkins.includes(s));
      // tanks still dressed in a released decoration fall back to the default (decorOf checks ownership)
      this.data.decor = this.data.decor.filter((d) => !(held.decor ?? []).includes(d));
      if (!this.data.hats.includes(this.data.hatId)) this.data.hatId = this.data.hats[0] ?? 'bamboo';
      if (!this.data.rodSkins.includes(this.data.rodSkin)) this.data.rodSkin = this.data.rodSkins[0] ?? 'classic';
    }
    return changed;
  }

  /** Does this save hold a GRAM item for good (a hat or rod finish)? Crates are never "owned". */
  ownsGram(itemId: string) {
    const item = GRAM_ITEMS[itemId];
    if (!item) return false;
    if (item.hat) return this.data.hats.includes(item.hat);
    if (item.hats) return item.hats.every((h) => this.data.hats.includes(h));
    if (item.rodSkin) return this.data.rodSkins.includes(item.rodSkin);
    if (item.decor) return item.decor.every((d) => this.data.decor.includes(d));
    return false;
  }

  setTip(bit: number) { this.data.tips |= bit; }
  hasTip(bit: number) { return (this.data.tips & bit) !== 0; }
}

/** Fills in the dock tile grid for saves from before docks were tiles. The old bays marched south
 *  from the stairs, which sat on the south-east-most open edge of the platform. */
function migrateDock(data: SaveData) {
  if (!data.stair) {
    const tiles = new Set(data.tiles);
    const covered = (i: number, j: number) => data.structs.some((s) => i >= s.i && i < s.i + STRUCTS[s.type].size && j >= s.j && j < s.j + STRUCTS[s.type].size);
    // the stairs need open water for their run plus the landing: three free cells to the south
    const clear = (i: number, j: number) => [1, 2, 3].every((n) => !tiles.has(key(i, j + n)));
    let best: [number, number] | null = null;
    for (const pass of [true, false]) {
      for (const k of data.tiles) {
        const [i, j] = parseKey(k);
        if (!clear(i, j) || (pass && covered(i, j))) continue;
        if (!best || j * 10 + i > best[1] * 10 + best[0]) best = [i, j];
      }
      if (best) break;
    }
    data.stair = best ?? [...DEFAULT_STAIR];
  }
  if (!data.dock) {
    const [li, lj] = landingOf(...data.stair);
    const bays = Math.min(MAX_DOCK_TILES, (data.docks ?? 0) + 1);
    data.dock = [];
    for (let n = 0; n < bays && !data.tiles.includes(key(li, lj + n)); n++) data.dock.push(key(li, lj + n));
    // A bay used to be worth 0.12 luck; a tile is worth 0.06, so old docks get a second lane
    // alongside to keep the same bonuses (and room to build).
    const lane = data.dock.length;
    for (let n = 1; n < lane && data.dock.length < MAX_DOCK_TILES; n++) {
      if (!data.tiles.includes(key(li + 1, lj + n))) data.dock.push(key(li + 1, lj + n));
    }
  }
  delete data.docks;
}

function connected(tiles: string[]) {
  return connectedTo(tiles, tiles[0]);
}

/** Is every tile reachable from `start` through orthogonal neighbours? */
function connectedTo(tiles: string[], start: string) {
  if (!tiles.length) return true;
  const set = new Set(tiles);
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length) {
    const [i, j] = parseKey(stack.pop()!);
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = key(i + a, j + b);
      if (set.has(k) && !seen.has(k)) (seen.add(k), stack.push(k));
    }
  }
  return seen.size === set.size;
}
