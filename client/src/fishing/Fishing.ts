// Fishing loop: cast -> a shadow comes for the bait -> nibbles -> bite (strike window) -> tension
// fight -> catch. What you catch is what you saw coming: every shadow in the school is a resident
// with a species and size (see resident(), the school's picker), and the nearest one within reach of
// the lure swims over. Too much fish for your gear and it looks, then leaves. When nothing is close
// (or now and then anyway, and often by a sighting) something unseen rises from the deep instead,
// rolled from the full table: that's how legends and dragons arrive. In Phase 2 the server rolls
// both (seeded per cast) to stop cheating.

import * as THREE from 'three';
import { RARITY_LUCK, SPECIES, Species } from '../data/content';
import { DRAGON_LOOKS } from '../data/dragons';
import { Store } from '../state/Store';
import { haptic } from '../telegram';
import { clamp, damp, lerp } from '../util/math';
import { Particles, Ripples } from '../world/Effects';
import { REEFS, waterDepth } from '../world/Terrain';
import type { Player } from '../player/Player';
import { FishSchool, Resident, fishGeometry } from './FishSchool';
import { creatureMotion, preloadCreatures } from './Creatures';
import { catchScale, gaitOf, isCreatureLook, lookGeometry, lookKey } from './Looks';
import { SIGHTING_IDS } from '../world/SeaLife';
import { glowAt, isNight } from '../world/Glow';
import type { DragonSea } from './Serpent';

type Phase = 'idle' | 'windup' | 'casting' | 'waiting' | 'nibble' | 'bite' | 'fight' | 'landing' | 'reelback' | 'haul';

export interface CatchInfo { species: Species; size: number; value: number }

const catchOf = (species: Species, size: number): CatchInfo => {
  const k = (size - species.size[0]) / Math.max(1e-6, species.size[1] - species.size[0]);
  return { species, size, value: species.price * (0.7 + 0.8 * k) };
};
/** Rarer kinds show up as shadows far less often than the everyday fish (on top of their weight). */
const SEEN: Record<Species['rarity'], number> = { common: 1, uncommon: 0.7, rare: 0.4, epic: 0.25, legendary: 0.15, mythic: 0 };
/** Odds that something unseen comes up from the deep instead of a shadow you can see. */
const UNSEEN_CHANCE = 0.1;
/** How much likelier the night-shift species are to show as shadows after dark. */
const NIGHT_CROWD = 2;
/** Where the bobber landed — decides which species can possibly be on the other end. */
interface Spot { depth: number; offshore: number; reef: boolean; sea: boolean; island: boolean; hotspot: Species | null }
/** What the open ocean adds to a cast (only set while you are out on your boat). */
export interface SeaSpot {
  /** Is this cast out at sea, from your own boat or an island beach? */
  atSea(): boolean;
  /** Is the bobber in an island lagoon? */
  nearIsland(x: number, z: number): boolean;
  /** An ocean legend surfacing within reach of the bobber. */
  hotspot(x: number, z: number): Species | null;
}
/** How much likelier a sighted legend is to bite when you fish right where it surfaced. */
const HOTSPOT_BOOST = 22;
/** The rarities a Coral Nursery draws in close to the base. */
const NURSERY_DRAWS = new Set<Species['rarity']>(['rare', 'epic', 'legendary']);

/** Is this point over one of the reef shallows (where the reef-only species live)? */
const overReef = (x: number, z: number) => REEFS.some((r) => Math.hypot(x - r.x, z - r.z) <= r.r + 3);
export interface FightView { tension: number; progress: number; surge: boolean }
export interface FishingHooks {
  hint(text: string, tone?: 'info' | 'alert' | 'good' | 'bad'): void;
  action(label: string | null): void;
  fight(view: FightView | null): void;
  caught(info: CatchInfo): void;
  /** Debris hooking: move the hooked item, then collect it. */
  haulMove?(pos: THREE.Vector3): void;
  hauled?(): void;
}

