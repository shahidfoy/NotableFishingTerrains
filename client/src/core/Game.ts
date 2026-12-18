// Composition root: renderer, world, systems, UI, persistence and the frame loop.

import * as THREE from 'three';
import { AquariumHall } from '../city/AquariumHall';
import { DECOR_BY_ID, DecorSlot } from '../data/decor';
import { Base } from '../city/Base';
import { Birds, Boats } from '../city/Boats';
import { DebrisField, Drift } from '../city/Debris';
import { Residents } from '../city/Residents';
import { RARITY_COLOR } from '../data/content';
import { CROP_BY_ID, GearKind, Mat, SEA_BOUND, SPECIES, SPECIES_BY_ID, STRUCTS, StructType, TREE_LOOT, seaZone } from '../data/content';
import { DECK_Y, DOCK_Y, TILE, tileAt } from '../data/grid';
import { FishSchool } from '../fishing/FishSchool';
import { DragonSea } from '../fishing/Serpent';
import { Fishing } from '../fishing/Fishing';
import { Player } from '../player/Player';
import { loadCustomAvatar } from '../player/Vrm';
import { GramShop } from '../shop/GramShop';
import { AchievementSync } from '../state/AchievementSync';
import { BadgeSync } from '../state/BadgeSync';
import type { Achievement } from '../data/achievements';
import { createSaveService, saveOk } from '../state/SaveService';
import { Store, Structure, defaultSave } from '../state/Store';
import { haptic } from '../telegram';
import { Hud, Mode, Pin, SheetKind } from '../ui/Hud';
import { icon } from '../ui/icons';
import { Particles, Ripples } from '../world/Effects';
import { IslandItem, IslandTree, Islands } from '../world/Islands';
import { ISLANDS, generateIslands, islandAt, islandGround, isLand, reach } from '../world/islandField';
import { SeaLife, Sighting } from '../world/SeaLife';
import { createReef } from '../world/Reef';
import { createAbyss, createDepthTexture, createRocks, createTerrain, groundHeight } from '../world/Terrain';
import { Voyage } from '../world/Voyage';
import { DECK, hullHalf } from '../city/shipModels';
import { sonarRange } from '../data/ships';
import { Banks } from '../world/Banks';
import { DayNight } from '../world/DayNight';
import { bankBelow, generateBanks } from '../world/Seafloor';
import { Water } from '../world/Water';
import { CameraRig } from './CameraRig';
import { Input } from './Input';

const HORIZON = '#cde6e0';
/** Store tip bit: the how-to-play sheet has been shown once (2 and 4 are taken). */
const TIP_HELP = 8;
/** Store tip bit: asked once for permission for the bot to message achievements (16 is taken). */
const TIP_BOT_ASKED = 32;

export class Game {
  private renderer!: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private rig = new CameraRig();
  private sun!: THREE.DirectionalLight;
  private daylight!: DayNight;
  private store!: Store;
  private hud!: Hud;
  /** The GRAM shop, on web builds that have a shop server (null otherwise, and in Telegram). */
  private gram = GramShop.available ? new GramShop() : null;
  private gramSyncedAt = 0;
  /** Inside Telegram: reports achievements to the server, so the bot can message the player. */
  private achSync = new AchievementSync(() => this.store.data.ach);
  /** For Telegram players: earns the Tamamogram badge of each legendary and mythic species in the journal. */
  private badgeSync = new BadgeSync(() => SPECIES
    .filter((s) => (s.rarity === 'legendary' || s.rarity === 'mythic') && this.store.data.journal[s.id])
    .map((s) => s.id));
  /** Achievement toasts waiting their turn, so a catch that earns three shows all three. */
  private achQueue: Achievement[] = [];
  private water!: Water;
  private particles = new Particles();
  private ripples = new Ripples();
  private school!: FishSchool;
  private player = new Player();
  private fishing!: Fishing;
  private base!: Base;
  private debris!: DebrisField;
  private residents!: Residents;
  private boats!: Boats;
  private dragons!: DragonSea;
  private birds = new Birds();
  private mode: Mode = 'play';
  private save = createSaveService();
  private saveTimer = 0;
  private dirty = false;
  private failedSaves = 0;
  private clock = new THREE.Clock();
  private elapsed = 0;
  private hauled: Drift | null = null;
  private keys = new Set<string>();
  private sheetT = 0;
  /** Arranging tanks in the Aquarium hall: null when not, else the species whose tank is picked up (or ''). */
  private arranging: string | null = null;
  // ---- the open sea
  private islands!: Islands;
  private banks = new Banks();
  /** The ocean bottom under everything, kept under the camera. */
  private abyss = createAbyss();
  /** Banks whose landmark has been pointed out this session. */
  private spotted = new Set<string>();
  private seaLife!: SeaLife;
  private voyage!: Voyage;
  /** A few fish that follow your boat around, so there is always something under the bobber. */
  private seaSchool!: FishSchool;
  /** Where the player stood on the base before setting sail (saved instead of a spot at sea). */
  private homeSpot = new THREE.Vector3();
  private seaT = 0;
  private canAshore = false;
  /** Felling an island tree: strokes landed so far and seconds since the first swing. */
  private chop: { tree: IslandTree; hits: number; swung: number; t: number } | null = null;
  private wallT = 0;
  // ---- inside the Aquarium
  private hall = new AquariumHall();
  /** Walking round the Aquarium: where to put the player back on the base when they leave. */
  private inside: { x: number; z: number; facing: number } | null = null;

  constructor(private app: HTMLElement) {}

  async start() {
    const data = (await this.save.load()) ?? defaultSave();
    this.store = new Store(data);
    const offline = this.store.applyOffline();
    generateIslands(this.store.data.sea.seed);
    generateBanks(this.store.data.sea.seed);

    this.initRenderer();
    this.buildWorld();
    this.initUi();
    this.player.setHat(this.hatFor());
    this.player.setRodSkin(this.store.data.rodSkin);
    loadCustomAvatar().then((a) => {
      if (a?.kind === 'vrm') this.player.useVrm(a.vrm);
      else if (a?.kind === 'glb') this.player.useGlb(a.scene, a.clips);
    });
    this.store.onEvent = (e) => {
      if (e.kind === 'haul') {
        // a boat came home: float its salvage over wherever it currently is
        const at = this.boats.positionOf(e.id);
        if (at) this.hud.floatAt({ x: at.x, y: 2.6, z: at.z }, e.text, 'loot');
        return;
      }
      const s = this.store.structById(e.id);
      if (!s) return;
      const c = this.base.centerOf(s);
      if (e.kind === 'harvested') return this.inside || this.hud.floatAt({ x: c.x, y: c.y + 1.2, z: c.z }, e.text, 'loot');
      if (e.kind === 'metal') this.hud.floatAt({ x: c.x, y: c.y + 2, z: c.z }, '+1 metal', 'loot');
      else if (e.kind === 'smoked') this.hud.floatAt({ x: c.x, y: c.y + 2.4, z: c.z }, e.text, 'loot');
      else for (let i = 0; i < 14; i++) this.particles.emit({ x: c.x + (Math.random() - 0.5), y: c.y + 1.3, z: c.z + (Math.random() - 0.5), vx: (Math.random() - 0.5) * 2, vy: 1.5, vz: (Math.random() - 0.5) * 2, grav: 9, life: 0.6, size: 0.1, color: '#7cc8ef', alpha: 0.9 });
    };
    this.store.onAchieve = (list) => this.achieved(list);
    this.store.onChange(() => {
      this.dirty = true;
      this.player.setHat(this.hatFor());
      this.player.setRodSkin(this.store.data.rodSkin);
      this.hud.refresh();
      this.base.sync();
      this.boats.sync();
      if (this.mode !== 'sail' && !this.inside) this.unstuckPlayer();
      // a new hull, module or coat of paint: rebuild the ship (keeping whoever is on deck aboard)
      const onShip = this.onShip;
      const at = this.player.position.clone();
      if (this.voyage.setLook(this.store.data.ship) && onShip) {
        const ok = this.voyage.walkable(at.x, at.z);
        const h = this.voyage.layout.helm;
        this.aboard(ok ? at.x : h.x, ok ? at.z : h.z, this.player.facing);
      }
      if (this.mode !== 'sail') this.moorShip();
    });

    this.onResize();
    // Telegram resizes the viewport by changing --tg-viewport-stable-height (expand animation,
    // keyboard), which moves #app without always firing a window resize — so watch the element.
    new ResizeObserver(() => this.onResize()).observe(this.app);
    window.addEventListener('resize', () => this.onResize());
    document.addEventListener('visibilitychange', () => (document.hidden ? this.persist() : this.syncGram()));
    window.addEventListener('pagehide', () => this.persist());
    // mobile webviews can be killed without a pagehide: also save when the page freezes or loses focus
    document.addEventListener('freeze', () => this.persist());
    window.addEventListener('blur', () => this.dirty && this.persist());
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (k === 'r' && !e.repeat) this.rig.rotate90();
      this.keys.add(k);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());

