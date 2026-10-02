// Composition root: renderer, world, systems, UI, persistence and the frame loop.

import * as THREE from 'three';
import { Base } from '../city/Base';
import { Birds, Boats } from '../city/Boats';
import { DebrisField, Drift } from '../city/Debris';
import { CROP_BY_ID, GearKind, Mat, STRUCTS, StructType } from '../data/content';
import { DECK_Y, DOCK_Y, TILE, tileAt } from '../data/grid';
import { FishSchool } from '../fishing/FishSchool';
import { DragonSea } from '../fishing/Serpent';
import { Fishing } from '../fishing/Fishing';
import { Player } from '../player/Player';
import { loadCustomAvatar } from '../player/Vrm';
import { createSaveService } from '../state/SaveService';
import { Store, Structure, defaultSave } from '../state/Store';
import { haptic } from '../telegram';
import { Hud, Mode, SheetKind } from '../ui/Hud';
import { Particles, Ripples } from '../world/Effects';
import { createDepthTexture, createRocks, createTerrain } from '../world/Terrain';
import { Water } from '../world/Water';
import { CameraRig } from './CameraRig';
import { Input } from './Input';

const SUN_DIR = new THREE.Vector3(-0.6, 1, -0.25).normalize();
const HORIZON = '#cde6e0';
/** Store tip bit: the how-to-play sheet has been shown once (2 and 4 are taken). */
const TIP_HELP = 8;