class Line {
  mesh: THREE.Mesh;
  private pos: Float32Array;
  constructor(private n = 28) {
    this.pos = new Float32Array(n * 2 * 3);
    const idx: number[] = [];
    for (let i = 0; i < n - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#23302e', side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
  update(a: THREE.Vector3, b: THREE.Vector3, sag: number, cam: THREE.Vector3, width = 0.035) {
    const p = new THREE.Vector3(), prev = new THREE.Vector3(), next = new THREE.Vector3(), tan = new THREE.Vector3(), side = new THREE.Vector3(), view = new THREE.Vector3();
    const at = (t: number, out: THREE.Vector3) => {
      out.lerpVectors(a, b, t);
      out.y -= sag * 4 * t * (1 - t);
      if (t < 0.97) out.y = Math.max(out.y, Math.min(b.y, 0.02) + 0.02);
      return out;
    };
    for (let i = 0; i < this.n; i++) {
      const t = i / (this.n - 1);
      at(t, p);
      at(Math.max(0, t - 0.02), prev);
      at(Math.min(1, t + 0.02), next);
      tan.subVectors(next, prev).normalize();
      view.subVectors(cam, p).normalize();
      side.crossVectors(tan, view).normalize().multiplyScalar(width / 2);
      this.pos.set([p.x + side.x, p.y + side.y, p.z + side.z, p.x - side.x, p.y - side.y, p.z - side.z], i * 6);
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
  }
}

function makeBobber() {
  const g = new THREE.Group();
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#e0392f', roughness: 0.5 }));
  const bot = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#f4f1ea', roughness: 0.5 }));
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 5), new THREE.MeshStandardMaterial({ color: '#e0392f' }));
  stick.position.y = 0.2;
  g.add(top, bot, stick);
  g.traverse((o) => (o.castShadow = true));
  return g;
}

export class Fishing {
  phase: Phase = 'idle';
  enabled = true;
  /** Set while sailing: open-ocean species, island lagoons and sightings. */
  sea: SeaSpot | null = null;
  /** Hint shown while nothing is happening (sailing changes it). */
  idleText = () => 'Tap the water to cast';
  private bobber = makeBobber();
  private line = new Line();
  private hooked: THREE.Mesh;
  private hookedMat = new THREE.MeshStandardMaterial({ color: '#888', roughness: 0.5, transparent: true, opacity: 0.85 });
  private hookedFx = creatureMotion(this.hookedMat);
  private fishGeo = fishGeometry();
  /** Crabs, squid, rays and the like show their own model, painted, moving their own way. */
  private creatureMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, transparent: true, opacity: 0.92 });
  private creatureFx = creatureMotion(this.creatureMat, this.hookedFx.uSwim);
  private bobPos = new THREE.Vector3();
  private castFrom = new THREE.Vector3();
  private castTo = new THREE.Vector3();
  private reelEnd = new THREE.Vector3();
  private hauling = false;
  private timer = 0;
  private t = 0;
  private nibbles = 0;
  private dip = 0;
  private biter = -1;
  private catch: CatchInfo | null = null;
  /** What's coming for the bait: the shadow you can see swimming in is the catch. */
  private pending: CatchInfo | null = null;
  /** Has it reached the bait (so the nibbling can start)? and how long it's been on its way. */
  private arrived = false;
  private approachT = 0;
  /** Seconds until something else is tried, when nothing is coming (-1: not waiting on it). */
  private retry = -1;
  /** Shadows that already turned this bait down. */
  private snubbed = new Set<number>();
  private fightF = 1;
  private tension = 0;
  private progress = 0;
  private surge = false;
  private surgeTimer = 0;
  private reeling = false;
  private lateral = 0;
  private landT = 0;
  private landFrom = new THREE.Vector3();
  private dragonHooked = false;

  constructor(
    scene: THREE.Scene,
    private store: Store,
    private fisher: Player,
    public school: FishSchool,
    private particles: Particles,
    private ripples: Ripples,
    private hooks: FishingHooks,
    private camera: THREE.Camera,
    private isDeck: (x: number, z: number) => boolean,
    private dragons: DragonSea,
  ) {
    this.hooked = new THREE.Mesh(this.fishGeo, this.hookedMat);
    preloadCreatures();
    this.hooked.visible = false;
    this.hooked.renderOrder = 1;
    this.bobber.visible = false;
    this.line.mesh.visible = false;
    scene.add(this.bobber, this.line.mesh, this.hooked);
    this.idleHint();
  }

  get busy() {
    return this.phase === 'fight' || this.phase === 'landing' || this.phase === 'haul' || this.phase === 'bite';
  }
  get range() {
    return this.store.rodTier.range;
  }

  private idleHint() {
    this.hooks.hint(this.store.data.cooler.length >= this.store.coolerCap ? 'Cooler is full — sell your catch!' : this.idleText());
    this.hooks.action(null);
  }

  // ------------------------------------------------------------------ input
  /** Tap on the water (world point on y=0). */
  tap(point: THREE.Vector3, haul = false): boolean {
    if (!this.enabled || this.phase !== 'idle') return false;
    const origin = this.fisher.worldPos();
    const dir = new THREE.Vector3(point.x - origin.x, 0, point.z - origin.z);
    const facing = this.fisher.worldYaw();
    let rel = Math.atan2(dir.x, dir.z) - facing;
    rel = clamp(Math.atan2(Math.sin(rel), Math.cos(rel)), -1.1, 1.1);
    const ang = facing + rel;
    const dist = clamp(dir.length(), 3, this.range);
    const target = new THREE.Vector3(origin.x + Math.sin(ang) * dist, 0, origin.z + Math.cos(ang) * dist);
    if (this.isDeck(target.x, target.z)) {
      this.hooks.hint('Cast over open water', 'bad');
      return false;
    }
    if (!haul && waterDepth(target.x, target.z) < 0.5) {
      this.hooks.hint('Too shallow there — cast into deeper water', 'bad');
      return false;
    }
    this.castTo.copy(target);
    this.reelEnd.copy(origin).addScaledVector(this.fisher.facingDir(), 1.4).setY(0);
    this.fisher.fishing = true;
    this.fisher.rodYaw = rel * 0.6;
    this.hauling = haul;
    this.phase = 'windup';
    this.timer = 0.28;
    this.hooks.hint('');
    this.store.setTip(1);
    return true;
  }

  pointerDown() {
    if (!this.enabled) return;
    if (this.phase === 'bite') this.strike();
    else if (this.phase === 'nibble') this.spook();
    else if (this.phase === 'fight') this.reeling = true;
  }
  pointerUp() {
    this.reeling = false;
  }
  /** Contextual button: strike / reel in. */
  actionDown() {
    if (this.phase === 'waiting' || this.phase === 'nibble') this.reelIn();
    else this.pointerDown();
  }

  reelIn() {
    if (this.phase === 'fight' || this.phase === 'landing' || this.phase === 'idle' || this.phase === 'haul') return;
    this.releaseBiter();
    this.phase = 'reelback';
    this.timer = 0.5;
    this.hooks.action(null);
    this.hooks.hint('');
  }

  // ------------------------------------------------------------------ phases
  private land() {
    if (this.hauling) {
      this.phase = 'haul';
      this.timer = 0;
      this.castFrom.copy(this.bobPos);
      this.particles.splash(this.bobPos.x, this.bobPos.z, 8, 0.5);
      this.hooks.hint('Hooked it! Hauling in…', 'good');
      this.hooks.action(null);
      return;
    }
    this.phase = 'waiting';
    this.particles.splash(this.bobPos.x, this.bobPos.z, 10, 0.6);
    this.ripples.spawn(this.bobPos.x, this.bobPos.z, 1.6, 1.2);
    this.snubbed.clear();
    this.hooks.hint('Wait for a bite…');
    this.hooks.action('Reel in');
    this.recruit(false);
  }

  private startNibbles() {
    this.phase = 'nibble';
    this.nibbles = 1 + Math.floor(Math.random() * 3);
    this.timer = 0.2;
  }

  private startBite() {
    this.phase = 'bite';
    this.timer = (0.85 + 0.05 * this.store.data.rod) * (1 + this.store.perk('strike')); // the Old Angler is never caught napping
    this.dip = 1;
    this.particles.splash(this.bobPos.x, this.bobPos.z, 12, 0.7);
    this.ripples.spawn(this.bobPos.x, this.bobPos.z, 2.2, 0.9, 0.9);
    haptic.impact('heavy');
    this.hooks.hint('Strike! Tap now!', 'alert');
    this.hooks.action('Strike!');
  }

  private spook() {
    this.hooks.hint('Too early — the fish got spooked!', 'bad');
    haptic.notify('warning');
    this.releaseBiter();
    this.phase = 'waiting';
    this.retry = 1.5;
    setTimeout(() => this.phase === 'waiting' && this.hooks.hint('Wait for a bite…'), 1400);
  }

  private releaseBiter() {
    if (this.biter >= 0) this.school.flee(this.biter, this.bobPos);
    this.biter = -1;
    this.pending = null;
    this.arrived = false;
  }

  /** How far a shadow will come for your bait: better lures draw them from further off (and the
   *  Bait Keeper's mix from further still). */
  private get lureRadius() {
    return 5 + 0.7 * this.store.data.bait + this.store.perk('lure');
  }

  /**
   * Who comes for the bait. Usually the nearest shadow you can see (cast next to the one you want);
   * now and then, or when nothing is close enough after a little wait (`fallback`), something
   * unseen rises from the deep instead.
   */
  private recruit(fallback: boolean) {
    this.biter = -1;
    this.pending = null;
    this.arrived = false;
    this.approachT = 0;
    this.retry = -1;
    const hot = this.sea?.hotspot(this.bobPos.x, this.bobPos.z) ?? null;
    if (Math.random() < (hot ? 0.55 : UNSEEN_CHANCE)) return this.sendUnseen();
    const i = this.school.lure(this.bobPos, this.lureRadius, this.snubbed);
    if (i >= 0) {
      const r = this.school.resident(i)!;
      this.biter = i;
      this.pending = catchOf(r.species, r.size);
      if (catchScale(r.size) > 2.2) this.hooks.hint('A big shadow is coming for your bait…', 'alert');
      return;
    }
    if (fallback) this.sendUnseen();
    else this.retry = 4 + Math.random() * 4; // give the shadows a moment to wander in
  }

  /** Something from the full table, legends and dragons included, comes up to the bait. */
  private sendUnseen() {
    const c = (this.pending = this.rollSpecies());
    // dragons don't show as a shadow until they strike
    this.biter = DRAGON_LOOKS[c.species.id] ? -1 : this.school.visit(this.bobPos, { species: c.species, size: c.size });
    if (this.biter < 0) {
      this.arrived = true;
      this.timer = (2.5 + Math.random() * 4) * this.store.lureTier.bite;
    }
  }

  /** Why a fish won't take your bait, if it won't: too strong for the rod, too picky for the lure. */
  private refusal(s: Species): string | null {
    const d = this.store.data;
    if (s.minRod !== undefined && d.rod < s.minRod) return 'It tested the line and backed off — you need a stronger rod for that one.';
    if (s.minLure !== undefined && d.bait < s.minLure) return 'It nosed your lure and turned away — it wants a better lure.';
    if (s.shrine && !this.store.hasShrine) return 'It circled once and sank out of sight…';
    return null;
  }

  /** While waiting: try again when nothing's coming, start the nibbles once it reaches the bait. */
  private waitTick(dt: number) {
    if (!this.pending) {
      if (this.retry >= 0 && (this.retry -= dt) <= 0) this.recruit(true);
      return;
    }
    if (!this.arrived) {
      this.approachT += dt;
      if (this.biter >= 0 && this.school.reached(this.biter)) {
        const no = this.refusal(this.pending.species);
        if (no) {
          this.school.inspect(this.biter);
          this.snubbed.add(this.biter);
          this.hooks.hint(no, 'info');
          this.biter = -1;
          this.pending = null;
          this.retry = 2.2;
          return;
        }
        this.arrived = true;
        this.timer = (0.8 + Math.random() * 2.2) * this.store.lureTier.bite;
      } else if (this.approachT > 16) {
        this.releaseBiter(); // it lost interest on the way
        this.retry = 0.5;
      }
      return;
    }
    if ((this.timer -= dt) <= 0) this.startNibbles();
  }

  /** Which species could take the bait here, given the water (and, with `gear`, the player's gear). */
  private candidates(spot: Spot, gear = true): Species[] {
    const d = this.store.data;
    return SPECIES.filter((s) => {
      if (spot.depth < s.minDepth) return false;
      if (s.minOff !== undefined && spot.offshore + this.store.nurseryReach(spot.offshore, spot.sea) < s.minOff) return false;
      if (s.reef && !spot.reef) return false;
      if (gear && s.minRod !== undefined && d.rod < s.minRod) return false;
      if (gear && s.minLure !== undefined && d.bait < s.minLure) return false;
      if (gear && s.shrine && !this.store.hasShrine) return false;
      if (s.sea && !spot.sea) return false;
      if (s.island && !spot.island) return false;
      if (s.night && !isNight()) return false;
      return true;
    });
  }

  private rollSpecies(): CatchInfo {
    const spot: Spot = {
      depth: waterDepth(this.bobPos.x, this.bobPos.z),
      offshore: Math.hypot(this.bobPos.x, this.bobPos.z),
      reef: overReef(this.bobPos.x, this.bobPos.z),
      sea: !!this.sea?.atSea(),
      island: !!this.sea?.nearIsland(this.bobPos.x, this.bobPos.z),
      hotspot: this.sea?.hotspot(this.bobPos.x, this.bobPos.z) ?? null,
    };
    const luck = this.store.luck;
    // a dragon circling in sight means the deep is stirring: mythic odds roughly triple
    const mythic = this.store.mythicLuck + (this.dragons.present ? 2 : 0);
    const opts = this.candidates(spot);
    const pool = opts.length ? opts : [SPECIES[0]];
    const reef = 1 + this.store.nurseryRare(spot.offshore, spot.sea);
    const w = pool.map((s) => s.weight * (1 + luck * RARITY_LUCK[s.rarity]) * (s.rarity === 'mythic' ? 1 + mythic : 1) * (s === spot.hotspot ? HOTSPOT_BOOST : 1) * (NURSERY_DRAWS.has(s.rarity) ? reef : 1));
    let r = Math.random() * w.reduce((a, b) => a + b, 0);
    let species = pool[0];
    for (let i = 0; i < pool.length; i++) if ((r -= w[i]) <= 0) { species = pool[i]; break; }
    const [a, b] = species.size;
    return catchOf(species, a + (b - a) * Math.pow(Math.random(), 1.6));
  }

  /**
   * What lives at a point of open water, for a shadow in the school: anything the water there
   * supports whatever your gear (you can see fish you can't land yet), luck still tipping the odds,
   * and the rarer kinds turning up far less often than everyday fish. Dragons and the ocean legends
   * never swim in the school; they only come up from the deep.
   */
  resident(x: number, z: number, sea: boolean): Resident | null {
    const spot: Spot = {
      depth: waterDepth(x, z), offshore: Math.hypot(x, z), reef: overReef(x, z), sea,
      island: sea && !!this.sea?.nearIsland(x, z), hotspot: null,
    };
    const luck = this.store.luck;
    const pool = this.candidates(spot, false).filter((s) => s.kind !== 'dragon' && !SIGHTING_IDS.has(s.id) && SEEN[s.rarity] > 0);
    if (!pool.length) return null;
    const reef = 1 + this.store.nurseryRare(spot.offshore, sea);
    // after dark the night shift crowds in, so the water glows all around the base
    const w = pool.map((s) => s.weight * (1 + luck * RARITY_LUCK[s.rarity]) * SEEN[s.rarity] * (NURSERY_DRAWS.has(s.rarity) ? reef : 1) * (s.night ? NIGHT_CROWD : 1));
    let r = Math.random() * w.reduce((p, q) => p + q, 0);
    let species = pool[0];
    for (let i = 0; i < pool.length; i++) if ((r -= w[i]) <= 0) { species = pool[i]; break; }
    const [a, b] = species.size;
    return { species, size: a + (b - a) * Math.pow(Math.random(), 1.6) };
  }

  private strike() {
    this.catch = this.pending ?? this.rollSpecies();
    this.pending = null;
    const { species, size } = this.catch;
    const k = (size - species.size[0]) / (species.size[1] - species.size[0]);
    this.fightF = species.fight * (0.85 + 0.4 * k);
    this.phase = 'fight';
    this.tension = 0.15;
    this.progress = 0;
    this.surge = false;
    this.surgeTimer = 1 + Math.random();
    this.reeling = true;
    this.castFrom.copy(this.bobPos);
    if (this.biter >= 0) this.school.hide(this.biter);
    this.hookedMat.color.set(species.color);
    // the night shift keeps glowing on the line
    this.hookedMat.emissive.set(species.glow ?? '#000000');
    this.creatureMat.emissive.set(species.glow ?? '#000000');
    this.hookedMat.emissiveIntensity = this.creatureMat.emissiveIntensity = 0.55;
    // the same shape and motion as the shadow that took the bait: painted model or tinted outline
    const key = lookKey(species);
    const geo = DRAGON_LOOKS[species.id] ? null : lookGeometry(key);
    this.hooked.geometry = geo ?? this.fishGeo;
    this.hooked.material = geo && isCreatureLook(key) ? this.creatureMat : this.hookedMat;
    this.hookedFx.uStyle.value = this.creatureFx.uStyle.value = geo ? gaitOf(key).style : 0;
    this.hooked.scale.setScalar(catchScale(size));
    // anything serpent-shaped (the shrine dragons, the World Serpent) fights as the full 3D serpent
    this.dragonHooked = !!DRAGON_LOOKS[species.id];
    this.hooked.visible = !this.dragonHooked;
    if (this.dragonHooked) {
      // it comes at you: head toward the deck, body trailing away out to sea
      const tipNow = this.fisher.tipWorld();
      this.dragons.hook(species.id, this.bobPos.x, this.bobPos.z, Math.atan2(tipNow.x - this.bobPos.x, tipNow.z - this.bobPos.z));
    }
    const big = species.rarity === 'legendary' || species.rarity === 'mythic';
    if (big) {
      this.particles.splash(this.bobPos.x, this.bobPos.z, 34, 1.6);
      this.ripples.spawn(this.bobPos.x, this.bobPos.z, 4.5, 1.6, 1);
    }
    haptic.impact(big ? 'heavy' : 'medium');
    this.hooks.hint(species.kind === 'dragon' || species.rarity === 'mythic' ? 'Something enormous took it — hold on!' : big ? `A ${species.name}! Don't lose it!` : 'Hold to reel — let go when it pulls!', big ? 'alert' : 'info');
    this.hooks.action('Hold to reel');
  }

  private endFight(won: boolean, msg?: string) {
    this.hooks.fight(null);
    this.reeling = false;
    this.fisher.bend = 0;
    if (this.dragonHooked) {
      this.dragons.release();
      if (won) {
        // the serpent slips under; a glimmer of it (tinted its colour) is what flies to the rod
        this.hooked.visible = true;
        this.hooked.scale.setScalar(1.6);
      }
      this.dragonHooked = false;
    }
    if (won) {
      this.phase = 'landing';
      this.landT = 0;
      this.landFrom.copy(this.hooked.position);
      this.particles.splash(this.hooked.position.x, this.hooked.position.z, 20, 1);
      haptic.notify('success');
      this.hooks.action(null);
      this.hooks.hint('');
    } else {
      this.hooked.visible = false;
      if (this.biter >= 0) this.school.release(this.biter, this.bobPos); // it swims off, hook and all
      this.biter = -1;
      this.phase = 'reelback';
      this.timer = 0.6;
      haptic.notify('error');
      this.hooks.hint(msg ?? 'It got away…', 'bad');
      this.hooks.action(null);
    }
  }

  // ------------------------------------------------------------------ update
  update(dt: number) {
    this.t += dt;
    const tip = this.fisher.tipWorld();
    let showLine = this.phase !== 'idle' && this.phase !== 'windup';
    let sag = 0.6;

    switch (this.phase) {
      case 'idle':
        this.fisher.rodPitch = lerp(this.fisher.rodPitch, -0.55, damp(4, dt));
        this.fisher.rodYaw = lerp(this.fisher.rodYaw, 0, damp(2, dt));
        this.bobber.visible = false;
        break;
      case 'windup':
        this.fisher.rodPitch = lerp(this.fisher.rodPitch, -1.45, damp(14, dt));
        if ((this.timer -= dt) <= 0) {
          this.phase = 'casting';
          this.timer = 0;
          this.castFrom.copy(tip);
          this.bobber.visible = true;
          haptic.impact('light');
        }
        break;
      case 'casting': {
        this.fisher.rodPitch = lerp(this.fisher.rodPitch, -0.35, damp(10, dt));
        this.timer += dt / 0.75;
        const k = Math.min(1, this.timer);
        this.bobPos.lerpVectors(this.castFrom, this.castTo, k);
        this.bobPos.y = lerp(this.castFrom.y, 0, k) + Math.sin(Math.PI * k) * 3.2;
        sag = 0.1;
        if (k >= 1) this.land();
        break;
      }
      case 'waiting':
      case 'nibble': {
        this.fisher.rodPitch = lerp(this.fisher.rodPitch, -0.45, damp(3, dt));
        if (this.phase === 'waiting') this.waitTick(dt);
        else if ((this.timer -= dt) <= 0) {
          if (this.nibbles-- > 0) {
            this.dip = 0.45;
            if (this.biter >= 0) this.school.peck(this.biter);
            this.ripples.spawn(this.bobPos.x, this.bobPos.z, 0.9, 0.7, 0.6);
            haptic.impact('light');
            this.timer = 0.6 + Math.random() * 0.7;
          } else this.startBite();
        }
        this.bobPos.y = Math.sin(this.t * 2.2) * 0.03 - this.dip * 0.14;
        if (Math.random() < dt * 0.6) this.ripples.spawn(this.bobPos.x, this.bobPos.z, 0.7, 1.4, 0.35);
        break;
      }
      case 'bite':
        this.bobPos.y = -0.16 + Math.sin(this.t * 30) * 0.03;
        this.dip = 1;
        if ((this.timer -= dt) <= 0) {
          this.hooks.hint('Missed it! Wait for another bite…', 'bad');
          this.releaseBiter();
          this.phase = 'waiting';
          this.retry = 1.2;
          this.hooks.action('Reel in');
        }
        break;
      case 'fight':
        sag = 0.05;
        this.updateFight(dt, tip);
        break;
      case 'landing': {
        this.landT += dt / 0.7;
        const k = Math.min(1, this.landT);
        const to = tip.clone().add(new THREE.Vector3(0, -0.8, -0.3));
        this.hooked.position.lerpVectors(this.landFrom, to, k);
        this.hooked.position.y += Math.sin(Math.PI * k) * 2.2;
        this.hooked.rotation.set(Math.sin(this.t * 25) * 0.4, this.t * 6, Math.PI / 2);
        this.bobPos.copy(this.hooked.position);
        this.fisher.rodPitch = lerp(this.fisher.rodPitch, -1.2, damp(6, dt));
        sag = 0;
        if (k >= 1) {
          this.hooked.visible = false;
          this.phase = 'idle';
          if (this.biter >= 0) this.school.respawn(this.biter);
          this.biter = -1;
          if (this.catch) this.hooks.caught(this.catch);
          this.catch = null;
          this.fisher.fishing = false;
          this.idleHint();
        }
        break;
      }
      case 'haul': {
        this.timer += (dt * this.store.hookTier.haul) / 1.3;
        const k = Math.min(1, this.timer);
        this.bobPos.lerpVectors(this.castFrom, this.reelEnd, k * k * (3 - 2 * k));
        this.bobPos.y = Math.sin(this.t * 10) * 0.03;
        this.fisher.rodPitch = lerp(this.fisher.rodPitch, -0.9, damp(5, dt));
        this.fisher.bend = 0.4;
        this.hooks.haulMove?.(this.bobPos);
        if (Math.random() < dt * 8) this.particles.emit({ x: this.bobPos.x, y: 0.05, z: this.bobPos.z, vx: (Math.random() - 0.5), vz: (Math.random() - 0.5), life: 1, size: 0.4, grow: 0.4, alpha: 0.6 });
        sag = 0.05;
        if (k >= 1) {
          this.fisher.bend = 0;
          this.hauling = false;
          this.hooks.hauled?.();
          this.phase = 'reelback';
          this.timer = 0.3;
        }
        break;
      }
      case 'reelback': {
        this.timer -= dt;
        this.bobPos.lerp(tip, damp(7, dt));
        sag = 0.1;
        if (this.timer <= 0) {
          this.phase = 'idle';
          this.bobber.visible = false;
          showLine = false;
          this.fisher.fishing = false;
          this.idleHint();
        }
        break;
      }
    }
    this.dip = Math.max(0, this.dip - dt * 2.5);
    // at night the plankton sparks around the bobber, and a glowing catch lights the water as it fights
    if (this.bobber.visible && this.bobPos.y < 0.4) glowAt(this.bobPos.x, this.bobPos.z, 0.9 + this.dip * 1.4, 0.15 + this.dip * 0.6, '#5fe6ff');
    const glow = this.catch?.species.glow;
    if (glow && this.hooked.visible && this.hooked.position.y < 0.5) glowAt(this.hooked.position.x, this.hooked.position.z, 1.2 + this.hooked.scale.x * 1.4, 1, glow);
    this.bobber.position.copy(this.bobPos);
    this.line.mesh.visible = showLine;
    if (showLine) this.line.update(tip, this.bobPos, sag, (this.camera as THREE.PerspectiveCamera).position);
  }

  private updateFight(dt: number, tip: THREE.Vector3) {
    // The rod holds the tension, the reel decides how fast line comes in and how fast it cools.
    // `pull` puts the fish's strength on one curve: it both slows the reel and loads the line, so
    // a monster takes far longer to land without its surges becoming mathematically unridable.
    const lineStrength = this.store.rodTier.line;
    const reel = this.store.reelTier;
    const pull = Math.pow(this.fightF, 0.6);
    const reelSpeed = (0.13 * reel.speed) / pull;

    this.surgeTimer -= dt;
    if (this.surgeTimer <= 0) {
      this.surge = !this.surge;
      // surges stay short enough to wait out; a stronger fish just gives you less calm between them
      this.surgeTimer = this.surge ? 0.5 + Math.random() * 0.7 : 2.0 + Math.random() * 2.0 / Math.sqrt(this.fightF);
      if (this.surge) {
        this.lateral = (Math.random() < 0.5 ? -1 : 1) * (0.8 + Math.random());
        haptic.impact('rigid');
        this.hooks.hint('It’s pulling — let go!', 'alert');
      } else this.hooks.hint('Reel! Hold down', 'info');
    }
    if (this.reeling) {
      this.tension += ((0.28 + (this.surge ? 1.25 : 0)) * pull / lineStrength) * (1 - 0.4 * this.store.perk('strike')) * dt;
      this.progress += reelSpeed * (this.surge ? 0.25 : 1) * dt;
    } else {
      this.tension -= 0.6 * reel.recover * dt;
      // letting go costs line, but never more than a steady reel can win back
      this.progress -= 0.02 * (this.surge ? 1.4 : 0.5) * Math.sqrt(this.fightF) * dt;
    }
    this.tension = clamp(this.tension, 0, 1.2);
    this.progress = clamp(this.progress, 0, 1);
    this.hooks.fight({ tension: this.tension, progress: this.progress, surge: this.surge });
    this.fisher.bend = 0.3 + this.tension * 0.9;
    this.fisher.rodPitch = lerp(this.fisher.rodPitch, -0.75 - this.progress * 0.4, damp(5, dt));

    // fish drags the bobber sideways during surges, reeling pulls it home
    const base = new THREE.Vector3().lerpVectors(this.castFrom, this.reelEnd, this.progress);
    const side = new THREE.Vector3(this.castFrom.z - this.reelEnd.z, 0, this.reelEnd.x - this.castFrom.x).normalize();
    const sway = Math.sin(this.t * 1.7) * 0.6 + (this.surge ? this.lateral * 1.2 : 0);
    this.bobPos.lerp(base.addScaledVector(side, sway), damp(3, dt));
    this.bobPos.y = -0.08 + Math.sin(this.t * 12) * 0.04;
    this.hooked.position.set(this.bobPos.x, -0.35, this.bobPos.z);
    const toTip = Math.atan2(this.bobPos.x - tip.x, this.bobPos.z - tip.z);
    if (this.dragonHooked) this.dragons.drive(this.bobPos.x, this.bobPos.z, toTip + Math.PI, this.surge);
    this.hooked.rotation.set(0, toTip + Math.sin(this.t * (this.surge ? 11 : 4)) * (this.surge ? 0.35 : 0.12), 0);
    // thrash hard during surges, steady tail beat while being reeled
    const sw = this.hookedFx.uSwim.value;
    sw.x += dt * (this.surge ? 24 : 12);
    sw.y = this.surge ? 0.2 : 0.11;
    sw.z = 0;
    {
      const o = this.fisher.worldPos();
      let rel = Math.atan2(this.bobPos.x - o.x, this.bobPos.z - o.z) - this.fisher.worldYaw();
      rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      this.fisher.rodYaw = lerp(this.fisher.rodYaw, clamp(rel, -1.2, 1.2) * 0.6, damp(4, dt));
    }
    if (this.surge && Math.random() < dt * 14) this.particles.splash(this.bobPos.x + (Math.random() - 0.5) * 0.6, this.bobPos.z + (Math.random() - 0.5) * 0.6, 3, 0.8);
    if (Math.random() < dt * 3) this.ripples.spawn(this.bobPos.x, this.bobPos.z, 1.2, 0.8, 0.5);

    if (this.tension >= 1) this.endFight(false, 'Snap! The line broke…');
    else if (this.progress >= 1) this.endFight(true);
  }
}