    if (import.meta.env.DEV) (window as unknown as { game: Game }).game = this;
    this.setMode('play', true);
    this.renderer.setAnimationLoop(() => this.frame());
    this.hud.hideLoading();
    if (!this.store.hasTip(TIP_HELP)) {
      this.store.setTip(TIP_HELP);
      this.hud.openSheet('help');
    }
    if (!this.store.hasTip(4)) this.hud.hint('Tap drifting debris to hook wood & rope', 'good');
    this.welcomeBack(offline);
    this.initGram();
    // registers this player with the bot, and catches up anything earned since the last report
    this.achSync.report(4000);
    // badges for everything already in the journal, including catches from before badges existed
    this.badgeSync.report(6000);
  }

  /** New achievements: a toast for each, a buzz, and a message from the bot inside Telegram. */
  private achieved(list: Achievement[]) {
    const idle = !this.achQueue.length;
    this.achQueue.push(...list);
    // after the catch card's own toasts (a new hat shows at 1.2 s for 2.4 s)
    if (idle) this.nextAchievementToast(4000);
    if (!AchievementSync.available) return;
    // the bot can only write to players who allowed it: ask once, at the moment it means something
    if (!this.achSync.canMessage && !this.store.hasTip(TIP_BOT_ASKED)) {
      this.store.setTip(TIP_BOT_ASKED);
      setTimeout(() => this.achSync.askToMessage().finally(() => this.achSync.report(0)), 2500);
      return;
    }
    this.achSync.report();
  }

  private nextAchievementToast(delay: number) {
    setTimeout(() => {
      const a = this.achQueue.shift();
      if (!a) return;
      this.hud.toast(`${a.icon} Achievement: ${a.name}! (Journal)`, 'good');
      haptic.notify('success');
      if (this.achQueue.length) this.nextAchievementToast(2600);
    }, delay);
  }

  /**
   * GRAM purchases arrive from the shop server, never from the purchase flow itself: whatever it
   * lists that this save has not had yet is delivered here, whether it was bought a second ago,
   * on another tab, or before the save was reset.
   */
  private initGram() {
    const gram = this.gram;
    if (!gram) return;
    gram.onChange = () => this.hud.refresh();
    gram.onSignedIn = () => this.badgeSync.report(0);
    gram.onGrants = (grants) => {
      const got = this.store.deliverGram(grants);
      if (!got.length) return;
      this.hud.toast(`Delivered: ${got.join(', ')}! ✨`, 'good');
      haptic.notify('success');
    };
    this.syncGram();
  }

  /** Check for purchases again, at most every 10 s (the player may have paid from their phone). */
  private syncGram() {
    if (!this.gram || Date.now() - this.gramSyncedAt < 10_000) return;
    this.gramSyncedAt = Date.now();
    this.gram.sync();
    this.gram.loadRewards(); // the earned TONFISH shown with the resources
  }

  /** Nothing earns coins while you are away — but boats and smokers keep working. */
  private welcomeBack(offline: { secs: number; loot: Partial<Record<Mat, number>>; coins: number; smoked: number }) {
    if (offline.secs < 60) return;
    const parts = Object.entries(offline.loot).map(([m, n]) => `${n} ${m}`);
    if (offline.coins > 0) parts.unshift(`${offline.coins} coins`);
    if (offline.smoked > 0) parts.push('smoked fish');
    if (!parts.length) return;
    const hrs = offline.secs / 3600;
    const ago = hrs >= 1 ? `${hrs.toFixed(1)}h` : `${Math.round(offline.secs / 60)}m`;
    setTimeout(() => this.hud.toast(`Welcome back! You earned ${parts.join(', ')} (${ago})`, 'good'), 600);
  }

  private initRenderer() {
    const canvas = this.app.querySelector('#scene') as HTMLCanvasElement;
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1.05;
    this.renderer = r;
  }

  private buildWorld() {
    const s = this.scene;
    s.fog = new THREE.Fog(HORIZON, 40, 140);
    const hemi = new THREE.HemisphereLight('#e6fbff', '#9fc9c0', 1.6);
    s.add(hemi);
    const sun = new THREE.DirectionalLight('#fff3dc', 2.5);
    sun.castShadow = true;
    const mobile = Math.min(window.innerWidth, window.innerHeight) < 700;
    sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.04;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 220;
    s.add(sun, sun.target);
    this.sun = sun;

    s.add(createTerrain(), createRocks(), createReef(), this.abyss);
    this.water = new Water(createDepthTexture(), new THREE.Vector3(-0.6, 1, -0.25).normalize());
    s.add(this.water.mesh);
    // sky, sun or moon, fog and water tint all follow the player's real local time
    this.daylight = new DayNight(s, hemi, sun, this.water);

    this.base = new Base(this.store, this.particles);
    s.add(this.base.group);
    this.player.position.set(this.store.data.player.x, DECK_Y, this.store.data.player.z);
    if (!this.base.walkable(this.player.position.x, this.player.position.z)) this.player.position.set(TILE / 2, DECK_Y, TILE);
    this.player.position.y = this.base.heightAt(this.player.position.x, this.player.position.z);
    s.add(this.player.group);
    this.school = new FishSchool(48, () => this.base.fishAnchors);
    s.add(this.school.group);
    this.residents = new Residents(this.store, this.base);
    s.add(this.residents.group);
    this.player.setLook(this.store.active.look);
    this.debris = new DebrisField(() => this.base.extent);
    s.add(this.debris.group);
    // the fleet loops further out, clear of your own ship moored alongside
    this.boats = new Boats(this.store, this.particles, () => this.base.extent + 8);
    s.add(this.boats.group);
    s.add(this.birds.group, this.particles.points, this.ripples.group);
    this.dragons = new DragonSea(s, this.particles, this.ripples, () => this.store.hasShrine);
    this.dragons.onAppear = (_id, name) => this.mode !== 'sail' && this.hud.toast(`A ${name} is circling far offshore…`, 'info');

    this.islands = new Islands(this.store, this.particles);
    s.add(this.banks.group);
    this.seaLife = new SeaLife(this.particles, this.ripples);
    this.seaLife.onSight = (sg) => this.onSighting(sg);
    this.voyage = new Voyage(this.particles, this.ripples, () => this.base.extent + 1);
    this.voyage.onArrive = () => this.onCourseDone();
    this.voyage.onHome = () => this.dock();
    this.seaSchool = new FishSchool(16, () => (this.voyage.active ? [[this.voyage.pos.x, this.voyage.pos.z]] : []), 45);
    this.seaSchool.group.visible = false;
    s.add(this.islands.group, this.seaLife.group, this.voyage.group, this.seaSchool.group);
    this.voyage.setLook(this.store.data.ship);
    this.moorShip();
  }

  private initUi() {
    this.hud = new Hud(this.app, this.store, {
      mode: (m) => this.setMode(m),
      act: (a, arg) => this.onAct(a, arg),
      actionDown: () => this.fishing.actionDown(),
      actionUp: () => this.fishing.pointerUp(),
      closed: (k: SheetKind) => {
        if (k === 'shop') this.gram?.dismiss();
        if (k !== 'shop' && k !== 'bag' && k !== 'journal') this.base.select(null);
      },
    }, this.gram);
    this.fishing = new Fishing(this.scene, this.store, this.player, this.school, this.particles, this.ripples, {
      hint: (t, tone) => this.hud.hint(t, tone),
      action: (l) => this.hud.action(l),
      fight: (v) => this.hud.fight(v),
      caught: (info) => {
        const res = this.store.addCatch(info.species.id, info.size, info.value);
        if (info.species.sea) this.seaLife.end(info.species.id);
        this.hud.showCatch(info, res);
        if (res.hatUnlocked) setTimeout(() => this.hud.toast(`New hat unlocked: ${res.hatUnlocked}! (Bag → Hats)`, 'good'), 1200);
        if (res.shipUnlocked) setTimeout(() => this.hud.toast(`Ship finery unlocked: ${res.shipUnlocked}! (Boathouse → Style)`, 'good'), res.hatUnlocked ? 3800 : 1200);
        if (!res.kept) haptic.notify('warning');
        if (res.firstTime) this.badgeSync.report();
      },
      haulMove: (pos) => {
        if (!this.hauled) return;
        this.hauled.held = true;
        this.hauled.pos.set(pos.x, 0, pos.z);
      },
      hauled: () => {
        const d = this.hauled;
        this.hauled = null;
        if (!d || d.gone) return;
        this.collect(d);
      },
    }, this.rig.camera, (x, z) => this.base.isSolid(x, z) || this.voyage.onDeck(x, z), this.dragons);
    this.fishing.sea = {
      atSea: () => this.mode === 'sail',
      nearIsland: (x, z) => !!islandAt(x, z),
      hotspot: (x, z) => this.seaLife.hotspotAt(x, z),
    };
    // every shadow in the water is a catchable resident of the water it swims in
    this.school.setPicker((x, z) => this.fishing.resident(x, z, false));
    this.seaSchool.setPicker((x, z) => this.fishing.resident(x, z, true));

    new Input(this.renderer.domElement, {
      down: () => this.mode !== 'build' && this.fishing.pointerDown(),
      up: () => this.fishing.pointerUp(),
      tap: (x, y) => this.onTap(x, y),
      pan: (dx, dy) => this.mode === 'build' && this.rig.pan(dx, dy),
      zoom: (f) => this.rig.zoom(f),
    });
  }

  /** If something was built on top of the player, step them to the nearest free tile. */
  private unstuckPlayer() {
    const p = this.player.position;
    if (this.base.walkable(p.x, p.z)) return;
    const spot = this.base.nearestFree(p);
    if (spot) {
      this.player.stop();
      p.copy(spot);
    }
  }

  private collect(d: Drift, viaNet = false) {
    const loot = this.store.addLoot(d.type);
    this.hud.floatAt({ x: d.pos.x, y: 1.5, z: d.pos.z }, loot.text, 'loot');
    if (loot.pearl) this.hud.toast('A pearl! Rare gear is bought with these.', 'good');
    else if (loot.seed) this.hud.toast(`Found ${CROP_BY_ID[loot.seed].name} seeds inside!`, 'good');
    if (!viaNet) haptic.impact('light');
    this.debris.remove(d);
    this.store.setTip(4);
  }

  private setMode(m: Mode, snap = false) {
    if (this.inside) {
      if (m === 'play') return;
      this.leaveAquarium();
    }
    if (m === this.mode && !snap) return;
    if (this.mode === 'sail' && m !== 'sail') {
      this.hud.toast('You are out at sea — use Autopilot or Dock to head home.');
      return;
    }
    if (this.fishing.busy && m !== 'play') {
      this.hud.toast('Finish reeling first!');
      return;
    }
    if (m === 'sail') return this.setSail();
    this.mode = m;
    this.hud.setMode(m);
    this.hud.closeSheet();
    this.fishing.enabled = m === 'play';
    this.base.setBuildMode(m === 'build');
    if (m === 'build') {
      this.fishing.reelIn();
      this.player.stop();
      this.hud.action(null);
      this.rig.pitch = THREE.MathUtils.degToRad(46);
      const b = this.base.bounds;
      // aim between the platform and dock heights so a long dock is not cropped off the bottom
      this.rig.frame(new THREE.Vector3(b.x, DECK_Y * 0.6, b.z), b.r + TILE);
      if (!this.store.hasTip(2)) {
        this.hud.toast('Tap a + to add platform · tap a tile to build');
        this.store.setTip(2);
      }
    } else {
      this.rig.pitch = THREE.MathUtils.degToRad(32);
      this.rig.frame(this.player.position.clone().setY(DECK_Y * 0.7), 6.5, snap);
      if (this.store.hasTip(4)) this.hud.hint('Tap water to fish · tap debris to hook it');
    }
  }

  // ------------------------------------------------------------------ taps
  private onTap(x: number, y: number) {
    if (this.inside) return this.onHallTap(x, y);
    if (this.mode === 'build') return this.onBuildTap(x, y);
    if (this.mode === 'sail') return this.onSeaTap(x, y);
    if (!['idle', 'waiting', 'nibble'].includes(this.fishing.phase)) return;
    const who = this.residents.idFromObject(this.rig.pickObjects(x, y, this.residents.pickables)?.object ?? null);
    if (who) return this.hud.openSheet('crew', { id: who });
    const hit = this.rig.pickObjects(x, y, [...this.base.pickables, this.base.group, this.voyage.group]);
    for (let o: THREE.Object3D | null = hit?.object ?? null; o; o = o.parent) if (o === this.voyage.group) return this.hud.openSheet('boathouse');
    const s = hit && this.base.structFromObject(hit.object);
    const onFloor = hit && this.base.zoneAt(hit.point.x, hit.point.z) && Math.abs(hit.point.y - this.base.heightAt(hit.point.x, hit.point.z)) < 0.6;
    // the open ground under an arcade or along a garden path is floor, not the building
    if (s && !(onFloor && this.base.walkable(hit!.point.x, hit!.point.z))) return this.interact(s);
    if (onFloor) return this.walkTo(hit!.point);
    const w = this.rig.pick(x, y, 0);
    if (!w) return;
    const d = this.debris.nearest(w, 2.4 + this.store.hookTier.reach);
    this.fishToward(d ? d.pos.clone() : w, d);
  }

  /** Whoever you play as wears your chosen hat (or goes bare-headed if you took it off). */
  private hatFor() {
    return this.store.hatWorn;
  }

  /** Perks that show in the world: rare shadows marked, shadows named, a faster ship. */
  private applyPerks() {
    this.school.highlightRare = this.seaSchool.highlightRare = this.store.perk('rare') > 0;
    this.voyage.speedBoost = this.store.perk('ship');
    const school = this.mode === 'sail' ? this.seaSchool : this.school;
    const tags = this.store.perk('names') ? school.nearby(this.player.worldPos(), 12).slice(0, 8).map((e) => ({ world: { x: e.pos.x, y: 0.35, z: e.pos.z }, text: e.res.species.name, color: RARITY_COLOR[e.res.species.rarity] })) : [];
    this.hud.setTags(tags);
  }

  /** Become another resident: you take over where they stood, and who you were steps out. */
  private playAs(id: string) {
    if (this.mode === 'sail') return this.hud.toast('Switch characters back at the base', 'info');
    this.stopFishing();
    const prev = this.store.active;
    const r = this.store.setChar(id);
    if (!r.ok) return this.hud.toast(r.msg, 'bad');
    const where = this.residents.swap(id, prev, this.player.position);
    if (where) this.player.position.copy(where);
    this.player.stop();
    this.player.setLook(this.store.active.look);
    this.player.setHat(this.hatFor());
    this.hud.toast(r.msg ?? '', 'good');
    this.hud.closeSheet();
  }

  private stopFishing() {
    if (this.fishing.phase !== 'idle') this.fishing.reelIn();
  }

  private walkTo(p: THREE.Vector3) {
    const path = this.base.findPath(this.player.position, p);
    if (!path) return;
    this.stopFishing();
    this.player.walk(path);
  }

  private fishToward(point: THREE.Vector3, d: Drift | null) {
    if (this.fishing.phase !== 'idle') {
      this.hud.hint('Reel in first to cast somewhere else', 'info');
      return;
    }
    const path = this.base.edgeSpotToward(this.player.position, point);
    if (!path) return this.hud.toast('No free edge to fish from — clear some space.', 'bad');
    this.player.walk(path, () => {
      const target = d && !d.gone ? d.pos.clone() : point;
      this.player.lookAt(target.x, target.z);
      this.player.facing = Math.atan2(target.x - this.player.position.x, target.z - this.player.position.z);
      const ok = this.fishing.tap(target, !!d);
      this.hauled = ok && d ? d : null;
    });
  }

  private interact(s: Structure) {
    this.stopFishing();
    const route = this.base.approach(s, this.player.position);
    if (!route) return this.hud.toast('Can’t reach that from here.', 'bad');
    this.player.walk(route.path, () => {
      this.player.lookAt(route.face.x, route.face.z);
      this.use(s);
    });
  }

  private use(s: Structure) {
    const c = this.base.centerOf(s);
    switch (s.type) {
      case 'bed': {
        if (!s.crop) return this.hud.openSheet('bed', { id: s.id });
        const r = s.crop.growth >= 1 ? this.store.harvest(s.id) : this.store.water(s.id);
        if (r.ok && s.crop === undefined) {
          this.hud.floatAt({ x: c.x, y: c.y + 1, z: c.z }, `+1 ${r.msg}`, 'loot');
          haptic.notify('success');
        } else if (r.ok) {
          for (let i = 0; i < 10; i++) this.particles.emit({ x: c.x + (Math.random() - 0.5), y: c.y + 1.2, z: c.z + (Math.random() - 0.5), vy: -2, life: 0.5, size: 0.12, color: '#7cc8ef', alpha: 0.9 });
          this.hud.toast(`${r.msg ?? 'Watered'} · ${Math.round(s.crop!.growth * 100)}% grown`, 'good');
          haptic.impact('light');
        } else this.hud.toast(r.msg === 'The soil is still wet.' ? `Growing… ${Math.round(s.crop.growth * 100)}% · soil is wet` : r.msg, r.msg.startsWith('Out') || r.msg.startsWith('Build') ? 'bad' : 'info');
        return;
      }
      case 'workbench':
        return this.hud.openSheet('craft');
      case 'smelter':
        return this.hud.openSheet('smelter', { id: s.id });
      case 'tackle':
        return this.hud.openSheet('tackle');
      case 'smoke':
        return this.hud.openSheet('smoke', { id: s.id });
      case 'aquarium':
        return this.enterAquarium();
      case 'feeder':
        return this.hud.openSheet('feed');
      case 'harvester':
        return this.hud.toast(`The harvester picks ripe beds within ${s.level} tile${s.level > 1 ? 's' : ''} and replants them from your seeds.`);
      case 'shrine':
        return this.hud.toast('The shrine stirs the deep. Dragons want a Lv 7+ rod and lure, in deep water far offshore.');
      case 'boathouse':
        return this.hud.openSheet('boathouse');
      case 'sprinkler':
        return this.hud.toast(`Sprinkler waters ${this.store.bedsNear(s).length} planted bed(s) nearby.`);
      case 'collector':
        return this.hud.toast(`Water tank: ${this.store.data.water}/${this.store.waterCap}`);
      case 'house':
      case 'market':
        return this.hud.openSheet('bag');
      case 'net':
        return this.hud.toast('The net catches debris drifting nearby.');
      default:
        return this.hud.openSheet('struct', { id: s.id });
    }
  }

  /** Keep the selected spot visible above the bottom sheet. */
  private focus(x: number, z: number) {
    const k = this.rig.dist * 0.3;
    this.rig.goal.set(x + Math.sin(this.rig.yaw) * k, 0, z + Math.cos(this.rig.yaw) * k);
  }

  private onBuildTap(x: number, y: number) {
    const hit = this.rig.pickObjects(x, y, this.base.pickables);
    const s = hit && this.base.structFromObject(hit.object);
    if (s) return this.pickStructure(s);
    // The platform is above the dock, so a tap goes to whatever the ray meets first: the deck
    // plane, then the water-level plane the dock floats on.
    for (const dock of [false, true]) {
      const p = this.rig.pick(x, y, dock ? DOCK_Y : DECK_Y);
      if (!p) continue;
      const [i, j] = tileAt(p.x, p.z);
      const layer = this.store.layerAt(i, j);
      if (layer === (dock ? 'dock' : 'deck')) {
        const at = this.store.structAt(i, j);
        if (at) return this.pickStructure(at);
        this.base.select({ i, j, n: 1, dock });
        this.hud.openSheet('tile', { i, j, dock });
      } else if (dock ? this.store.canExpandDock(i, j) : this.store.canExpand(i, j)) {
        this.base.select({ i, j, n: 1, dock });
        this.hud.openSheet('expand', { i, j, dock });
      } else continue;
      this.focus(i * TILE, j * TILE);
      return haptic.impact('light');
    }
    this.base.select(null);
    this.hud.closeSheet();
  }

  private pickStructure(s: Structure) {
    this.base.select({ i: s.i, j: s.j, n: STRUCTS[s.type].size, dock: this.store.onDock(s) });
    this.hud.openSheet('struct', { id: s.id });
    const c = this.base.centerOf(s);
    this.focus(c.x, c.z);
    haptic.impact('light');
  }

  private onAct(a: string, arg?: string) {
    const s = this.store;
    const { i = 0, j = 0, id = '' } = this.hud.ctx;
    let r;
    switch (a) {
      case 'camRotate':
        this.rig.rotate90();
        return;
      case 'saveNow':
        this.persist(true);
        return;
      case 'anchor': return this.toggleAnchor();
      case 'autopilot': return this.toggleAutopilot();
      case 'ashore': return this.goAshore();
      case 'board': return this.board();
      case 'dock': return this.dock();
      case 'sell':
        r = s.sellAll();
        if (r.ok) {
          this.hud.toast(`Sold for ${r.amount} coins!`, 'good');
          this.hud.floatAt(this.player.position.clone().setY(3), `+${r.amount}`);
          this.hud.closeSheet();
        }
        break;
      case 'gear':
        r = s.upgradeGear(arg as GearKind);
        if (r.ok) this.hud.toast(`${r.msg} equipped!`, 'good');
        break;
      case 'seed': r = s.buySeeds(arg!, 1); break;
      case 'seed5': r = s.buySeeds(arg!, 5); break;
      case 'buyBoat': r = s.buyBoat(); if (r.ok) this.hud.toast('A new boat joins your fleet!', 'good'); break;
      case 'boatUp': r = s.upgradeBoat(arg!); break;
      case 'boatPaint': r = s.repaintBoat(arg!); break;
      case 'shipUp':
        r = s.upgradeShip(arg as 'hull' | 'engine' | 'sonar' | 'hold');
        if (r.ok) this.hud.toast(`${r.msg} fitted!`, 'good');
        break;
      case 'shipStyle': r = s.setStyle(arg!); break;
      case 'expandDock':
        r = s.addDockTile(i, j);
        if (r.ok) {
          this.hud.closeSheet();
          this.particles.splash(i * TILE, j * TILE, 14, 1);
        }
        break;
      case 'removeDockTile':
        r = s.removeDockTile(i, j);
        if (r.ok) this.hud.closeSheet();
        break;
      case 'cure':
        r = s.cure(arg!);
        if (r.ok) this.hud.toast(`${r.msg} — come back when it's smoked.`, 'good');
        break;
      case 'openSmoke':
        this.hud.openSheet('smoke', { id: arg! });
        return;
      case 'expand':
        r = s.addTile(i, j);
        if (r.ok) {
          this.hud.closeSheet();
          this.particles.splash(i * TILE, j * TILE, 16, 1);
        }
        break;
      case 'removeTile':
        r = s.removeTile(i, j);
        if (r.ok) this.hud.closeSheet();
        break;
      case 'place':
        r = s.place(arg as StructType, i, j);
        if (r.ok) {
          this.hud.toast(`${STRUCTS[arg as StructType].name} built!`, 'good');
          this.hud.closeSheet();
        }
        break;
      case 'upgrade': r = s.upgrade(arg!); break;
      case 'paint': r = s.repaint(id, Number(arg)); break;
      case 'rotate': r = s.rotate(id); break;
      case 'removeStruct':
        r = s.remove(id);
        if (r.ok) this.hud.closeSheet();
        break;
      case 'rope': r = s.craftRope(Number(arg)); break;
      case 'smelt': r = s.smelt(id, Number(arg)); break;
      case 'buyHat':
        r = s.buyHat(arg!);
        if (r.ok) this.hud.toast(r.msg!, 'good');
        break;
      case 'wearHat': r = s.wearHat(arg || null); break;
      case 'rodSkin': r = s.setRodSkin(arg!); break;
      case 'gramBuy': this.gram?.buy(arg!); haptic.impact('light'); return;
      case 'gramBuyToken': this.gram?.buy(arg!, 'JETTON'); haptic.impact('light'); return;
      case 'gramGetToken': this.gram?.getToken(); return;
      case 'gramCopyTokenLink':
        this.gram?.copyTokenLink().then((ok) => this.hud.toast(ok ? 'Link copied' : 'Copy the link from the box', ok ? 'good' : 'info'));
        return;
      case 'gramDismiss': this.gram?.dismiss(); return;
      case 'gramSignIn': this.gram?.signIn(); return;
      case 'gramSignInOpen': this.gram?.openSignInLink(); return;
      case 'gramSignInCopy':
        this.gram?.copySignInLink().then((ok) => this.hud.toast(ok ? 'Link copied' : 'Copy the link from the box', ok ? 'good' : 'info'));
        return;
      case 'gramSignInCancel': this.gram?.cancelSignIn(); return;
      case 'gramSignOut': this.gram?.signOut(); return;
      case 'gramRetry': this.gram?.retry(); return;
      case 'gramCheckIn': this.gram?.checkIn(); haptic.impact('light'); return;
      case 'gramSpendEarned': this.gram?.spendEarned(arg!); haptic.impact('light'); return;
      case 'gramWithdraw': this.gram?.withdraw(); return;
      case 'gramTopUp': this.gram?.topUp(arg!); return;
      case 'gramSwitchWallet': this.gram?.switchWallet(); return;
      case 'gramRestore': this.gram?.restoreFromTamamogram(); return;
      case 'playAs': return this.playAs(arg ?? '');
      case 'enterAquarium': return this.enterAquarium();
      case 'openDecor': return this.hud.openSheet('decor', { id: arg });
      case 'buyDecor': {
        // "tank|decor": buying puts it straight into the tank it was bought from
        const [sp, dec] = (arg ?? '').split('|');
        r = s.buyDecor(dec);
        if (r.ok) {
          s.setDecor(sp, DECOR_BY_ID[dec].slot, dec);
          if (this.inside) this.hall.restyle(sp, s.data);
          this.hud.toast(`${r.msg} · in the tank`, 'good');
        }
        break;
      }
      case 'useDecor': {
        // "tank|slot|decor" (an empty decor takes the centrepiece out)
        const [sp, slot, dec] = (arg ?? '').split('|');
        r = s.setDecor(sp, slot as DecorSlot, dec || null);
        if (r.ok && this.inside) this.hall.restyle(sp, s.data);
        break;
      }
      case 'leaveAquarium': return this.leaveAquarium();
      case 'arrangeTanks': return this.inside ? this.arrange(this.arranging === null) : undefined;
      case 'openCombine': return this.hud.openSheet('combine', { id: arg });
      case 'joinTank': {
        // "tank|species": the species moves into that tank
        const [key, sp] = (arg ?? '').split('|');
        const j = s.joinTank(key, sp);
        r = j;
        if (j.ok) {
          this.hud.toast(j.msg!, 'good');
          if (this.inside) this.rebuildHall();
          this.hud.openSheet('tank', { id: j.key });
        }
        break;
      }
      case 'leaveTank': {
        const j = s.leaveTank(arg!);
        r = j;
        if (j.ok) {
          this.hud.toast(j.msg!, 'good');
          if (this.inside) this.rebuildHall();
          this.hud.openSheet('tank', { id: j.key });
        }
        break;
      }
      case 'placeItem': {
        const j = s.addHallItem(arg!);
        r = j;
        if (j.ok && this.inside) {
          this.hud.closeSheet();
          this.rebuildHall();
          if (this.arranging === null) this.arrange(true);
          this.pickPiece(`i:${j.uid}`);
        }
        break;
      }
      case 'putAway': {
        const key = this.arranging;
        if (!key?.startsWith('i:')) return;
        r = s.removeHallItem(key.slice(2));
        if (r.ok) {
          this.hud.toast(r.msg!, 'good');
          this.rebuildHall();
          this.pickPiece('');
        }
        break;
      }
      case 'feed':
        r = s.feed(arg!);
        if (r.ok) {
          this.hud.toast(`Fed the ${arg ? SPECIES_BY_ID[arg]?.name ?? 'fish' : 'fish'}!`, 'good');
          this.feedFx(arg!);
        }
        break;
      case 'feedAll':
        r = s.feedAll();
        if (r.ok) {
          this.hud.toast(r.msg ?? 'Fed!', 'good');
          for (const t of this.hall.tanks) if (t.caught) this.feedFx(t.species.id);
        }
        break;
      case 'grind': {
        const [crop, n] = (arg ?? '').split(':');
        r = s.makeFood(crop, n === 'all' ? 'all' : Number(n) || 1);
        if (r.ok) this.hud.toast(r.msg ?? 'Ground!', 'good');
        break;
      }
      case 'plant':
        r = s.plant(id, arg!);
        if (r.ok) {
          this.hud.closeSheet();
          this.hud.toast(r.msg ?? 'Planted!', 'good');
        }
        break;
      default:
        return;
    }
    if (!r) return;
    if (r.ok) haptic.impact('medium');
    else {
      this.hud.toast(r.msg, 'bad');
      haptic.notify('error');
    }
  }

  private onResize() {
    const w = this.app.clientWidth, h = this.app.clientHeight;
    this.renderer.setSize(w, h, false);
    this.rig.resize(w, h);
    this.particles.setViewport(h * this.renderer.getPixelRatio(), this.rig.fov);
  }

  private persist(manual = false) {
    this.store.data.seen = Date.now();
    // out at sea, the save keeps you on the base: a reload always starts you at home
    const at = this.mode === 'sail' ? this.homeSpot : this.inside ?? this.player.position;
    this.store.data.player = { x: at.x, z: at.z };
    this.dirty = false;
    this.saveTimer = 0;
    if (manual) this.hud.saving(true);
    this.save.save(this.store.data).then((r) => {
      if (manual) this.hud.saving(false);
      if (saveOk(r)) {
        this.failedSaves = 0;
        const partial = r.local === false || r.cloud === false;
        if (manual) this.hud.toast(partial ? 'Saved (one copy failed, will retry)' : 'Game saved', partial ? 'info' : 'good');
        return; // a copy that failed is rewritten by the next periodic save
      }
      // nothing took: keep the changes marked unsaved so the next tick retries, and tell the player
      this.dirty = true;
      this.failedSaves++;
      if (manual || this.failedSaves === 3) this.hud.toast('Could not save! Check storage space or connection.', 'bad');
    });
  }

  // ------------------------------------------------------------------ the open sea
  /** Tie the ship up alongside the base, off the boathouse (hidden until there is one). */
  private moorShip() {
    const hb = this.store.data.structs.find((x) => x.type === 'boathouse');
    this.voyage.group.visible = !!hb;
    if (!hb) return;
    const { L, W } = this.voyage.layout;
    const c = this.base.centerOf(hb);
    const ang0 = Math.hypot(c.x, c.z) > 1 ? Math.atan2(c.x, c.z) : 0;
    const R = this.base.extent + W / 2 + 2.5;
    const free = (x: number, z: number) => groundHeight(x, z) < -1.4;
    for (let k = 0; k < 24; k++) {
      const a = ang0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.22;
      const x = Math.sin(a) * R, z = Math.cos(a) * R;
      const h = a + Math.PI / 2; // lying alongside the base, not poking into it
      const fx = Math.sin(h) * L * 0.5, fz = Math.cos(h) * L * 0.5;
      if (free(x, z) && free(x + fx, z + fz) && free(x - fx, z - fz) || k === 23) {
        this.voyage.moor(new THREE.Vector3(x, 0, z), h);
        return;
      }
    }
  }

  /** Put the player on the ship's deck at a deck point, facing `yaw` (ship-local). */
  private aboard(x: number, z: number, yaw = Math.PI / 2) {
    this.voyage.deck.add(this.player.group);
    this.player.stop();
    this.player.fishing = false;
    this.player.position.set(x, DECK, z);
    this.player.group.rotation.set(0, yaw, 0);
    this.player.face(yaw, true);
  }

  /** Step off the ship onto solid ground (an island, or home). */
  private offDeck(p: THREE.Vector3) {
    const yaw = this.player.worldYaw();
    this.scene.add(this.player.group);
    this.player.stop();
    this.player.position.copy(p);
    this.player.group.rotation.set(0, yaw, 0);
    this.player.face(yaw, true);
  }

  private get onShip() {
    return this.player.group.parent === this.voyage.deck;
  }

  /** Climb aboard your ship and head out. */
  private setSail() {
    if (!this.store.has('boathouse')) return this.hud.toast('Build a Boathouse first — that is where your ship lives.', 'bad');
    this.fishing.reelIn();
    this.player.stop();
    this.hud.closeSheet();
    this.hud.action(null);
    this.hud.curtain(() => {
      this.homeSpot.copy(this.player.position);
      this.moorShip();
      this.voyage.sail();
      const h = this.voyage.layout.helm;
      this.aboard(h.x, h.z);
      this.mode = 'sail';
      this.hud.setMode('sail');
      this.fishing.enabled = true;
      this.base.setBuildMode(false);
      this.fishing.school = this.seaSchool;
      this.seaSchool.group.visible = true;
      this.fishing.idleText = () => this.seaIdleText();
      this.rig.pitch = THREE.MathUtils.degToRad(36);
      this.rig.frame(this.voyage.pos, 10 + this.voyage.layout.L * 0.5, true);
      this.rig.goalDist = Math.max(this.rig.goalDist, 26 + this.voyage.layout.L);
      this.hud.hint(this.seaIdleText());
      if (!this.store.hasTip(16)) {
        this.store.setTip(16);
        setTimeout(() => this.hud.toast('Tap the water to sail · tap the deck to walk · Drop anchor to fish', 'good'), 500);
      }
    });
  }

  /** Back to the boathouse: tie up, and step ashore on the base. */
  private dock() {
    if (this.mode !== 'sail') return;
    if (this.fishing.busy) return this.hud.toast('Finish reeling first!');
    this.fishing.reelIn();
    this.hud.curtain(() => {
      this.seaLife.end();
      this.fishing.school = this.school;
      this.seaSchool.group.visible = false;
      this.fishing.idleText = () => 'Tap the water to cast';
      const hb = this.store.data.structs.find((x) => x.type === 'boathouse');
      let spot = hb ? this.base.nearestFree(this.base.centerOf(hb)) : null;
      if (!spot && this.base.walkable(this.homeSpot.x, this.homeSpot.z)) spot = this.homeSpot.clone();
      this.offDeck(spot ?? new THREE.Vector3(TILE / 2, DECK_Y, TILE));
      this.player.position.y = this.base.heightAt(this.player.position.x, this.player.position.z);
      this.moorShip();
      this.mode = 'play';
      this.setMode('play', true);
      this.hud.hint('Tap water to fish · tap debris to hook it');
      this.hud.toast('Home again! Sell your finds from the Bag.', 'good');
    });
  }

  private seaIdleText() {
    const st = this.voyage.state;
    if (st === 'ashore') return 'Tap the sand to walk · grab anything that sparkles · tap a tree to chop it for wood';
    if (st === 'anchored') return 'Tap the water to cast · tap the deck to walk';
    return this.voyage.autopilot ? 'Autopilot: heading home…' : 'Tap the water to sail · Drop anchor to fish';
  }

  private seaHint() {
    if (this.fishing.phase === 'idle') this.hud.hint(this.seaIdleText());
  }

  /** A walkable deck point near `p` (ship-local), or null when the tap missed the deck. */
  private deckSpot(p: THREE.Vector3) {
    const v = this.voyage;
    if (Math.abs(p.z) > hullHalf(v.layout.L, v.layout.W, p.x) + 0.3) return null;
    if (v.walkable(p.x, p.z)) return p;
    for (let r = 0.3; r < 2.5; r += 0.3) {
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
        if (v.walkable(x, z)) return new THREE.Vector3(x, DECK, z);
      }
    }
    return null;
  }

  /** A route across the deck round the cabins, masts and hatches: a breadth-first search over a
   *  quarter-metre grid of the deck, then pulled taut so the walk doesn't zigzag. */
  private deckPath(to: THREE.Vector3): THREE.Vector3[] {
    const v = this.voyage;
    const from = this.player.position;
    const end = new THREE.Vector3(to.x, DECK, to.z);
    const clear = (a: THREE.Vector3, b: THREE.Vector3) => {
      const n = Math.ceil(a.distanceTo(b) / 0.15);
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        if (!v.walkable(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
      }
      return true;
    };
    if (clear(from, end)) return [end];
    const S = 0.25, { L, W } = v.layout;
    const nx = Math.ceil(L / S) + 1, nz = Math.ceil(W / S) + 1;
    const cx = (i: number) => -L / 2 + i * S, cz = (j: number) => -W / 2 + j * S;
    const cell = (x: number, z: number) => [Math.round((x + L / 2) / S), Math.round((z + W / 2) / S)];
    const [si, sj] = cell(from.x, from.z), [gi, gj] = cell(end.x, end.z);
    const prev = new Int32Array(nx * nz).fill(-2);
    const q = [si * nz + sj];
    prev[q[0]] = -1;
    let found = false;
    for (let h = 0; h < q.length; h++) {
      const c = q[h], i = Math.floor(c / nz), j = c % nz;
      if (i === gi && j === gj) { found = true; break; }
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const ni = i + a, nj = j + b;
        if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue;
        const n = ni * nz + nj;
        if (prev[n] !== -2 || (!v.walkable(cx(ni), cz(nj)) && !(ni === gi && nj === gj))) continue;
        prev[n] = c;
        q.push(n);
      }
    }
    if (!found) return [end];
    const pts: THREE.Vector3[] = [];
    for (let c = gi * nz + gj; c >= 0; c = prev[c]) pts.unshift(new THREE.Vector3(cx(Math.floor(c / nz)), DECK, cz(c % nz)));
    pts[pts.length - 1] = end;
    // string-pull: skip every waypoint you can see past
    const out: THREE.Vector3[] = [];
    let at = from.clone();
    for (let i = 0; i < pts.length; ) {
      let j = pts.length - 1;
      while (j > i && !clear(at, pts[j])) j--;
      out.push(pts[j]);
      at = pts[j];
      i = j + 1;
    }
    return out;
  }

  /** Walk the deck to the wheel and face the bow. */
  private takeHelm() {
    const h = this.voyage.layout.helm;
    if (Math.hypot(this.player.position.x - h.x, this.player.position.z - h.z) < 0.3) return this.player.face(Math.PI / 2);
    this.player.walk(this.deckPath(new THREE.Vector3(h.x, DECK, h.z)), () => this.player.face(Math.PI / 2));
  }

  private onSeaTap(x: number, y: number) {
    if (!['idle', 'waiting', 'nibble'].includes(this.fishing.phase)) return;
    const v = this.voyage;
    const hit = this.rig.pickObjects(x, y, [...this.islands.pickables, v.group]);
    const item = hit ? this.islands.itemFromObject(hit.object) : undefined;
    const isl = hit ? this.islands.islandFromObject(hit.object) : undefined;
    let onBoat = false;
    for (let o: THREE.Object3D | null = hit?.object ?? null; o; o = o.parent) if (o === v.group) onBoat = true;
    const water = this.rig.pick(x, y, 0);

    this.stopChop();
    if (v.state === 'ashore') {
      if (item) return this.walkIsland(item.pos, () => this.pickUp(item));
      const tree = hit && !onBoat ? this.islands.treeAt(hit.point) : undefined;
      if (tree) return this.goChop(tree);
      if (onBoat) return this.board();
      if (hit && isl && isLand(hit.point.x, hit.point.z, 0.15)) return this.walkIsland(hit.point);
      if (!water) return;
      if (v.onDeck(water.x, water.z)) return this.board();
      return this.castAt(water);
    }
    // on the ship: a tap on the deck walks there
    const deckHit = this.rig.pick(x, y, v.deckY);
    const spot = deckHit && this.deckSpot(v.toLocal(deckHit));
    if (spot) {
      if (this.fishing.phase !== 'idle') this.fishing.reelIn();
      this.player.walk(this.deckPath(spot));
      return;
    }
    if (v.state === 'anchored') {
      if (isl && !item && hit && hit.point.y > 0.1) return this.hud.hint('Raise anchor to sail over there', 'info');
      if (water) this.castAt(water);
      return;
    }
    // at the helm: tap somewhere to sail there
    if (this.fishing.phase !== 'idle') this.fishing.reelIn();
    if (isl && hit) this.sailToIsland(isl.name, hit.point);
    else if (water) {
      v.setCourse(water);
      this.ripples.spawn(water.x, water.z, 1.8, 1, 0.8);
      this.seaHint();
    } else return;
    this.takeHelm();
  }

  /** Steer for the beach nearest the tapped spot: the last stretch of water deep enough to float in. */
  private sailToIsland(name: string, point: THREE.Vector3) {
    const v = this.voyage;
    const p = point.clone().setY(0);
    const dx = v.pos.x - p.x, dz = v.pos.z - p.z, d = Math.hypot(dx, dz) || 1;
    for (let i = 0; i < 220 && groundHeight(p.x, p.z) > -1.6; i++) (p.x += (dx / d) * 0.75), (p.z += (dz / d) * 0.75);
    v.setCourse(p);
    this.hud.hint(`Sailing for ${name}…`, 'info');
  }

  private onCourseDone() {
    if (this.voyage.nearLand()) this.hud.hint('Beached! Go ashore to explore the island.', 'good');
    else this.seaHint();
  }

  /** Cast at a water point: from the deck, walk to the nearest rail on that side first. */
  private castAt(w: THREE.Vector3) {
    if (this.fishing.phase !== 'idle') return this.hud.hint('Reel in first to cast somewhere else', 'info');
    const cast = () => {
      const p = this.player.worldPos();
      this.player.faceWorld(Math.atan2(w.x - p.x, w.z - p.z), true);
      this.fishing.tap(w);
    };
    if (!this.onShip) {
      this.player.stop();
      return cast();
    }
    const v = this.voyage;
    let best: THREE.Vector3 | null = null, bd = Infinity;
    for (const r of v.layout.rails) {
      const at = v.toWorld(new THREE.Vector3(r.x, DECK, r.z));
      const out = v.toWorld(new THREE.Vector3(r.x + r.nx, DECK, r.z + r.nz)).sub(at);
      const to = new THREE.Vector3(w.x - at.x, 0, w.z - at.z);
      if (out.x * to.x + out.z * to.z <= 0 || to.length() < 3.2) continue;
      const d = to.length() + this.player.position.distanceTo(new THREE.Vector3(r.x, DECK, r.z)) * 0.5;
      if (d < bd) (bd = d), (best = new THREE.Vector3(r.x, DECK, r.z));
    }
    if (!best) return this.hud.hint('Cast further from the ship', 'info');
    if (best.distanceTo(this.player.position) < 0.3) return cast();
    this.player.walk(this.deckPath(best), cast);
  }

  private toggleAnchor() {
    const v = this.voyage;
    if (this.fishing.busy) return this.hud.toast('Finish reeling first!');
    if (v.state === 'anchored') {
      this.fishing.reelIn();
      v.state = 'helm';
      this.takeHelm();
    } else if (v.state === 'helm') v.dropAnchor();
    haptic.impact('medium');
    this.seaHint();
  }

  private toggleAutopilot() {
    const v = this.voyage;
    if (v.autopilot) {
      v.autopilot = false;
      return this.seaHint();
    }
    if (this.fishing.busy) return this.hud.toast('Finish reeling first!');
    this.fishing.reelIn();
    const go = () => {
      v.state = 'helm';
      v.target = null;
      v.autopilot = true;
      this.takeHelm();
      this.hud.toast(`Autopilot engaged · ${Math.round(v.distHome)} m to home`, 'good');
      this.seaHint();
    };
    if (v.state === 'ashore') this.board(go);
    else go();
  }

  private goAshore() {
    const v = this.voyage;
    const land = v.nearLand();
    if (!land) return this.hud.toast('Get closer to a beach first.', 'bad');
    if (this.fishing.busy) return this.hud.toast('Finish reeling first!');
    this.fishing.reelIn();
    v.state = 'ashore';
    v.speed = 0;
    v.target = null;
    v.autopilot = false;
    v.landing = land.clone();
    land.y = this.islands.groundAt(land.x, land.z) ?? land.y;
    this.offDeck(land);
    this.particles.splash(land.x, land.z, 10, 0.6);
    const isl = islandAt(land.x, land.z);
    this.hud.toast(isl ? `Ashore on ${isl.name}` : 'Ashore!', 'good');
    haptic.impact('light');
    this.seaHint();
  }

  /** Walk back down the beach and climb aboard at the nearest rail. */
  private board(then?: () => void) {
    const v = this.voyage;
    this.stopChop();
    if (v.state !== 'ashore') return then?.();
    if (this.fishing.busy) return this.hud.toast('Finish reeling first!');
    this.fishing.reelIn();
    const l = v.landing ?? v.pos.clone();
    this.player.walk([l.clone()], () => {
      const local = v.toLocal(this.player.worldPos());
      let best = v.layout.rails[0], bd = Infinity;
      for (const r of v.layout.rails) {
        const d = Math.hypot(r.x - local.x, r.z - local.z);
        if (d < bd) (bd = d), (best = r);
      }
      this.aboard(best.x, best.z, Math.atan2(-best.nx, -best.nz));
      v.state = 'helm';
      this.particles.splash(l.x, l.z, 8, 0.5);
      this.seaHint();
      then?.();
    });
  }

  private walkIsland(p: THREE.Vector3, then?: () => void) {
    if (this.fishing.phase !== 'idle') this.fishing.reelIn();
    this.player.walk([new THREE.Vector3(p.x, 0, p.z)], then);
  }

  /** Walk up to a tree, stand a pace off its trunk on dry land, and start chopping. */
  private goChop(tree: IslandTree) {
    const p = this.player.position;
    const a0 = Math.atan2(p.z - tree.pos.z, p.x - tree.pos.x);
    for (let i = 0; i < 8; i++) {
      const a = a0 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 4);
      const at = new THREE.Vector3(tree.pos.x + Math.cos(a) * 0.85, 0, tree.pos.z + Math.sin(a) * 0.85);
      if (!isLand(at.x, at.z, 0.12)) continue;
      return this.walkIsland(at, () => {
        if (this.player.position.distanceTo(new THREE.Vector3(at.x, this.player.position.y, at.z)) > 0.6) return this.hud.hint('Can’t reach that tree from here', 'bad');
        this.player.lookAt(tree.pos.x, tree.pos.z);
        this.chop = { tree, hits: 0, swung: 0, t: 0 };
        this.player.swing();
      });
    }
    this.hud.hint('Can’t reach that tree from here', 'bad');
  }

  private stopChop() {
    if (!this.chop) return;
    this.chop = null;
    this.player.axeOut = false;
  }

  /** Per frame while chopping: a stroke every 0.7 s, chips on each hit, and down it comes. */
  private updateChop(dt: number) {
    const c = this.chop;
    if (!c) return;
    const SWING = 0.7, HIT = 0.36;
    const def = TREE_LOOT[c.tree.kind];
    if (this.player.input.lengthSq() > 0 || this.store.isChopped(c.tree.isl.key, c.tree.idx)) return this.stopChop();
    c.t += dt;
    if (c.swung < def.chops - 1 && c.t >= (c.swung + 1) * SWING) {
      c.swung++;
      this.player.swing();
    }
    if (c.hits < def.chops && c.t >= c.hits * SWING + HIT) {
      c.hits++;
      this.islands.chips(c.tree, this.player.position);
      haptic.impact(c.hits < def.chops ? 'light' : 'heavy');
      if (c.hits < def.chops) return;
      const r = this.store.chopTree(c.tree.isl.key, c.tree.idx, c.tree.kind);
      this.islands.fell(c.tree, this.player.position);
      if (r) this.hud.floatAt({ x: c.tree.pos.x, y: c.tree.pos.y + 1.6, z: c.tree.pos.z }, r.text, 'loot');
      this.chop = null;
      setTimeout(() => !this.chop && (this.player.axeOut = false), 450);
    }
  }

  private pickUp(it: IslandItem) {
    if (this.onShip || this.player.position.distanceTo(it.pos) > 2.2) return this.hud.hint('Can’t reach that from here', 'bad');
    const r = this.store.collectFind(it.isl.key, it.idx, it.find.id);
    this.islands.remove(it);
    if (!r) return;
    this.hud.floatAt({ x: it.pos.x, y: it.pos.y + 1.4, z: it.pos.z }, r.text, 'loot');
    haptic.impact(r.treasure ? 'medium' : 'light');
    if (r.pearl) this.hud.toast('A pearl! Rare gear is bought with these.', 'good');
    else if (it.find.id === 'bottle') {
      const sg = this.seaLife.spawnNear(this.voyage.pos);
      setTimeout(() => this.hud.toast(sg ? 'The note in the bottle tells of a sighting nearby — check your map!' : 'The note in the bottle is too faded to read.', 'info'), 900);
    } else if (r.treasure) this.hud.toast(`Found ${it.find.name}! Sell it from your Bag back home.`, 'good');
  }

  private onSighting(sg: Sighting) {
    const s = sg.species;
    const known = !!this.store.data.journal[s.id];
    this.hud.toast(known ? `A ${s.name} surfaced nearby — fish close to it!` : 'Something enormous surfaced nearby — follow the marker!', 'info');
    haptic.notify('warning');
    const d = this.store.data;
    const need = [(s.minRod ?? 0) > d.rod ? `Rod Lv ${s.minRod}` : '', (s.minLure ?? 0) > d.bait ? `Lure Lv ${s.minLure}` : ''].filter(Boolean);
    if (need.length) setTimeout(() => this.hud.toast(`…but you'll need ${need.join(' & ')} to hold it.`, 'bad'), 2600);
  }

  /** Per frame while sailing: the ship, the player on deck or ashore, the camera, map and markers. */
  private updateSea(dt: number) {
    const v = this.voyage;
    // sailing over a bank: point out what lies below, once a session
    const below = bankBelow(v.pos.x, v.pos.z);
    if (below && !this.spotted.has(below.key)) {
      this.spotted.add(below.key);
      this.hud.toast(`Something lies below: ${below.name}`, 'info');
    }
    // keys steer the ship at the helm, or walk the player (on an anchored deck, or ashore)
    const k = this.keys;
    let fx = 0, fz = 0;
    if (k.has('w') || k.has('arrowup')) fz -= 1;
    if (k.has('s') || k.has('arrowdown')) fz += 1;
    if (k.has('a') || k.has('arrowleft')) fx -= 1;
    if (k.has('d') || k.has('arrowright')) fx += 1;
    // the on-screen stick adds an analog push (its length is the throttle); keys stay full speed
    const stick = this.hud.stick;
    if (stick.active) (fx += stick.x), (fz += stick.y);
    const mag = Math.hypot(fx, fz);
    if (mag > 1) (fx /= mag), (fz /= mag);
    const cy = Math.cos(this.rig.yaw), sy = Math.sin(this.rig.yaw);
    const wx = fx * cy + fz * sy, wz = -fx * sy + fz * cy;
    const moving = !!(fx || fz) && !this.fishing.busy;
    if (moving && this.fishing.phase !== 'idle') this.fishing.reelIn();
    const steering = v.state === 'helm' && moving;
    v.steer.set(steering ? wx : 0, steering ? wz : 0);
    if (steering && !v.autopilot) this.takeHelm();
    if (v.state === 'anchored' && moving) {
      // into deck space: x along the keel, z across it
      const hx = Math.sin(v.heading), hz = Math.cos(v.heading);
      this.player.input.set(wx * hx + wz * hz, -wx * hz + wz * hx);
    } else this.player.input.set(v.state === 'ashore' && moving ? wx : 0, v.state === 'ashore' && moving ? wz : 0);

    v.update(dt);
    if (this.onShip) this.player.update(dt, v.walkable, () => DECK);
    else {
      this.player.update(dt, (x, z) => isLand(x, z, 0.12), (x, z) => Math.max(0.05, this.islands.groundAt(x, z) ?? islandGround(x, z)));
      const p = this.player.position;
      for (const it of this.islands.items) if (Math.hypot(it.pos.x - p.x, it.pos.z - p.z) < 1.0) this.pickUp(it);
      this.updateChop(dt);
    }
    const p = this.player.worldPos();
    this.rig.goal.set(p.x, p.y * 0.5, p.z);

    this.seaLife.sonar = this.store.data.ship.sonar;
    this.seaLife.update(dt, v.pos);
    this.seaSchool.update(dt);

    // chart islands as they come into view
    for (const isl of this.islands.nearest) {
      if (Math.hypot(isl.x - p.x, isl.z - p.z) < reach(isl) + 30 && this.store.chart(isl.key)) {
        this.hud.toast(`Land ho! ${isl.name} — tap it to sail over and go ashore.`, 'good');
      }
    }
    this.wallT -= dt;
    if (Math.hypot(v.pos.x, v.pos.z) > SEA_BOUND - 40 && this.wallT <= 0) {
      this.wallT = 8;
      this.hud.toast('The sea turns wild out here — no further.', 'bad');
    }

    // HUD: controls a few times a second, the map and markers every frame
    this.seaT -= dt;
    if (this.seaT <= 0) {
      this.seaT = 0.25;
      this.canAshore = v.state !== 'ashore' && v.speed < 1.5 && !!v.nearLand();
    }
    const off = Math.hypot(v.pos.x, v.pos.z);
    this.hud.sea({
      state: v.state,
      autopilot: v.autopilot,
      canAshore: this.canAshore,
      canDock: v.state !== 'ashore' && (v.distHome < 25 + v.layout.L || off < this.base.extent + 18 + v.layout.L),
      busy: this.fishing.busy,
      zone: seaZone(off),
      dist: v.distHome,
    });
    const charted = new Set(this.store.data.sea.charted);
    const range = sonarRange(this.store.data.ship.sonar);
    this.hud.drawMap({
      yaw: this.rig.yaw,
      me: { x: v.pos.x, z: v.pos.z, heading: v.heading },
      home: { x: v.home.x, z: v.home.z },
      range,
      bound: SEA_BOUND,
      islands: ISLANDS.filter((i) => charted.has(i.key) || Math.hypot(i.x - v.pos.x, i.z - v.pos.z) < range * 0.7).map((i) => ({ x: i.x, z: i.z, r: i.r, charted: charted.has(i.key) })),
      sightings: this.seaLife.list.filter((x) => !x.fade).map((x) => ({ x: x.x, z: x.z, color: '#e0455f' })),
      autopilot: v.autopilot,
    });
    const pins: Pin[] = [];
    const pin = (id: string, x: number, y: number, z: number, html: string, cls: string) => {
      const cam = this.rig.camera;
      const q = new THREE.Vector3(x, y, z);
      const behind = q.clone().applyMatrix4(cam.matrixWorldInverse).z > 0;
      q.project(cam);
      pins.push({ id, x: (q.x * 0.5 + 0.5) * this.app.clientWidth, y: (-q.y * 0.5 + 0.5) * this.app.clientHeight, behind, html, cls });
    };
    if (v.distHome > 40) pin('home', v.home.x, 3, v.home.z, `<i class="ic">${icon.home}</i>Home · ${Math.round(v.distHome)} m`, 'home');
    // a sighting's marker stays on the spot where it surfaced (where to fish), not on the creature
    // itself as it circles, and its distance only ticks over every 5 m
    for (const sg of this.seaLife.list) {
      if (sg.fade) continue;
      const known = !!this.store.data.journal[sg.species.id];
      const d = Math.hypot(sg.x - p.x, sg.z - p.z);
      pin(`sg-${sg.species.id}`, sg.x, 4, sg.z, `${known ? sg.species.name : '???'} · ${Math.max(5, Math.round(d / 5) * 5)} m`, 'legend');
    }
    this.hud.pins(pins);
  }

  // ------------------------------------------------------------------ frame
  private readKeys() {
    const k = this.keys;
    let fx = 0, fz = 0;
    if (k.has('w') || k.has('arrowup')) fz -= 1;
    if (k.has('s') || k.has('arrowdown')) fz += 1;
    if (k.has('a') || k.has('arrowleft')) fx -= 1;
    if (k.has('d') || k.has('arrowright')) fx += 1;
    // inside the Aquarium the on-screen stick walks you round too (on land you tap where to go)
    if (this.inside && this.hud.stick.active) (fx += this.hud.stick.x), (fz += this.hud.stick.y);
    // camera-relative: screen-right and screen-down on the ground plane
    const cy = Math.cos(this.rig.yaw), sy = Math.sin(this.rig.yaw);
    this.player.input.set(fx * cy + fz * sy, -fx * sy + fz * cy);
    if ((fx || fz) && this.mode === 'play' && !this.fishing.busy) this.stopFishing();
    if (this.fishing.busy) this.player.input.set(0, 0);
  }

  private runNets() {
    for (const s of this.store.data.structs) {
      if (s.type !== 'net') continue;
      const c = this.base.centerOf(s);
      const d = this.debris.nearest(c, 3 + s.level);
      if (d && d !== this.hauled) this.collect(d, true);
    }
  }

  // ------------------------------------------------------------------ the Aquarium, inside
  /** Walk in through the Aquarium's door: the hall is built fresh from the journal each visit. */
  private enterAquarium() {
    if (this.inside || this.mode !== 'play') return;
    this.stopFishing();
    this.player.stop();
    this.hud.closeSheet();
    this.hud.action(null);
    this.hud.hint('');
    const p = this.player.position;
    this.inside = { x: p.x, z: p.z, facing: this.player.facing };
    this.hall.build(this.store.data);
    this.hall.scene.add(this.player.group);
    p.copy(this.hall.spawn);
    this.player.face(Math.PI, true); // facing in, away from the door
    // a step forward so the doormat doesn't send you straight back out
    this.player.walk([this.hall.spawn.clone().setZ(this.hall.spawn.z - 1.6)]);
    this.rig.pitch = THREE.MathUtils.degToRad(42);
    this.rig.frame(p.clone(), 6.5, true);
    this.arranging = null;
    this.hud.setInside(true);
    const n = this.store.discovered;
    const hungry = this.store.hungry.length;
    if (!this.hall.tanks.length) this.hud.toast('No fish yet. Each species you catch gets its own tank here.', 'info');
    else this.hud.toast(hungry ? `${hungry} tank${hungry > 1 ? 's are' : ' is'} hungry · tap a tank to look closer` : `Your Aquarium, under the base · ${n} of ${SPECIES.length} species · tap a tank to look closer`, hungry ? 'info' : 'good');
    haptic.impact('light');
  }

  private leaveAquarium() {
    const back = this.inside;
    if (!back) return;
    this.inside = null;
    if (this.arranging !== null) this.arrange(false);
    this.player.stop();
    this.hud.closeSheet();
    this.hud.setInside(false);
    this.hud.setTags([]);
    this.scene.add(this.player.group, this.particles.points);
    this.player.position.set(back.x, DECK_Y, back.z);
    this.player.position.y = this.base.heightAt(back.x, back.z);
    this.player.face(back.facing + Math.PI, true); // turned round, out of the door
    this.unstuckPlayer();
    this.hall.dispose();
    this.setMode('play', true);
  }

  /** Start or stop arranging the tanks: tap a tank to pick it up, then tap the floor where it should go. */
  private arrange(on: boolean) {
    if (on && !this.hall.tanks.length && !this.hall.items.length) return this.hud.toast('Catch a fish first, then its tank can be moved.', 'info');
    this.arranging = on ? '' : null;
    if (on) this.player.stop();
    this.hall.arranging(on);
    this.hud.setArranging(on, false);
    this.hud.hint(on ? 'Tap a tank or item to pick it up' : '');
    // pull the camera back while arranging, so the whole floor shows
    this.rig.frame(this.player.position.clone(), on ? Math.max(9, this.hall.depth * 0.45) : 6.5);
    haptic.impact('light');
  }

  /** Arranging: pick up a tank or item ('' : nothing). */
  private pickPiece(key: string) {
    this.arranging = key;
    this.hall.arranging(true, key || null);
    this.hud.setArranging(true, key.startsWith('i:'));
    this.hud.hint(key ? `Tap the floor where the ${this.hall.nameOf(key)} should go` : 'Tap a tank or item to pick it up');
  }

  /** Build the hall again after its layout changed, keeping you where you stand. */
  private rebuildHall() {
    const me = this.player.position.clone();
    this.hall.build(this.store.data);
    this.hall.scene.add(this.player.group);
    if (!this.hall.walkable(me.x, me.z)) me.copy(this.hall.spawn).setZ(this.hall.spawn.z - 1.6);
    this.player.position.copy(me);
    if (this.arranging !== null) this.hall.arranging(true, this.arranging || null);
  }

  private onArrangeTap(x: number, y: number) {
    const hit = this.rig.pickObjects(x, y, this.hall.pickables);
    const key = hit && this.hall.pieceFromObject(hit.object);
    if (key) {
      this.pickPiece(this.arranging === key ? '' : key);
      haptic.impact('light');
      return;
    }
    const picked = this.arranging;
    if (!picked) return this.hud.toast('Tap a tank or item first, then the spot to move it to.', 'info');
    const p = this.rig.pick(x, y, 0);
    if (!p) return;
    const { c, r } = this.hall.spotAt(picked, p.x, p.z);
    if (!this.hall.canPlace(picked, c, r)) return this.hud.toast('It won’t fit there. Pick a clear spot.', 'bad');
    const pos = this.hall.positions();
    pos[picked] = [c, r];
    this.store.setTankPositions(pos);
    this.rebuildHall();
    this.pickPiece('');
    this.hud.hint('Moved. Tap another tank or item to move it, or Done');
    haptic.impact('medium');
  }

  private onHallTap(x: number, y: number) {
    if (this.arranging !== null) return this.onArrangeTap(x, y);
    const hit = this.rig.pickObjects(x, y, this.hall.pickables);
    const t = hit && this.hall.tankFromObject(hit.object);
    const item = !t && hit ? this.hall.items.find((k) => k.key === this.hall.pieceFromObject(hit.object)) : undefined;
    if (item) {
      // walk over to it and say what it is
      const path = this.hall.findPath(this.player.position, new THREE.Vector3(item.x, 0, item.z + item.hz + 0.6));
      if (path) this.player.walk(path, () => this.player.lookAt(item.x, item.z));
      return this.hud.toast(`${item.def.name} · ${item.def.info}`, 'info');
    }
    if (t) {
      const route = this.hall.approach(t, this.player.position);
      if (!route) return this.hud.toast('Can’t reach that tank.', 'bad');
      haptic.impact('light');
      this.player.walk(route.path, () => {
        this.player.lookAt(route.face.x, route.face.z);
        this.hud.openSheet('tank', { id: t.key });
      });
      return;
    }
    const p = this.rig.pick(x, y, 0);
    if (!p) return;
    const path = this.hall.findPath(this.player.position, p);
    if (path) this.player.walk(path);
  }

  /** A little shower of pellets into a tank that was just fed. */
  private feedFx(speciesId: string) {
    const t = this.inside && this.hall.tankOf(speciesId);
    if (!t) return;
    for (let i = 0; i < 12; i++) this.particles.emit({ x: t.x + (Math.random() - 0.5) * 0.9, y: 2.2, z: t.z + (Math.random() - 0.5) * 0.9, vy: -0.6, life: 1.1, size: 0.07, color: '#c98a4b', alpha: 0.95 });
  }

  /** One frame inside the hall (the store tick and autosave already ran in frame()). */
  private hallFrame(dt: number) {
    if (this.particles.points.parent !== this.hall.scene) this.hall.scene.add(this.particles.points);
    this.readKeys();
    this.daylight.tick(dt);
    this.hall.setOutside(this.daylight.look);
    this.player.update(dt, this.hall.walkable, this.hall.heightAt);
    const p = this.player.position;
    this.rig.goal.set(p.x, 0.6, p.z);
    this.rig.update(dt);
    this.hall.update(dt, this.rig.camera, this.store.data.tanks);
    this.particles.update(dt);
    this.hud.setTags(this.hall.tags(p, this.store.data.tanks));
    if (this.hud.sheetOpen === 'tank' || this.hud.sheetOpen === 'feed') {
      this.sheetT += dt;
      if (this.sheetT > 1) (this.sheetT = 0), this.hud.refresh();
    }
    const tmp = { x: 0, y: 0, visible: false };
    const v = new THREE.Vector3();
    this.hud.frame(dt, (q) => this.rig.project(v.set(q.x, q.y, q.z), tmp));
    this.renderer.render(this.hall.scene, this.rig.camera);
    if (this.hall.atDoor(p) && !this.player.moving) this.leaveAquarium();
    else if (this.hall.atDoor(p) && this.player.input.lengthSq() > 0 && this.player.input.y > 0) this.leaveAquarium();
  }

  private frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    this.elapsed += dt;
    const t = this.elapsed;

    this.store.tick(dt);
    this.saveTimer += dt;
    if ((this.dirty && this.saveTimer > 1.5) || this.saveTimer > 20) this.persist();

    if (this.inside) return this.hallFrame(dt);
    if (this.mode === 'sail') this.updateSea(dt);
    else {
      if (this.mode === 'play') this.readKeys();
      this.player.update(dt, this.base.walkable, this.base.heightAt);
      if (this.mode === 'play') this.rig.goal.set(this.player.position.x, this.player.position.y - DECK_Y * 0.3, this.player.position.z);
    }
    this.rig.update(dt);

    const span = Math.max(20, this.rig.dist * 0.8);
    const cam = this.sun.shadow.camera;
    if (cam.right !== span) {
      cam.left = cam.bottom = -span;
      cam.right = cam.top = span;
      cam.updateProjectionMatrix();
    }
    this.sun.target.position.copy(this.rig.target);
    this.sun.position.copy(this.rig.target).addScaledVector(this.daylight.lightDir, 80);
    this.daylight.update(dt, this.rig.camera, this.player.worldPos(), t);
    this.base.setLight(this.daylight.lightDir, this.daylight.shadowStrength);
    const fog = this.scene.fog as THREE.Fog;
    // the open sea gets a longer view, so islands loom out of the haze before you reach them
    fog.near = this.rig.dist * (this.mode === 'sail' ? 1.8 : 1.4);
    fog.far = this.rig.dist * (this.mode === 'sail' ? 5.5 : 4.2);

    this.sheetT += dt;
    // sheets with a live progress bar (smelting, curing, boat trips) need a periodic redraw
    const ticking = this.hud.sheetOpen === 'smelter' || this.hud.sheetOpen === 'smoke' || this.hud.sheetOpen === 'shop' || this.hud.sheetOpen === 'boathouse';
    if (this.sheetT > 0.5 && ticking) (this.sheetT = 0), this.hud.refresh();
    this.islands.update(dt, this.rig.target);
    this.banks.update(this.rig.target);
    this.abyss.position.set(Math.round(this.rig.target.x), this.abyss.position.y, Math.round(this.rig.target.z));
    this.water.update(t, this.rig.target, this.islands.nearest, this.banks.nearest);
    this.school.update(dt);
    this.residents.update(dt);
    this.applyPerks();
    this.fishing.update(dt);
    this.hud.focus(this.fishing.phase !== 'idle');
    this.debris.update(dt, t);
    this.runNets();
    this.base.update(dt, t);
    this.boats.update(dt, t);
    this.dragons.update(dt);
    this.birds.update(t);
    this.particles.update(dt);
    this.ripples.update(dt);
    const tmp = { x: 0, y: 0, visible: false };
    const v = new THREE.Vector3();
    this.hud.frame(dt, (p) => this.rig.project(v.set(p.x, p.y, p.z), tmp));

    this.renderer.render(this.scene, this.rig.camera);
  }
}