function skyTexture() {
  const cv = document.createElement('canvas');
  cv.width = 2;
  cv.height = 256;
  const g = cv.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#86c3c8');
  grad.addColorStop(0.55, '#b9dcd8');
  grad.addColorStop(1, HORIZON);
  g.fillStyle = grad;
  g.fillRect(0, 0, 2, 256);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Game {
  private renderer!: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private rig = new CameraRig();
  private sun!: THREE.DirectionalLight;
  private store!: Store;
  private hud!: Hud;
  private water!: Water;
  private particles = new Particles();
  private ripples = new Ripples();
  private school!: FishSchool;
  private player = new Player();
  private fishing!: Fishing;
  private base!: Base;
  private debris!: DebrisField;
  private boats!: Boats;
  private dragons!: DragonSea;
  private birds = new Birds();
  private mode: Mode = 'play';
  private save = createSaveService();
  private saveTimer = 0;
  private dirty = false;
  private clock = new THREE.Clock();
  private elapsed = 0;
  private hauled: Drift | null = null;
  private keys = new Set<string>();
  private sheetT = 0;

  constructor(private app: HTMLElement) {}

  async start() {
    const data = (await this.save.load()) ?? defaultSave();
    this.store = new Store(data);
    const offline = this.store.applyOffline();

    this.initRenderer();
    this.buildWorld();
    this.initUi();
    this.player.setHat(this.store.hatWorn);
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
      if (e.kind === 'metal') this.hud.floatAt({ x: c.x, y: c.y + 2, z: c.z }, '+1 metal', 'loot');
      else if (e.kind === 'smoked') this.hud.floatAt({ x: c.x, y: c.y + 2.4, z: c.z }, e.text, 'loot');
      else for (let i = 0; i < 14; i++) this.particles.emit({ x: c.x + (Math.random() - 0.5), y: c.y + 1.3, z: c.z + (Math.random() - 0.5), vx: (Math.random() - 0.5) * 2, vy: 1.5, vz: (Math.random() - 0.5) * 2, grav: 9, life: 0.6, size: 0.1, color: '#7cc8ef', alpha: 0.9 });
    };
    this.store.onChange(() => {
      this.dirty = true;
      this.player.setHat(this.store.hatWorn);
      this.hud.refresh();
      this.base.sync();
      this.boats.sync();
      this.unstuckPlayer();
    });

    this.onResize();
    // Telegram resizes the viewport by changing --tg-viewport-stable-height (expand animation,
    // keyboard), which moves #app without always firing a window resize — so watch the element.
    new ResizeObserver(() => this.onResize()).observe(this.app);
    window.addEventListener('resize', () => this.onResize());
    document.addEventListener('visibilitychange', () => document.hidden && this.persist());
    window.addEventListener('pagehide', () => this.persist());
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
    s.background = skyTexture();
    s.fog = new THREE.Fog(HORIZON, 40, 140);
    s.add(new THREE.HemisphereLight('#e6fbff', '#9fc9c0', 1.6));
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

    s.add(createTerrain(), createRocks());
    this.water = new Water(createDepthTexture(), SUN_DIR);
    s.add(this.water.mesh);

    this.base = new Base(this.store, this.particles);
    s.add(this.base.group);
    this.player.position.set(this.store.data.player.x, DECK_Y, this.store.data.player.z);
    if (!this.base.walkable(this.player.position.x, this.player.position.z)) this.player.position.set(TILE / 2, DECK_Y, TILE);
    this.player.position.y = this.base.heightAt(this.player.position.x, this.player.position.z);
    s.add(this.player.group);
    this.school = new FishSchool(48, () => this.base.fishAnchors);
    s.add(this.school.mesh);
    this.debris = new DebrisField(() => this.base.extent);
    s.add(this.debris.group);
    this.boats = new Boats(this.store, this.particles, () => this.base.extent);
    s.add(this.boats.group);
    s.add(this.birds.group, this.particles.points, this.ripples.group);
    this.dragons = new DragonSea(s, this.particles, this.ripples, () => this.store.hasShrine);
    this.dragons.onAppear = (_id, name) => this.hud.toast(`A ${name} is circling far offshore…`, 'info');
  }

  private initUi() {
    this.hud = new Hud(this.app, this.store, {
      mode: (m) => this.setMode(m),
      act: (a, arg) => this.onAct(a, arg),
      actionDown: () => this.fishing.actionDown(),
      actionUp: () => this.fishing.pointerUp(),
      closed: (k: SheetKind) => k !== 'shop' && k !== 'bag' && k !== 'journal' && this.base.select(null),
    });
    this.fishing = new Fishing(this.scene, this.store, this.player, this.school, this.particles, this.ripples, {
      hint: (t, tone) => this.hud.hint(t, tone),
      action: (l) => this.hud.action(l),
      fight: (v) => this.hud.fight(v),
      caught: (info) => {
        const res = this.store.addCatch(info.species.id, info.size, info.value);
        this.hud.showCatch(info, res);
        if (res.hatUnlocked) setTimeout(() => this.hud.toast(`New hat unlocked: ${res.hatUnlocked}! (Bag → Hats)`, 'good'), 1200);
        if (!res.kept) haptic.notify('warning');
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
    }, this.rig.camera, (x, z) => this.base.isSolid(x, z), this.dragons);

    new Input(this.renderer.domElement, {
      down: () => this.mode === 'play' && this.fishing.pointerDown(),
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
    if (m === this.mode && !snap) return;
    if (this.fishing.busy && m !== 'play') {
      this.hud.toast('Finish reeling first!');
      return;
    }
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
    if (this.mode === 'build') return this.onBuildTap(x, y);
    if (!['idle', 'waiting', 'nibble'].includes(this.fishing.phase)) return;
    const hit = this.rig.pickObjects(x, y, [...this.base.pickables, this.base.group]);
    const s = hit && this.base.structFromObject(hit.object);
    if (s) return this.interact(s);
    if (hit && this.base.zoneAt(hit.point.x, hit.point.z) && Math.abs(hit.point.y - this.base.heightAt(hit.point.x, hit.point.z)) < 0.6) return this.walkTo(hit.point);
    const w = this.rig.pick(x, y, 0);
    if (!w) return;
    const d = this.debris.nearest(w, 2.4 + this.store.hookTier.reach);
    this.fishToward(d ? d.pos.clone() : w, d);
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
          this.hud.toast(`Watered · ${Math.round(s.crop!.growth * 100)}% grown`, 'good');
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
        return this.hud.openSheet('journal');
      case 'shrine':
        return this.hud.toast('The shrine stirs the deep. Dragons want a Lv 7+ rod and lure, in deep water far offshore.');
      case 'boathouse':
        return this.hud.openSheet('shop');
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

  private persist() {
    this.store.data.seen = Date.now();
    this.store.data.player = { x: this.player.position.x, z: this.player.position.z };
    this.save.save(this.store.data);
    this.dirty = false;
    this.saveTimer = 0;
  }

  // ------------------------------------------------------------------ frame
  private readKeys() {
    const k = this.keys;
    let fx = 0, fz = 0;
    if (k.has('w') || k.has('arrowup')) fz -= 1;
    if (k.has('s') || k.has('arrowdown')) fz += 1;
    if (k.has('a') || k.has('arrowleft')) fx -= 1;
    if (k.has('d') || k.has('arrowright')) fx += 1;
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

  private frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    this.elapsed += dt;
    const t = this.elapsed;

    this.store.tick(dt);
    this.saveTimer += dt;
    if ((this.dirty && this.saveTimer > 3) || this.saveTimer > 20) this.persist();

    if (this.mode === 'play') this.readKeys();
    this.player.update(dt, this.base.walkable, this.base.heightAt);
    if (this.mode === 'play') this.rig.goal.set(this.player.position.x, this.player.position.y - DECK_Y * 0.3, this.player.position.z);
    this.rig.update(dt);

    const span = Math.max(20, this.rig.dist * 0.8);
    const cam = this.sun.shadow.camera;
    if (cam.right !== span) {
      cam.left = cam.bottom = -span;
      cam.right = cam.top = span;
      cam.updateProjectionMatrix();
    }
    this.sun.target.position.copy(this.rig.target);
    this.sun.position.copy(this.rig.target).addScaledVector(SUN_DIR, 80);
    const fog = this.scene.fog as THREE.Fog;
    fog.near = this.rig.dist * 1.4;
    fog.far = this.rig.dist * 4.2;

    this.sheetT += dt;
    // sheets with a live progress bar (smelting, curing, boat trips) need a periodic redraw
    const ticking = this.hud.sheetOpen === 'smelter' || this.hud.sheetOpen === 'smoke' || this.hud.sheetOpen === 'shop';
    if (this.sheetT > 0.5 && ticking) (this.sheetT = 0), this.hud.refresh();
    this.water.update(t);
    this.school.update(dt);
    this.fishing.update(dt);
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
