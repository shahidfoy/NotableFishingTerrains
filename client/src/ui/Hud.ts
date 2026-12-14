// DOM overlay: resources, mode bar, contextual hint + action button, fight meter, bottom sheets
// (shop / tackle / bag / journal / build / structure / seeds / smelter / smokehouse / dock),
// catch card, toasts, floaters.

import {
  BOAT_COLORS, BOAT_MAX_LEVEL, BOAT_NAMES, CROPS, CROP_BY_ID, Cost, FINDS, FIND_BY_ID, GEAR, GearKind, HOOKS, KIND_NAME, KIND_ORDER,
  FEED_SECONDS, FEED_TOPUP, LURES, PALETTES, feederReserve, foodOf, RARITY_COLOR, REELS, RODS, ROPE_RECIPE, SMELT_COST, SMELT_SECONDS, SPECIES, SPECIES_BY_ID, STRUCTS,
  STRUCT_ORDER, Species, boatCost, boatTripSeconds, boatUpgradeCost, scaleCost, smokeBatch, smokeMult, smokeSeconds, upgradeCost,
} from '../data/content';
import { ACHIEVEMENTS } from '../data/achievements';
import { MAX_DOCK_TILES, dockBoatBonus as dockBoatOf, dockLuck as dockLuckOf } from '../data/grid';
import { GRAM_ITEMS, type GramItem } from '../data/gram';
import { HAT_BY_ID, HATS, HatDef } from '../data/hats';
import { ROD_SKIN_BY_ID } from '../data/rodSkins';
import { RESIDENTS } from '../data/residents';
import { ENGINES, HOLDS, HULLS, SHIP_STYLES, SONARS, STYLE_SLOTS, ShipPart, holdSlots, sonarRange } from '../data/ships';
import type { Product } from '@tamamo/sdk';
import type { CatchInfo, FightView } from '../fishing/Fishing';
import { AccountView, GramShop, RewardsView, ShopProduct, ShopStage } from '../shop/GramShop';
import { Store } from '../state/Store';
import { fedFor } from '../city/AquariumHall';
import { DECOR, DECOR_SLOT_NAME, DecorSlot, SHARED_MAX, SPACE, TANK_SIZE, TANK_SIZE_NAME, TankSize, sharedSize } from '../data/decor';
import { HALL_ITEMS } from '../data/hallItems';
import { backButton } from '../telegram';
import { speciesArt } from './fishArt';
import { icon } from './icons';
import { Joystick } from './Joystick';

export type Mode = 'play' | 'build' | 'sail';
export type SheetKind = 'shop' | 'bag' | 'journal' | 'tile' | 'expand' | 'struct' | 'bed' | 'craft' | 'smelter' | 'tackle' | 'smoke' | 'help' | 'hats' | 'boathouse' | 'crew' | 'tank' | 'feed' | 'decor' | 'combine' | 'hallitems';

/** What the sea controls show while sailing. */
export interface SeaView {
  state: 'helm' | 'anchored' | 'ashore';
  autopilot: boolean;
  canAshore: boolean;
  canDock: boolean;
  /** Reeling something in: the controls step aside. */
  busy: boolean;
  zone: string;
  dist: number;
}
/** Everything the minimap draws, in world metres around the boat. */
export interface SeaMap {
  yaw: number;
  me: { x: number; z: number; heading: number };
  home: { x: number; z: number };
  range: number;
  bound: number;
  islands: { x: number; z: number; r: number; charted: boolean }[];
  sightings: { x: number; z: number; color: string }[];
  autopilot: boolean;
}
/** A screen marker that clamps to the edge (with an arrow) when its target is off screen. */
/** A screen marker for a world point: `x, y` is where it projects, `behind` when it is behind the camera. */
export interface Pin { id: string; x: number; y: number; behind: boolean; html: string; cls: string }

export interface HudHandlers {
  mode(m: Mode): void;
  act(action: string, arg?: string): void;
  actionDown(): void;
  actionUp(): void;
  closed(kind: SheetKind): void;
}

const fmt = (n: number) => (n >= 10000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k` : Math.floor(n).toLocaleString());
const h = (html: string) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
};
const ICON_OF: Record<string, string> = {
  coins: icon.coin, wood: icon.wood, scrap: icon.scrap, rope: icon.rope, fiber: icon.fiber,
  metal: icon.metal, pearl: icon.pearl, scale: icon.scale,
};
const GEAR_ICON: Record<GearKind, string> = { rod: icon.rod, reel: icon.reel, lure: icon.lure, hook: icon.anvil };
/** For text that comes from outside the game (Tamamo product names and descriptions). */
/** The daily reward pop-up: the UTC day it last showed, and "don't remind me" (sign-in invitation only). */
const RPOP_DAY = 'nft_reward_pop_day';
const RPOP_NEVER = 'nft_reward_pop_never';
const utcDay = () => new Date().toISOString().slice(0, 10);
/** Read, or with a value write, localStorage; private modes and sandboxes may refuse it. */
function localValue(key: string, value?: string): string | null {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** GRAM-shop hats only exist where the shop does: hidden in builds without one, and in Telegram unless it sells there. */
const hatShown = (hat: HatDef, owned: string[]) => !hat.gram || GramShop.available || owned.includes(hat.id);
/** A shop price as Tamamo set it: "3 GRAM", or "$1.00" for an item priced in USD (paid in GRAM at the day's rate). */
const gramPrice = (p: Product) => {
  if (p.pricing !== 'fiat' || !p.fiatPrice || !p.fiatCurrency) return `${p.priceGram} GRAM`;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: p.fiatCurrency }).format(Number(p.fiatPrice));
  } catch {
    return `${p.fiatPrice} ${p.fiatCurrency}`;
  }
};
/**
 * Make `el`'s children match `html`, replacing only the top-level children that differ. Unchanged
 * rows (and the scroll position, and a button mid-press) are left alone.
 */
function patchChildren(el: HTMLElement, html: string) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const next = Array.from(tpl.content.childNodes).filter((n) => n.nodeType !== Node.TEXT_NODE || n.textContent!.trim());
  const now = Array.from(el.childNodes);
  next.forEach((node, i) => {
    const old = now[i];
    if (!old) el.appendChild(node);
    else if (!old.isEqualNode(node)) el.replaceChild(node, old);
  });
  for (let i = next.length; i < now.length; i++) now[i].remove();
}
/** A decimal token amount ("12.5") in base units, to compare with a balance. Never floating point. */
const units = (decimal: string, decimals: number) => {
  const [whole, frac = ''] = decimal.replace(/[^0-9.]/g, '').split('.');
  return BigInt((whole || '0') + frac.padEnd(decimals, '0').slice(0, decimals));
};

/** "4250000" -> "4,250,000": token prices run into the millions. Works on the decimal string, so no rounding. */
const groupDigits = (decimal: string) => {
  const [whole, frac] = decimal.split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac ? `.${frac}` : '');
};
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
/** Every species has its own illustration (see fishArt.ts). */
const art = (s: Species) => speciesArt(s);

/** What a species still needs before it will show up on your line. */
function requirement(s: Species) {
  return [
    `${s.minDepth}m deep`,
    s.island ? 'island lagoons, by boat' : s.sea ? `by boat, ${s.minOff ?? 0}m out` : s.reef ? 'reef water' : s.minOff ? `${s.minOff}m offshore` : '',
    s.minRod ? `Rod Lv ${s.minRod}` : '',
    s.minLure ? `Lure Lv ${s.minLure}` : '',
    s.shrine ? 'Dragon Shrine' : '',
    s.night ? 'only at night' : '',
  ].filter(Boolean).join(' · ');
}

/**
 * Writes HTML only when it differs from what this function last wrote there. Compared with the
 * string written, never with innerHTML: the browser reads markup back in its own spelling (an SVG's
 * <circle/> comes back as <circle></circle>), so that comparison never matched and every redraw
 * rebuilt the element - replaying the daily reward card's slide-up animation twice a second.
 */
const written = new WeakMap<Element, string>();
function setHtml(el: Element, html: string) {
  if (written.get(el) === html) return;
  el.innerHTML = html;
  written.set(el, html);
}

export class Hud {
  /** Analog steering stick, shown while sailing. */
  readonly stick = new Joystick();
  private el: HTMLElement;
  private q = (s: string) => this.el.querySelector(s) as HTMLElement;
  private hintEl: HTMLElement;
  private actionBtn: HTMLButtonElement;
  private fightEl: HTMLElement;
  private sheet: HTMLElement;
  private toastEl: HTMLElement;
  private floatLayer: HTMLElement;
  private open: SheetKind | null = null;
  private shopTab: 'gear' | 'seeds' | 'boats' | 'dock' | 'hats' | 'gram' = 'gear';
  private shipTab: 'ship' | 'style' | 'fleet' = 'ship';
  /** Sheet context: the tapped tile or structure. */
  ctx: { i?: number; j?: number; id?: string; dock?: boolean } = {};
  mode: Mode = 'play';

  constructor(app: HTMLElement, private store: Store, private hd: HudHandlers, private gram: GramShop | null = null) {
    this.el = h(`<div class="hud">
      <div class="topbar">
        <div class="stack">
          <div class="pill coins"><i class="ic">${icon.coin}</i><b data-coins>0</b><small data-income></small></div>
          <div class="pill mats">
            <span><i class="ic">${icon.wood}</i><b data-wood>0</b></span>
            <span><i class="ic">${icon.fiber}</i><b data-fiber>0</b></span>
            <span><i class="ic">${icon.scrap}</i><b data-scrap>0</b></span>
            <span><i class="ic">${icon.rope}</i><b data-rope>0</b></span>
            <span data-metalwrap><i class="ic">${icon.metal}</i><b data-metal>0</b></span>
            <span data-pearlwrap><i class="ic">${icon.pearl}</i><b data-pearl>0</b></span>
            <span data-scalewrap><i class="ic">${icon.scale}</i><b data-scale>0</b></span>
            <span data-waterwrap><i class="ic">${icon.water}</i><b data-water>0</b></span>
            <span data-tonfishwrap class="tonfish hidden" data-act="gramShop" title="TONFISH earned: tap to claim, spend or withdraw"><i class="ic">${icon.tonfish}</i><b data-tonfish>0</b></span>
          </div>
        </div>
        <button class="pill cooler" data-act="open" data-arg="bag"><i class="ic">${icon.cooler}</i><b data-cooler>0</b></button>
      </div>
      <div class="fight hidden">
        <div class="meter"><span>Tension</span><div class="bar"><i data-tension></i></div></div>
        <div class="meter"><span>Distance</span><div class="bar dist"><i data-progress></i><em data-fishicon>${icon.fish('#3a3024')}</em></div></div>
      </div>
      <div class="sidebtns">
        <button class="roundbtn" data-act="camRotate" aria-label="Rotate camera 90°"><i class="ic">${icon.rotate}</i></button>
        <button class="roundbtn" data-act="open" data-arg="help" aria-label="How to play"><b>?</b></button>
        <button class="roundbtn savebtn" data-act="saveNow" aria-label="Save game"><i class="ic">${icon.save}</i></button>
      </div>
      <div class="floaters"></div>
      <div class="pins"></div>
      <div class="seamap hidden"><canvas width="224" height="224"></canvas><div class="seaname"><b data-zone></b><small data-home></small></div></div>
      <div class="stickslot"></div>
      <div class="curtain hidden"></div>
      <div class="bottom">
        <div class="hintrow"><div class="hint"></div><button class="actionbtn hidden"></button></div>
        <div class="seabar hidden">
          <button class="seabtn" data-act="anchor"><i class="ic">${icon.anchor}</i><span data-anchorlbl>Drop anchor</span></button>
          <button class="seabtn" data-act="ashore"><i class="ic">${icon.island}</i><span>Go ashore</span></button>
          <button class="seabtn" data-act="board"><i class="ic">${icon.boat}</i><span>Back aboard</span></button>
          <button class="seabtn" data-act="dock"><i class="ic">${icon.home}</i><span>Dock</span></button>
          <button class="seabtn auto" data-act="autopilot"><i class="ic">${icon.compass}</i><span data-autolbl>Autopilot home</span></button>
        </div>
        <div class="hallbar hidden">
          <button class="seabtn" data-act="leaveAquarium"><i class="ic">${icon.home}</i><span>Leave</span></button>
          <button class="seabtn" data-act="arrangeTanks"><i class="ic">${icon.hammer}</i><span data-arrangelbl>Arrange</span></button>
          <button class="seabtn arrangeonly" data-act="open" data-arg="hallitems"><i class="ic">${icon.shop}</i><span>Add items</span></button>
          <button class="seabtn putaway hidden" data-act="putAway"><i class="ic">${icon.bag}</i><span>Put away</span></button>
          <button class="seabtn feedonly" data-act="open" data-arg="feed"><i class="ic">${icon.crop('#f08a2c')}</i><span>Fish food <b data-food>0</b></span></button>
          <button class="seabtn auto feedonly" data-act="feedAll"><i class="ic">${icon.fish('#e0705a')}</i><span>Feed hungry <b data-hungry>0</b></span></button>
        </div>
        <nav class="modes">
          <button class="landonly" data-mode="play"><i class="ic">${icon.rod}</i><span>Play</span></button>
          <button class="landonly" data-mode="build"><i class="ic">${icon.hammer}</i><span>Build</span></button>
          <button class="sailmode hidden" data-mode="sail"><i class="ic">${icon.boat}</i><span>Sail</span></button>
          <button class="landonly" data-act="open" data-arg="craft"><i class="ic">${icon.anvil}</i><span>Craft</span></button>
          <button class="landonly" data-act="open" data-arg="shop"><i class="ic">${icon.shop}</i><span>Shop</span></button>
          <button data-act="open" data-arg="bag"><i class="ic">${icon.bag}</i><span>Bag</span></button>
          <button data-act="open" data-arg="journal"><i class="ic">${icon.book}</i><span>Journal</span></button>
        </nav>
      </div>
      <div class="sheet hidden"><div class="sheet-inner"></div></div>
      <div class="rpop hidden"></div>
      <div class="toast hidden"></div>
    </div>`);
    app.appendChild(this.el);
    this.hintEl = this.q('.hint');
    this.actionBtn = this.q('.actionbtn') as HTMLButtonElement;
    this.fightEl = this.q('.fight');
    this.sheet = this.q('.sheet');
    this.toastEl = this.q('.toast');
    this.rpopEl = this.q('.rpop');
    this.startedAt = Date.now();
    // refresh runs on game events, which a quiet scene may not have: look for a due reward pop-up now and then too
    const look = setInterval(() => (this.rpopShown ? clearInterval(look) : this.rpop || this.rewardPop()), 2000);
    this.q('.stickslot').append(this.stick.el);
    this.floatLayer = this.q('.floaters');
    // Fight meter / toasts sit just below the top bar, whose height varies (resources wrap on narrow phones).
    const topbar = this.q('.topbar');
    new ResizeObserver(() => this.el.style.setProperty('--topbar-h', `${topbar.offsetHeight}px`)).observe(topbar);

    this.el.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest('[data-act],[data-mode]') as HTMLElement | null;
      if (!t) return;
      if (t.dataset.mode) return this.hd.mode(t.dataset.mode as Mode);
      const act = t.dataset.act!, arg = t.dataset.arg;
      if (act === 'open') return this.openSheet(arg as SheetKind);
      if (act === 'close') return this.closeSheet();
      if (act === 'shiptab') {
        this.shipTab = arg as typeof this.shipTab;
        return this.renderSheet();
      }
      if (act === 'tab') {
        this.shopTab = arg as typeof this.shopTab;
        if (this.shopTab === 'gram') this.gram?.open();
        return this.renderSheet();
      }
      if (act === 'gramShop') {
        this.shopTab = 'gram';
        this.gram?.open();
        return this.openSheet('shop');
      }
      if (act === 'rpopClose') return this.closeRewardPop(arg === 'never');
      if (act === 'rpopSignIn') {
        // sign-in shows its code and progress in the shop, so take the player there
        this.closeRewardPop(false);
        this.shopTab = 'gram';
        this.gram?.open();
        this.openSheet('shop');
        return this.hd.act('gramSignIn', undefined);
      }
      if (act === 'rpopShop') {
        this.closeRewardPop(false);
        this.shopTab = 'gram';
        this.gram?.open();
        return this.openSheet('shop');
      }
      this.hd.act(act, arg);
    });
    this.sheet.addEventListener('pointerdown', (e) => {
      if (e.target === this.sheet) this.closeSheet();
    });
    const down = (e: Event) => {
      e.preventDefault();
      this.actionBtn.classList.add('pressed');
      this.hd.actionDown();
    };
    const up = () => {
      this.actionBtn.classList.remove('pressed');
      this.hd.actionUp();
    };
    this.actionBtn.addEventListener('pointerdown', down);
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) this.actionBtn.addEventListener(ev, up);
    this.refresh();
  }

  // ------------------------------------------------------------ status
  refresh() {
    const d = this.store.data;
    this.q('[data-coins]').textContent = fmt(d.coins);
    const pending = this.store.pendingValue;
    const rate = this.store.income;
    this.q('[data-income]').textContent = [rate > 0 ? `+${rate.toFixed(1)}/s` : '', pending >= 1 ? `+${fmt(pending)} to sell` : ''].filter(Boolean).join(' · ');
    this.q('[data-wood]').textContent = String(d.mats.wood);
    this.q('[data-fiber]').textContent = String(d.mats.fiber);
    this.q('[data-metal]').textContent = String(d.mats.metal);
    this.q('[data-metalwrap]').classList.toggle('hidden', !d.mats.metal && !this.store.has('smelter'));
    this.q('[data-pearl]').textContent = String(d.mats.pearl);
    this.q('[data-pearlwrap]').classList.toggle('hidden', !d.mats.pearl);
    this.q('[data-scale]').textContent = String(d.mats.scale);
    this.q('[data-scalewrap]').classList.toggle('hidden', !d.mats.scale);
    this.q('[data-scrap]').textContent = String(d.mats.scrap);
    this.q('[data-rope]').textContent = String(d.mats.rope);
    this.q('[data-water]').textContent = `${d.water}/${this.store.waterCap}`;
    this.q('[data-waterwrap]').classList.toggle('hidden', this.store.waterCap === 0);
    // earned $TONFISH, for players who can earn it (Telegram, with rewards on); tapping opens the GRAM shop
    const earned = this.gram?.view.rewards;
    const tonfish = earned?.eligible && earned.balance ? earned.balance.display : null;
    this.q('[data-tonfishwrap]').classList.toggle('hidden', tonfish === null);
    // shown only: Number() is fine for a label, never for amounts (those stay strings and BigInt)
    if (tonfish !== null) this.q('[data-tonfish]').textContent = fmt(Number(tonfish));
    this.q('[data-cooler]').textContent = `${d.cooler.length}/${this.store.coolerCap}`;
    this.q('.pill.cooler').classList.toggle('full', d.cooler.length >= this.store.coolerCap);
    this.q('.sailmode').classList.toggle('hidden', !this.store.has('boathouse') && this.mode !== 'sail');
    this.q('[data-food]').textContent = fmt(d.food);
    const want = this.store.wantsFood.length;
    this.q('[data-hungry]').textContent = String(want);
    this.q('[data-act="feedAll"]').classList.toggle('on', this.store.hungry.length > 0);
    if (this.open) this.renderSheet();
    this.rewardPop();
  }

  // ------------------------------------------------------------ daily reward pop-up
  private rpopEl!: HTMLElement;
  private startedAt = 0;
  /** What the pop-up is showing, or null while closed. Claim stays open to show how it went. */
  private rpop: 'claim' | 'signin' | null = null;
  /**
   * It showed in this session. localStorage alone is not enough: some Telegram webviews refuse or
   * forget it, and then the "shown today" check never matched and the pop-up came back every two
   * seconds after each close. Once per session holds whatever storage does.
   */
  private rpopShown = false;

  /**
   * Tells players rewards exist, since the shop's GRAM tab is easy to miss: once a day, a few
   * seconds after launch, never over a sheet or a fight. A Telegram player who has not checked in
   * today can claim right here; a signed-out browser player is invited to sign in (and can say
   * "don't remind me"). Called from refresh, so it also redraws while open.
   */
  private rewardPop() {
    const r = this.gram?.view.rewards;
    if (this.rpop) return this.renderRewardPop();
    if (this.rpopShown) return;
    if (!r || this.open || this.focused || this.mode === 'sail') return;
    const kind = r.eligible ? (!r.checkedInToday && r.nextReward ? 'claim' : null)
      : r.signIn && !localValue(RPOP_NEVER) ? 'signin' : null;
    if (!kind || localValue(RPOP_DAY) === utcDay()) return;
    // let the scene, the save and any welcome-back toast land first; refresh runs often enough to come back
    if (Date.now() - this.startedAt < 6000) return;
    this.rpop = kind;
    this.rpopShown = true;
    localValue(RPOP_DAY, utcDay());
    this.rpopEl.classList.remove('hidden');
    this.renderRewardPop();
  }

  private renderRewardPop() {
    const r = this.gram?.view.rewards;
    if (!r || !this.rpop) return this.closeRewardPop(false);
    const sym = esc(r.token?.symbol ?? 'TONFISH');
    let html: string;
    if (this.rpop === 'signin') {
      html = `<div class="coinbig"><i class="ic">${icon.tonfish}</i></div>
        <h2>Earn free ${sym} every day</h2>
        <p>Check in daily and keep a streak going to earn <b>${sym}</b>, the game's own token. Spend it on hats and gear, or withdraw it to your TON wallet.</p>
        <p class="small">Rewards belong to your Telegram account, so sign in with Telegram to start.</p>
        <button class="btn token wide" data-act="rpopSignIn">Sign in with Telegram</button>
        <div class="rpop-row"><button class="link" data-act="rpopClose">Not now</button><button class="link" data-act="rpopClose" data-arg="never">Don't remind me</button></div>`;
    } else {
      const done = r.checkedInToday;
      // a week of dots: the days done this week, and before the claim, the day it will add
      const week = r.streak === 0 ? 0 : ((r.streak - 1) % 7) + 1;
      const lit = done || week < 7 ? week : 0; // a finished week starts a new row of dots
      const dots = Array.from({ length: 7 }, (_, i) => `<li class="${i < lit ? 'done' : !done && i === lit ? 'next' : ''}"></li>`).join('');
      const note = r.note ? `<p class="${r.note.good ? 'good' : 'bad'}">${esc(r.note.text)}</p>` : '';
      html = `<div class="coinbig"><i class="ic">${icon.tonfish}</i></div>
        <h2>${done ? 'Reward claimed!' : 'Your daily reward is ready'}</h2>
        <p>${done ? `You have <b>${esc(groupDigits(r.balance?.display ?? '0'))} ${sym}</b>. Spend it on hats and gear, or withdraw it to your TON wallet.`
          : `Claim free <b>${sym}</b>, the game's own token. Come back every day: a longer streak pays more.`}</p>
        <ol class="streak">${dots}</ol>
        ${note}
        ${done
          ? `<button class="btn token wide" data-act="rpopShop">Spend or withdraw</button><div class="rpop-row"><button class="link" data-act="rpopClose">Close</button></div>`
          : `<button class="btn token wide" data-act="gramCheckIn" ${r.busy ? 'disabled' : ''}>${r.busy === 'checkin' ? 'Claiming…' : `Claim +${esc(groupDigits(r.nextReward))} ${sym}`}</button><div class="rpop-row"><button class="link" data-act="rpopClose">Not now</button></div>`}`;
    }
    const body = `<div class="rpop-card" role="dialog" aria-modal="true">${html}</div>`;
    setHtml(this.rpopEl, body);
  }

  private closeRewardPop(never: boolean) {
    if (never) localValue(RPOP_NEVER, '1');
    this.rpop = null;
    this.rpopEl.classList.add('hidden');
    setHtml(this.rpopEl, '');
  }

  /** Walking round inside the Aquarium: its own bar (leave, fish food, feed) instead of the land modes. */
  setInside(on: boolean) {
    this.el.classList.toggle('inside', on);
    if (!on) this.setArranging(false);
    this.stick.reset();
    this.q('.hallbar').classList.toggle('hidden', !on);
    this.refresh();
  }

  /** Arranging tanks in the hall: the Arrange button reads Done, and the feeding buttons step aside
   * for Add items (and Put away, while an item is picked up). */
  setArranging(on: boolean, itemPicked = false) {
    this.el.classList.toggle('arranging', on);
    this.q('.putaway').classList.toggle('hidden', !on || !itemPicked);
    this.q('[data-arrangelbl]').textContent = on ? 'Done' : 'Arrange';
    if (on) this.closeSheet();
  }

  setMode(m: Mode) {
    this.mode = m;
    this.q('[data-mode="play"]').classList.toggle('on', m === 'play');
    this.q('[data-mode="build"]').classList.toggle('on', m === 'build');
    this.q('[data-mode="sail"]').classList.toggle('on', m === 'sail');
    this.el.classList.toggle('build', m === 'build');
    this.el.classList.toggle('sail', m === 'sail');
    this.q('.seabar').classList.toggle('hidden', m !== 'sail');
    this.q('.seamap').classList.toggle('hidden', m !== 'sail');
    if (m !== 'sail') {
      this.pins([]);
      this.stick.reset();
    }
    this.refresh();
  }

  private focused = false;
  /** While a line is out, hide what has nothing to do with fishing (materials, modes, side and sea buttons). */
  focus(on: boolean) {
    if (on === this.focused) return;
    this.focused = on;
    this.el.classList.toggle('fishing', on);
  }

  hint(text: string, tone: 'info' | 'alert' | 'good' | 'bad' = 'info') {
    this.hintEl.textContent = text;
    this.hintEl.className = `hint ${tone} ${text ? '' : 'empty'}`;
  }

  action(label: string | null) {
    this.actionBtn.classList.toggle('hidden', !label);
    if (label) this.actionBtn.textContent = label;
    this.actionBtn.classList.toggle('strike', label === 'Strike!');
  }

  fight(v: FightView | null) {
    this.fightEl.classList.toggle('hidden', !v);
    if (!v) return;
    const t = this.q('[data-tension]');
    t.style.width = `${Math.min(100, v.tension * 100)}%`;
    t.style.background = v.tension > 0.75 ? '#e4574b' : v.tension > 0.5 ? '#f2c14e' : '#6fbf73';
    this.q('[data-progress]').style.width = `${v.progress * 100}%`;
    this.q('[data-fishicon]').style.left = `calc(${(1 - v.progress) * 100}% - 14px)`;
    this.fightEl.classList.toggle('surge', v.surge);
  }

  // ------------------------------------------------------------ the open sea
  private seaKey = '';
  /** Show the sea controls that make sense right now. */
  sea(v: SeaView) {
    const key = JSON.stringify(v);
    if (key === this.seaKey) return;
    this.seaKey = key;
    const show = (act: string, on: boolean) => this.q(`.seabar [data-act="${act}"]`).classList.toggle('hidden', !on);
    const free = !v.busy;
    show('anchor', free && v.state !== 'ashore');
    this.q('[data-anchorlbl]').textContent = v.state === 'anchored' ? 'Raise anchor' : 'Drop anchor';
    show('ashore', free && v.state !== 'ashore' && v.canAshore);
    show('board', free && v.state === 'ashore');
    show('dock', free && v.state !== 'ashore' && v.canDock);
    show('autopilot', free);
    this.q('[data-autolbl]').textContent = v.autopilot ? 'Stop autopilot' : 'Autopilot home';
    this.q('.seabtn.auto').classList.toggle('on', v.autopilot);
    this.q('[data-zone]').textContent = v.zone;
    this.q('[data-home]').textContent = `${Math.round(v.dist)} m from home`;
  }

  /** North-up is meaningless at sea: the map turns with the camera so "up" is "ahead on screen". */
  drawMap(m: SeaMap) {
    const cv = this.q('.seamap canvas') as HTMLCanvasElement;
    const g = cv.getContext('2d')!;
    const S = cv.width, C = S / 2, R = C - 6;
    const k = R / m.range;
    const cy = Math.cos(m.yaw), sy = Math.sin(m.yaw);
    // world offset -> map pixels (screen-right and screen-up on the ground plane)
    const P = (x: number, z: number) => {
      const dx = x - m.me.x, dz = z - m.me.z;
      return [C + (dx * cy - dz * sy) * k, C + (dx * sy + dz * cy) * k] as const;
    };
    g.clearRect(0, 0, S, S);
    g.save();
    g.beginPath();
    g.arc(C, C, R, 0, Math.PI * 2);
    g.fillStyle = '#3f9fb0';
    g.fill();
    g.clip();
    // rings every 100 m
    g.strokeStyle = 'rgba(255,255,255,0.18)';
    g.lineWidth = 2;
    for (let r = 100; r < m.range; r += 100) {
      g.beginPath();
      g.arc(C, C, r * k, 0, Math.PI * 2);
      g.stroke();
    }
    // the storm wall
    const [ox, oy] = P(0, 0);
    g.strokeStyle = 'rgba(40,40,60,0.6)';
    g.lineWidth = 10;
    g.beginPath();
    g.arc(ox, oy, m.bound * k, 0, Math.PI * 2);
    g.stroke();
    for (const i of m.islands) {
      const [x, y] = P(i.x, i.z);
      g.beginPath();
      g.arc(x, y, Math.max(3.5, i.r * k * 1.2), 0, Math.PI * 2);
      g.fillStyle = i.charted ? '#ecd9a5' : 'rgba(236,217,165,0.45)';
      g.fill();
      if (i.charted) {
        g.beginPath();
        g.arc(x, y, Math.max(2, i.r * k * 0.7), 0, Math.PI * 2);
        g.fillStyle = '#7dbb5b';
        g.fill();
      }
    }
    const [hx, hy] = P(m.home.x, m.home.z);
    if (m.autopilot) {
      g.setLineDash([8, 7]);
      g.strokeStyle = '#fff3b0';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(C, C);
      g.lineTo(hx, hy);
      g.stroke();
      g.setLineDash([]);
    }
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 220);
    for (const s of m.sightings) {
      const [x, y] = P(s.x, s.z);
      g.beginPath();
      g.arc(x, y, 7 + pulse * 6, 0, Math.PI * 2);
      g.fillStyle = 'rgba(224,69,95,0.35)';
      g.fill();
      g.beginPath();
      g.arc(x, y, 6, 0, Math.PI * 2);
      g.fillStyle = s.color;
      g.fill();
      g.strokeStyle = '#3a3024';
      g.lineWidth = 2;
      g.stroke();
    }
    g.restore();
    // home: clamped to the rim when it is beyond the map
    let hdx = hx - C, hdy = hy - C;
    const hl = Math.hypot(hdx, hdy);
    if (hl > R - 10) (hdx *= (R - 10) / hl), (hdy *= (R - 10) / hl);
    g.beginPath();
    g.arc(C + hdx, C + hdy, 9, 0, Math.PI * 2);
    g.fillStyle = '#e8937c';
    g.fill();
    g.strokeStyle = '#3a3024';
    g.lineWidth = 2.5;
    g.stroke();
    g.fillStyle = '#3a3024';
    g.font = 'bold 12px Fredoka, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('⌂', C + hdx, C + hdy + 0.5);
    // the boat, pointing where it is heading
    const fx = Math.sin(m.me.heading), fz = Math.cos(m.me.heading);
    g.save();
    g.translate(C, C);
    g.rotate(Math.atan2(fx * sy + fz * cy, fx * cy - fz * sy));
    g.beginPath();
    g.moveTo(11, 0);
    g.lineTo(-7, -7);
    g.lineTo(-3, 0);
    g.lineTo(-7, 7);
    g.closePath();
    g.fillStyle = '#f8f1de';
    g.fill();
    g.strokeStyle = '#3a3024';
    g.lineWidth = 2.5;
    g.stroke();
    g.restore();
    g.beginPath();
    g.arc(C, C, R, 0, Math.PI * 2);
    g.strokeStyle = '#3a3024';
    g.lineWidth = 5;
    g.stroke();
  }

  private pinEls = new Map<string, { el: HTMLElement; x: number; y: number }>();
  /** Screen markers (home, sightings). They live inside a safe box clear of the top bar, minimap
   *  and bottom controls: inside it a marker sits on its target, outside it the marker slides along
   *  the box edge with an arrow pointing the way. Clamping (rather than switching modes) and easing
   *  keep them steady instead of jumping about as the boat turns. */
  pins(list: Pin[]) {
    const layer = this.q('.pins');
    const w = layer.clientWidth, hgt = layer.clientHeight;
    const top = this.q('.seamap').classList.contains('hidden') ? this.q('.topbar').getBoundingClientRect().bottom : this.q('.seamap').getBoundingClientRect().bottom;
    const x0 = 80, x1 = w - 80, y0 = Math.min(top + 26, hgt * 0.4), y1 = Math.max(y0 + 40, this.q('.bottom').getBoundingClientRect().top - 30);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const seen = new Set<string>();
    const placed = list.map((p) => {
      let dx = p.x - cx, dy = p.y - cy;
      if (p.behind) (dx = -dx * 100), (dy = -dy * 100); // behind the camera: point the other way, far off
      const t = Math.min(1, (x1 - cx) / Math.max(1e-3, Math.abs(dx)), (y1 - cy) / Math.max(1e-3, Math.abs(dy)));
      return { p, dx, dy, t, tx: cx + dx * t, ty: cy + dy * t };
    });
    // markers that land on top of each other get nudged apart (top to bottom)
    placed.sort((a, b) => a.ty - b.ty);
    for (let i = 1; i < placed.length; i++) {
      for (let j = 0; j < i; j++) {
        const a = placed[j], b = placed[i];
        if (Math.abs(a.tx - b.tx) < 120 && b.ty - a.ty < 30) b.ty = Math.min(y1 + 20, a.ty + 30);
      }
    }
    for (const { p, dx, dy, t, tx, ty } of placed) {
      seen.add(p.id);
      let pin = this.pinEls.get(p.id);
      if (!pin) {
        const el = h(`<div class="pin"><i class="arrow"></i><span></span></div>`);
        layer.appendChild(el);
        pin = { el, x: tx, y: ty };
        this.pinEls.set(p.id, pin);
      }
      pin.x += (tx - pin.x) * 0.2;
      pin.y += (ty - pin.y) * 0.2;
      const edge = t < 1;
      pin.el.className = `pin ${p.cls} ${edge ? 'edge' : ''}`;
      const span = pin.el.querySelector('span')!;
      setHtml(span, p.html);
      pin.el.style.transform = `translate(${pin.x}px, ${pin.y}px) translate(-50%, -50%)`;
      if (edge) (pin.el.querySelector('.arrow') as HTMLElement).style.transform = `rotate(${Math.atan2(dy, dx)}rad) translateX(30px)`;
    }
    for (const [id, pin] of this.pinEls) if (!seen.has(id)) (pin.el.remove(), this.pinEls.delete(id));
  }

  /** A quick fade to cover a scene change (climbing into the boat, docking). */
  curtain(mid: () => void) {
    const c = this.q('.curtain');
    c.classList.remove('hidden', 'out');
    void c.offsetWidth; // start the fade from transparent
    c.classList.add('in');
    setTimeout(() => {
      mid();
      c.classList.remove('in');
      c.classList.add('out');
      setTimeout(() => c.classList.add('hidden'), 320);
    }, 300);
  }

  /** Spin the save button's check badge while a manual save is in flight. */
  saving(on: boolean) {
    this.q('.savebtn').classList.toggle('busy', on);
  }

  toast(msg: string, tone: 'good' | 'bad' | 'info' = 'info') {
    this.toastEl.textContent = msg;
    this.toastEl.className = `toast ${tone}`;
    const el = this.toastEl as unknown as { _t: number };
    clearTimeout(el._t);
    el._t = window.setTimeout(() => this.toastEl.classList.add('hidden'), 2400);
  }

  // ------------------------------------------------------------ floaters
  private floaters: { el: HTMLElement; t: number; world: { x: number; y: number; z: number } }[] = [];
  /** Name tags pinned over things in the world (the Marine Biologist naming shadows). */
  private tagEls: HTMLElement[] = [];
  private tagList: { world: { x: number; y: number; z: number }; text: string; color: string }[] = [];

  setTags(list: { world: { x: number; y: number; z: number }; text: string; color: string }[]) {
    this.tagList = list;
  }

  floatAt(world: { x: number; y: number; z: number }, text: string, cls = 'coin') {
    const el = h(`<div class="floater ${cls}">${text}</div>`);
    this.floatLayer.appendChild(el);
    this.floaters.push({ el, t: 0, world: { ...world } });
  }

  frame(dt: number, project: (p: { x: number; y: number; z: number }) => { x: number; y: number; visible: boolean }) {
    this.tagList.forEach((t, i) => {
      let el = this.tagEls[i];
      if (!el) this.floatLayer.appendChild((el = this.tagEls[i] = h('<div class="tag"></div>')));
      const s = project(t.world);
      el.style.display = s.visible ? '' : 'none';
      if (el.textContent !== t.text) el.textContent = t.text;
      el.style.borderColor = t.color;
      el.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -100%)`;
    });
    for (let i = this.tagList.length; i < this.tagEls.length; i++) this.tagEls[i].style.display = 'none';
    for (const f of [...this.floaters]) {
      f.t += dt;
      const s = project(f.world);
      f.el.style.transform = `translate(${s.x}px, ${s.y - f.t * 40}px) translate(-50%, -50%)`;
      f.el.style.opacity = String(Math.max(0, 1 - Math.max(0, f.t - 1.1) / 0.6));
      if (f.t > 1.7) {
        f.el.remove();
        this.floaters.splice(this.floaters.indexOf(f), 1);
      }
    }
  }

  // ------------------------------------------------------------ catch card
  showCatch(info: CatchInfo, res: { kept: boolean; firstTime: boolean; record: boolean; pearls: number; scales: number }) {
    const s = info.species;
    const drops = [
      res.pearls ? `<span class="chip"><i class="ic">${icon.pearl}</i>+${res.pearls}</span>` : '',
      res.scales ? `<span class="chip"><i class="ic">${icon.scale}</i>+${res.scales}</span>` : '',
    ].join('');
    const card = h(`<div class="catch">
      <div class="card ${s.rarity === 'mythic' ? 'mythic' : ''}" style="--rar:${RARITY_COLOR[s.rarity]}">
        ${res.firstTime ? '<div class="ribbon">New species!</div>' : res.record ? '<div class="ribbon">New record!</div>' : ''}
        <div class="rar">${s.rarity} ${KIND_NAME[s.kind].toLowerCase()}</div>
        <div class="fishart">${art(s)}</div>
        <h2>${s.name}</h2>
        <div class="stats"><span>${Math.round(info.size)} cm</span><span><i class="ic">${icon.coin}</i>${fmt(Math.round(info.value * this.store.sellMult))}</span></div>
        ${drops ? `<div class="chips center">${drops}</div>` : ''}
        <p>${res.kept ? 'Added to your cooler.' : 'Cooler full — released it. Sell from your Bag!'}</p>
        <button class="btn primary" data-act="dismissCatch">Nice!</button>
      </div></div>`);
    this.el.appendChild(card);
    const close = () => card.remove();
    card.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-act="dismissCatch"]') || e.target === card) close();
    });
    setTimeout(close, s.rarity === 'mythic' || s.rarity === 'legendary' ? 7000 : 4500);
  }

  // ------------------------------------------------------------ sheets
  openSheet(kind: SheetKind, ctx?: { i?: number; j?: number; id?: string; dock?: boolean }) {
    if (ctx) this.ctx = ctx;
    this.open = kind;
    this.sheet.classList.remove('hidden');
    this.renderSheet();
    backButton.show(() => this.closeSheet());
  }

  closeSheet() {
    if (!this.open) return;
    const kind = this.open;
    this.open = null;
    this.sheet.classList.add('hidden');
    // the next sheet starts from the top, even one of the same kind
    delete (this.sheet.querySelector('.sheet-inner') as HTMLElement).dataset.kind;
    backButton.hide();
    this.hd.closed(kind);
  }

  get sheetOpen() {
    return this.open;
  }

  private renderSheet() {
    const inner = this.sheet.querySelector('.sheet-inner') as HTMLElement;
    const views: Record<SheetKind, () => [string, string]> = {
      shop: () => ['Shop', this.shopHtml()],
      bag: () => ['Bag', this.bagHtml()],
      journal: () => ['Journal', this.journalHtml()],
      tile: () => [this.ctx.dock ? 'Build on the dock' : 'Build here', this.tileHtml()],
      expand: () => [this.ctx.dock ? 'New dock tile' : 'New platform', this.expandHtml()],
      struct: () => this.structHtml(),
      bed: () => this.bedHtml(),
      craft: () => ['Craft', this.craftHtml()],
      smelter: () => ['Smelter', this.smelterHtml()],
      tackle: () => [`Tackle Shop${this.store.shopTier ? ` · Lv ${this.store.shopTier}` : ''}`, this.gearHtml()],
      smoke: () => ['Smokehouse', this.smokeHtml()],
      help: () => ['How to play', this.helpHtml()],
      hats: () => ['Hats', this.hatsHtml()],
      boathouse: () => ['Your Ship', this.boathouseHtml()],
      crew: () => ['Crew', this.crewHtml()],
      tank: () => this.tankHtml(),
      feed: () => ['Fish food', this.feedHtml()],
      decor: () => this.decorHtml(),
      combine: () => this.combineHtml(),
      hallitems: () => ['Add to the hall', this.hallItemsHtml()],
    };
    if (!this.open) return;
    const [title, body] = views[this.open]();
    if (!body) return this.closeSheet();
    // Sheets with live numbers redraw twice a second (Game.ts). Rebuilding the whole sheet each time
    // replaced the scrolling element under the player's finger, which stops a swipe dead on phones,
    // and the button they had pressed, which swallows the tap. So the sheet is built once per kind
    // and after that only the rows whose HTML changed are swapped.
    const kind = this.open;
    const fresh = inner.dataset.kind !== kind || !inner.querySelector('.body');
    if (fresh) {
      inner.dataset.kind = kind;
      inner.innerHTML = `<header><h1></h1><button class="x" data-act="close">${icon.close}</button></header><div class="body"></div>`;
    }
    const h1 = inner.querySelector('h1') as HTMLElement;
    setHtml(h1, title);
    const bodyEl = inner.querySelector('.body') as HTMLElement;
    patchChildren(bodyEl, body);
    if (fresh) bodyEl.scrollTop = 0;
  }

  /** Everyone who lives on the base (and who could): play as any of them for their perk. */
  private crewHtml() {
    const s = this.store;
    const living = s.residents;
    const order = [...RESIDENTS].sort((a, b) => (a.id === this.ctx.id ? -1 : b.id === this.ctx.id ? 1 : 0));
    const rows = order.map((r) => {
      const here = living.includes(r);
      const you = s.active === r;
      const btn = you ? '<span class="max">Playing</span>'
        : here ? `<button class="btn" data-act="playAs" data-arg="${r.id}">Play</button>`
        : `<span class="need">Build a ${STRUCTS[r.building!].name}</span>`;
      const perk = r.perk ? r.perk.text : 'No perk — the original';
      const blurb = r.id === this.ctx.id ? `<small><i>${r.blurb}</i></small>` : '';
      return `<div class="row ${here ? '' : 'locked'}"><span class="swatch" style="background:linear-gradient(135deg, ${r.look.top} 55%, ${r.look.sash} 55%)"></span><div class="grow"><b>${here ? r.name : '???'} <small>· ${r.title}</small></b><small>${perk}</small>${blurb}</div>${btn}</div>`;
    });
    return rows.join('') + '<p class="note">Every building brings a resident. They wander the base; tap one to meet them, and play as anyone for their perk.</p>';
  }

  private hatsHtml() {
    const d = this.store.data;
    const bare = `<div class="row"><span class="swatch" style="background:transparent"></span><div class="grow"><b>No hat</b><small>Let the breeze through</small></div>${d.hat ? '<button class="btn" data-act="wearHat" data-arg="">Wear</button>' : '<span class="max">Wearing</span>'}</div>`;
    const rows = HATS.filter((h) => hatShown(h, d.hats)).map((h) => {
      const owned = d.hats.includes(h.id);
      const worn = owned && d.hat && d.hatId === h.id;
      let btn: string;
      let sub = h.info;
      if (worn) btn = '<span class="max">Wearing</span>';
      else if (owned) btn = `<button class="btn" data-act="wearHat" data-arg="${h.id}">Wear</button>`;
      else if (h.cost) {
        btn = `<button class="btn buy" data-act="buyHat" data-arg="${h.id}" ${this.store.canAfford(h.cost) ? '' : 'disabled'}>${this.chips(h.cost)}</button>`;
      } else if (h.gram) {
        btn = '<button class="btn buy" data-act="gramShop">GRAM shop</button>';
      } else {
        btn = '<span class="need">Locked</span>';
        sub = h.hint ?? h.info;
      }
      const known = owned || h.cost || h.gram;
      return `<div class="row"><span class="swatch" style="background:${h.color}"></span><div class="grow"><b>${known ? h.name : '???'}</b><small>${known ? sub : h.hint}</small></div>${btn}</div>`;
    });
    return bare + rows.join('') + '<p class="note">Some hats can only be earned by landing the right fish.</p>';
  }

  /** Owned rod finishes, once there is more than the classic one to choose from. */
  private rodSkinHtml() {
    const d = this.store.data;
    if (d.rodSkins.length < 2) return '';
    const btns = d.rodSkins.map((id) => d.rodSkin === id
      ? `<span class="max">${ROD_SKIN_BY_ID[id]?.name ?? id}</span>`
      : `<button class="btn" data-act="rodSkin" data-arg="${id}">${ROD_SKIN_BY_ID[id]?.name ?? id}</button>`).join('');
    return `<div class="row"><i class="ic big">${icon.rod}</i><div class="grow"><b>Rod finish</b><small>Looks only — your ${this.store.rodTier.name} fishes the same in any finish</small><div class="chips">${btns}</div></div></div>`;
  }

  /**
   * The GRAM shop (web only): items paid with Tamamo, delivered by the shop server. Hats first, then
   * everything else; each item shows its GRAM price and, when the shop takes $TONFISH, its lower
   * token price beside it. The purchase panel sticks to the bottom of the sheet so it stays in view
   * whichever item was tapped.
   */
  private gramHtml(gram: GramShop) {
    const v = gram.view;
    const token = v.token;
    const intro = token
      ? `<div class="row gram-intro"><div class="grow"><b>Pay with GRAM or ${esc(token.symbol)}</b><small>Everything costs less in <b>${esc(token.symbol)}</b>, the game's own token. You pay from your own TON wallet and the item arrives a few seconds later.${v.mode === 'test' ? ' <b>Test mode:</b> testnet coins only.' : ''}</small></div><button class="btn token" data-act="gramGetToken">Get ${esc(token.symbol)}</button></div>`
        // the player's browser (or Tamamo's sandboxed player) would not open a tab: the link to open by hand
        + (v.tokenLinkShown ? `<div class="row gram-link"><div class="grow"><small>Open this page in your browser to get ${esc(token.symbol)}:</small><input class="gram-url" readonly value="${esc(token.url)}" /></div><button class="btn" data-act="gramCopyTokenLink">Copy link</button></div>` : '')
      : `<p class="note">Support the game with <b>GRAM</b>, TON's coin. You pay from your own TON wallet and the item arrives a few seconds later.${v.mode === 'test' ? ' <b>Test mode:</b> pay with free testnet GRAM.' : ''}</p>`;
    if (v.status === 'idle' || v.status === 'loading') return intro + '<p class="note">Opening the shop…</p>';
    const account = this.accountHtml(v.account);
    if (v.status === 'closed') return intro + `<p class="note">${esc(v.note)}</p><button class="btn wide" data-act="gramRetry">Try again</button>`;
    const busy = v.busy;
    const locked = !!busy && !busy.done;
    const rewards = v.rewards;
    // each step is lit from one stage and ticked from a later one; a connected wallet skips the first
    const order: ShopStage[] = ['creating_payment', 'connecting_wallet', 'awaiting_wallet_confirmation', 'processing', 'confirmed', 'delivering', 'pending', 'delivered'];
    const steps: [string, ShopStage, ShopStage][] = [
      ['Connect wallet', 'connecting_wallet', 'awaiting_wallet_confirmation'],
      ['Approve', 'awaiting_wallet_confirmation', 'processing'],
      ['Verify', 'processing', 'confirmed'],
      ['Delivered', 'delivering', 'delivered'],
    ];
    const at = busy ? order.indexOf(busy.stage) : -1;
    const busyProduct = busy && v.products.find((p) => p.externalProductId === busy.item);
    const busyPrice = busyProduct ? (busy.currency === 'JETTON' && busyProduct.jetton ? `${groupDigits(busyProduct.jetton.priceDisplay)} ${busyProduct.jetton.symbol}` : gramPrice(busyProduct)) : '';
    const panel = busy ? `<div class="row gram-busy ${busy.stage === 'error' ? 'bad' : busy.stage === 'delivered' ? 'good' : ''}"><div class="grow">
        <b>${esc(busyProduct?.name ?? busy.item)}${busyPrice ? ` <span class="gram-for">· ${esc(busyPrice)}</span>` : ''}</b>
        <small>${esc(busy.text)}</small>
        ${busy.stage === 'error' ? '' : `<ol class="steps">${steps.map(([label, from, done]) => {
          const state = at >= order.indexOf(done) ? 'done' : at >= order.indexOf(from) ? 'on' : '';
          return `<li class="${state}">${state === 'done' ? '✓' : '•'} ${label}</li>`;
        }).join('')}</ol>`}
      </div>${busy.done ? '<button class="btn" data-act="gramDismiss">OK</button>' : ''}</div>` : '';
    // which wallet pays, and a way to drop it: a wallet that forgot this game never answers
    const wallet = v.wallet ? `<div class="row gram-wallet"><div class="grow"><small>Paying with <b>${esc(v.wallet)}</b>${busy?.stage === 'awaiting_wallet_confirmation' ? ' · Nothing showing up in your wallet? Switch it.' : ''}</small></div><button class="btn" data-act="gramSwitchWallet">Switch wallet</button></div>` : '';
    const card = (p: ShopProduct) => {
      const id = p.externalProductId;
      const kind = GRAM_ITEMS[id];
      const owned = !kind?.repeat && (v.owned.has(id) || this.store.ownsGram(id));
      // an item minted as an NFT is paid in GRAM only (Tamamo refuses the token for it)
      const tokenPrice = token && p.jetton && !p.mintAsNft ? p.jetton : null;
      const earned = rewards?.eligible && rewards.balance && rewards.token && p.jetton
        && p.jetton.symbol === rewards.token.symbol ? p.jetton : null;
      const affordable = !!earned && units(earned.priceDisplay, rewards!.token!.decimals) <= BigInt(rewards!.balance!.units);
      const spending = rewards?.busy === `spend:${id}`;
      // a supply pack: earned tokens only, so one button (greyed until the balance covers it) or how to earn
      const supplyPrice = kind?.earnedOnly && p.jetton ? `${esc(groupDigits(p.jetton.priceDisplay))} ${esc(p.jetton.symbol)}` : '';
      const prices = kind?.earnedOnly && owned ? '<span class="max">Owned</span>'
        : kind?.earnedOnly ? `<div class="gram-prices">${earned
          ? `<button class="btn buy earned" data-act="gramSpendEarned" data-arg="${esc(id)}" ${!affordable || locked || rewards?.busy ? 'disabled' : ''}>${spending ? 'Paying…' : `Use ${supplyPrice}`}</button>`
          : `<span class="need">${supplyPrice} · earned</span>`}</div>`
        : owned ? '<span class="max">Owned</span>' : `<div class="gram-prices">
          ${earned && affordable ? `<button class="btn buy earned" data-act="gramSpendEarned" data-arg="${esc(id)}" ${locked || rewards?.busy ? 'disabled' : ''}>${spending ? 'Paying…' : `Use ${esc(groupDigits(earned.priceDisplay))} earned`}</button>` : ''}
          ${tokenPrice ? `<button class="btn buy token" data-act="gramBuyToken" data-arg="${esc(id)}" ${locked ? 'disabled' : ''}>${esc(groupDigits(tokenPrice.priceDisplay))} ${esc(tokenPrice.symbol)}<span class="deal">Best price</span></button>` : ''}
          <button class="btn buy" data-act="gramBuy" data-arg="${esc(id)}" ${locked ? 'disabled' : ''}>${esc(gramPrice(p))}</button>
        </div>`;
      // the picture uploaded to Tamamo if there is one, else the hat's colour, else the item's kind of icon
      const hat = kind?.hat ? HAT_BY_ID[kind.hat] : undefined;
      const pic = p.imageUrl ? `<img class="gram-pic" src="${esc(p.imageUrl)}" alt="" loading="lazy" width="48" height="48" />`
        : hat ? `<span class="gram-pic swatch-pic" style="background:${hat.color}"><i class="ic">${icon.hat}</i></span>`
        : `<i class="ic big">${kind?.hat || kind?.hats ? icon.hat : kind?.rodSkin ? icon.rod : packIcon(kind)}</i>`;
      // minted as an NFT to the wallet that pays: kept while that wallet holds it, when the server reads it
      const nft = p.mintAsNft && !kind?.earnedOnly
        ? `<small class="gram-nft">NFT · minted to the wallet you pay with${v.nftsHeld && (kind?.hat || kind?.hats || kind?.rodSkin) ? ", yours while it's there" : ''}</small>` : '';
      return `<div class="row gram-item${owned ? ' owned' : ''}">${pic}<div class="grow"><b>${esc(p.name)}</b><small>${esc(p.description ?? '')}</small>${nft}</div>${prices}</div>`;
    };
    // a pack of one material shows that material; seeds only, the seed; anything mixed, a bag
    function packIcon(kind: GramItem | undefined) {
      const mats = Object.keys(kind?.mats ?? {});
      const one: Record<string, string> = { wood: icon.wood, fiber: icon.fiber, scrap: icon.scrap, rope: icon.rope, metal: icon.metal, scale: icon.scale };
      if (mats.length === 1 && !kind?.seeds && one[mats[0]]) return one[mats[0]];
      return !mats.length && kind?.seeds ? icon.seed : icon.bag;
    }
    const isHat = (p: ShopProduct) => { const k = GRAM_ITEMS[p.externalProductId]; return !!(k?.hat || k?.hats); };
    const isSupply = (p: ShopProduct) => !!GRAM_ITEMS[p.externalProductId]?.earnedOnly;
    const hats = v.products.filter(isHat), other = v.products.filter((p) => !isHat(p) && !isSupply(p));
    // a pack without a token price yet, or with rewards off, cannot be bought at all: leave it off the shelf
    const supplies = rewards ? v.products.filter((p) => isSupply(p) && p.jetton) : [];
    const section = (title: string, list: ShopProduct[], note = '') => list.length ? `<h2 class="gram-h">${title}</h2>${note}${list.map(card).join('')}` : '';
    const sym = esc(supplies[0]?.jetton?.symbol ?? '');
    const supplyNote = `<p class="note">Paid from the ${sym} you earn by playing: no wallet, no network fee. What you spend goes back into the game's reward pool for other players to earn.${rewards?.eligible && rewards.topups.length ? ` Short? Add some from your wallet above.` : ''}${rewards?.eligible ? '' : ` ${rewards?.signIn || v.account.available ? 'Sign in with Telegram' : 'Play in Telegram'} to start earning.`}</p>`;
    const shelves = section('Hats', hats) + section('Gear', other) + section(`Supplies for earned ${sym}`, supplies, supplyNote);
    // bought on the game's Tamamogram page, or held as its NFTs: connect that wallet, and it comes aboard
    const r = v.restore;
    const restore = `<div class="row gram-restore"><div class="grow"><b>Bought on Tamamogram?</b><small>Restore with your wallet: connect the one you paid with, or the one holding the game's NFTs, and your items come aboard.</small>`
      + (r.note ? `<small class="${r.note.good ? 'good' : 'bad'}">${esc(r.note.text)}</small>` : '')
      + `</div><button class="btn" data-act="gramRestore" ${r.busy || locked ? 'disabled' : ''}>${r.busy ? 'Restoring…' : 'Restore'}</button></div>`;
    return intro + account + this.rewardsHtml(v.rewards, v.account.available) + wallet + (shelves || '<p class="note">Nothing on the shelves right now.</p>') + restore
      + `<p class="note">Payments by Tamamo. Coins and pearls are never for sale — those come from fishing. USD prices are paid in GRAM at the current rate.${token ? ` Paying in ${esc(token.symbol)} needs a little GRAM in the wallet for the network fee (most of it comes back).` : ''}</p>`
      + panel;
  }

  /**
   * Earning the game's token: today's check-in, the streak, the balance, and withdrawing it. Only
   * Telegram players earn, so anyone else sees why, and where the server can, how to sign in.
   */
  private rewardsHtml(r: RewardsView | null, canSignIn: boolean) {
    if (!r) return '';
    if (!r.eligible) {
      return `<div class="row gram-rewards"><i class="ic big">${icon.tonfish}</i><div class="grow"><b>Earn tokens by playing</b><small>Check in every day and keep a streak going to earn the game's token. ${canSignIn ? 'Sign in with Telegram above to start.' : 'Play in Telegram to start.'}</small></div></div>`;
    }
    const sym = esc(r.token?.symbol ?? '');
    const note = r.note ? `<small class="${r.note.good ? 'good' : 'bad'}">${esc(r.note.text)}</small>` : '';
    // a week of dots: days done in the current week of the streak
    const lit = r.streak === 0 ? 0 : ((r.streak - 1) % 7) + 1;
    const days = Array.from({ length: 7 }, (_, i) => `<li class="${i < lit ? 'done' : ''}"></li>`).join('');
    const checkin = r.checkedInToday
      ? `<span class="max">Back tomorrow · +${esc(groupDigits(r.nextReward))}</span>`
      : `<button class="btn token" data-act="gramCheckIn" ${r.busy ? 'disabled' : ''}>${r.busy === 'checkin' ? 'Claiming…' : `Claim +${esc(groupDigits(r.nextReward))} ${sym}`}</button>`;
    const balance = r.balance ? BigInt(r.balance.units) : 0n;
    const min = r.minWithdrawal ? BigInt(r.minWithdrawal.units) : 0n;
    const canWithdraw = balance > 0n && balance >= min;
    const pending = r.withdrawals.filter((w) => w.status === 'requested');
    const withdraw = `<div class="row gram-withdraw"><div class="grow"><small>${pending.length
        ? `Withdrawal on its way: ${pending.map((w) => `${esc(groupDigits(w.amount.display))} ${sym}`).join(', ')}`
        : canWithdraw ? `Send what you've earned to your TON wallet.`
        : min > 0n ? `You can withdraw from ${esc(groupDigits(r.minWithdrawal!.display))} ${sym}.` : 'Earn some, then send it to your TON wallet.'}</small></div>`
      + `<button class="btn" data-act="gramWithdraw" ${!canWithdraw || r.busy ? 'disabled' : ''}>${r.busy === 'withdraw' ? 'Sending…' : 'Withdraw'}</button></div>`;
    // adding tokens from the player's own wallet: straight into the pool, then spendable like earnings
    const topup = r.topups.length ? `<div class="row gram-topup"><div class="grow"><b>Add ${sym} from your wallet</b><small>Goes into the game's reward pool and onto your balance, ready for supply packs. One wallet transaction (a small GRAM network fee).</small></div>`
      + `<div class="gram-prices">${r.topups.map((a) => `<button class="btn token" data-act="gramTopUp" data-arg="${esc(a)}" ${r.busy ? 'disabled' : ''}>${r.busy === `topup:${a}` ? 'Adding…' : `+${esc(groupDigits(a))}`}</button>`).join('')}</div></div>` : '';
    return `<div class="row gram-rewards"><i class="ic big">${icon.tonfish}</i><div class="grow"><b>${esc(groupDigits(r.balance?.display ?? '0'))} ${sym} earned</b>`
      + `<small>${r.streak > 0 ? `${r.streak}-day streak` : 'Check in every day to build a streak'} · spend it here or withdraw it</small><ol class="streak">${days}</ol>${note}</div>${checkin}</div>`
      + withdraw + topup;
  }

  /**
   * Sign in with Telegram, for browser players: purchases (and later rewards) then belong to their
   * Telegram account, the same one the Mini App uses, so they follow them to every device.
   */
  private accountHtml(a: AccountView) {
    if (!a.available) return '';
    if (a.name !== null) {
      return `<div class="row gram-account"><div class="grow"><small>Signed in with Telegram${a.name ? ` as <b>${esc(a.name)}</b>` : ''} · your items follow you to every device and the Telegram app</small></div><button class="btn" data-act="gramSignOut">Sign out</button></div>`;
    }
    const p = a.pending;
    if (p) {
      return `<div class="row gram-account"><div class="grow"><b>Confirm in Telegram</b><small>Open the game's bot and tap <b>Yes, sign me in</b>. Check it shows the code <b class="gram-code">${esc(p.code)}</b>. Waiting…</small>`
        + (p.linkShown ? `<small>Open this link on a device with Telegram:</small><input class="gram-url" readonly value="${esc(p.url)}" />` : '')
        + `</div><div class="gram-prices"><button class="btn token" data-act="gramSignInOpen">Open Telegram</button>${p.linkShown ? '<button class="btn" data-act="gramSignInCopy">Copy link</button>' : ''}<button class="btn" data-act="gramSignInCancel">Cancel</button></div></div>`;
    }
    return `<div class="row gram-account"><div class="grow"><b>Sign in with Telegram</b><small>Keep your items on every device and in the Telegram app.${a.note ? ` <b>${esc(a.note)}</b>` : ''}</small></div><button class="btn token" data-act="gramSignIn">Sign in</button></div>`;
  }

  private boathouseHtml() {
    const tab = (id: string, label: string) => `<button data-act="shiptab" data-arg="${id}" class="${this.shipTab === id ? 'on' : ''}">${label}</button>`;
    const tabs = `<div class="tabs">${tab('ship', 'Ship')}${tab('style', 'Style')}${tab('fleet', 'Fleet')}</div>`;
    if (this.shipTab === 'fleet') return tabs + `<p class="note">Your salvage fleet works on its own and brings home materials — even while you are away. Your own ship is under the Ship tab.</p>` + this.boatsHtml();
    if (this.shipTab === 'style') return tabs + this.shipStyleHtml();
    const st = this.store, sh = st.data.ship;
    const hull = HULLS[sh.hull - 1];
    const charted = st.data.sea.charted.length;
    const part = (kind: ShipPart, ic: string, label: string, now: string, info: string) => {
      const next = st.shipNext(kind);
      const why = st.shipBlocked(kind);
      const right = !next ? '<span class="max">MAX</span>' : why ? `<small class="need">🔒 ${why}</small>` : this.costBtn('shipUp', next.cost, kind === 'hull' ? 'Build' : 'Fit', kind);
      return `<div class="row"><i class="ic big">${ic}</i><div class="grow"><b>${label} · ${now}</b><small>${info}</small>${next ? `<small class="nextup">Next · <b>${next.name}</b> — ${next.info}</small>` : ''}</div>${right}</div>`;
    };
    const atSea = this.mode === 'sail';
    return tabs + `<div class="row shipcard"><i class="ic big">${icon.boat}</i><div class="grow"><b>${hull.name}</b><small>${hull.length} m long · ${st.shipSpeed.toFixed(1)} m/s · map ${sonarRange(sh.sonar)} m · +${holdSlots(sh.hold)} cooler slots</small><small>${charted ? `${charted} island${charted === 1 ? '' : 's'} charted` : 'No islands charted yet'}${this.mode === 'sail' ? '' : ' · moored by your boathouse'}</small></div></div>
      ${atSea ? '' : `<button class="btn primary wide" data-mode="sail"><i class="ic">${icon.compass}</i> Set sail</button>`}
      ${part('hull', icon.boat, 'Hull', hull.name, `${hull.info}. A bigger hull is faster, roomier, and fits bigger machinery.`)}
      ${part('engine', icon.anvil, 'Engine', ENGINES[sh.engine].name, ENGINES[sh.engine].info)}
      ${part('sonar', icon.compass, 'Sonar', SONARS[sh.sonar].name, SONARS[sh.sonar].info)}
      ${part('hold', icon.cooler, 'Hold', HOLDS[sh.hold].name, HOLDS[sh.hold].info)}
      <p class="note">Walk the deck while you sail: tap it to stroll, and drop anchor to fish from the rail.</p>`;
  }

  private shipStyleHtml() {
    const st = this.store, sh = st.data.ship;
    return STYLE_SLOTS.map(({ slot, name }) => {
      const rows = SHIP_STYLES.filter((x) => x.slot === slot).map((x) => {
        const owned = st.ownsStyle(x.id);
        const on = sh[slot] === x.id;
        const right = on ? '<span class="max">On</span>'
          : owned ? `<button class="btn" data-act="shipStyle" data-arg="${x.id}">Use</button>`
          : x.cost ? this.costBtn('shipStyle', x.cost, 'Buy', x.id)
          : `<small class="need">🔒 ${x.hint ?? 'Locked'}</small>`;
        return `<div class="row ${owned || x.cost ? '' : 'dim'}"><span class="swatch" style="background:${x.color}"></span><div class="grow"><b>${x.name}</b></div>${right}</div>`;
      }).join('');
      return `<p class="note">${name}</p>${rows}`;
    }).join('') + '<p class="note">The finest sails and figureheads can only be earned by landing the ocean legends and dragons.</p>';
  }

  /** The size of a tank (one species, or a shared tank sized to the room its creatures take). */
  private tankSizeOf(key: string): TankSize {
    const st = this.store;
    if (!key.startsWith('s:')) return TANK_SIZE[SPECIES_BY_ID[key].rarity];
    return sharedSize(st.spaceOf(st.membersOf(key))) ?? 'grand';
  }

  /** Who lives in a tank, as one row each: how long they stay fed, and feeding them. */
  private residentRow(s: Species, shared: boolean) {
    const e = this.store.data.journal[s.id];
    const left = this.store.data.tanks[s.id] ?? 0;
    const pct = Math.round((left / FEED_SECONDS) * 100);
    const food = this.store.data.food;
    const feedable = left < FEED_SECONDS * FEED_TOPUP;
    const btn = !feedable ? '<span class="max">Not hungry yet</span>'
      : food >= 1 ? `<button class="btn buy" data-act="feed" data-arg="${s.id}">Feed · 1 food</button>`
        : '<button class="btn" data-act="open" data-arg="feed">Get fish food</button>';
    const out = shared ? `<button class="btn" data-act="leaveTank" data-arg="${s.id}">Own tank</button>` : '';
    return `<div class="row"><span class="rowart">${art(s)}</span><div class="grow"><b>${s.name}</b><small style="color:${RARITY_COLOR[s.rarity]}">${s.rarity} · caught ×${e?.n ?? 0} · best ${e?.best ?? 0}cm</small><small>${fedFor(left)}</small>
      <div class="bar prog"><i style="width:${pct}%"></i></div></div>${btn}${out}</div>`;
  }

  /** One tank, looked at up close: who lives in it, how hungry they are, its look and who could share it. */
  private tankHtml(): [string, string] {
    const key = this.ctx.id ?? '';
    const st = this.store;
    if (!st.isTank(key)) return ['', ''];
    const members = st.membersOf(key).map((id) => SPECIES_BY_ID[id]).filter((m): m is Species => !!m);
    const shared = key.startsWith('s:');
    const s = members[0];
    const light = st.decorOf(key, 'light');
    const looks = (['sand', 'prop', 'light'] as DecorSlot[]).map((k) => st.decorOf(key, k)).filter((x): x is string => !!x).map((x) => DECOR.find((d) => d.id === x)!.name);
    const size = this.tankSizeOf(key);
    const head = shared
      ? `<p class="note">${members.length} creatures share this ${TANK_SIZE_NAME[size].toLowerCase()} (room used ${st.spaceOf(members.map((m) => m.id))} of ${SHARED_MAX}). Each one still needs its own portion of food.</p>`
      : `<div class="jcard tankcard" style="--rar:${RARITY_COLOR[s.rarity]}"><div class="fishart">${art(s)}</div><b>${s.name}</b><small>${s.rarity} ${KIND_NAME[s.kind].toLowerCase()}</small></div>`;
    const rows = members.map((m) => this.residentRow(m, shared)).join('');
    const share = `<div class="row"><i class="ic big">${icon.fish('#5fc0cf')}</i><div class="grow"><b>${shared ? 'Add a creature' : 'Share a tank'}</b><small>${shared ? 'Move another creature in, if there is room' : 'Put this one in with others, in one bigger tank'}</small></div><button class="btn" data-act="openCombine" data-arg="${key}">${shared ? 'Add' : 'Share'}</button></div>`;
    const deco = `<div class="row"><span class="swatch" style="background:${light === 'day' ? '#5fc0cf' : DECOR.find((d) => d.id === light)!.color}"></span><div class="grow"><b>${TANK_SIZE_NAME[size]}</b><small>${looks.join(' · ')}</small></div><button class="btn" data-act="openDecor" data-arg="${key}">Decorate</button></div>`;
    const title = shared ? (members.length === 2 ? `${members[0].name} & ${members[1].name}` : 'Shared tank') : s.name;
    return [title, head + rows + share + deco + `<p class="note">One portion of fish food keeps a creature fed for ${FEED_SECONDS / 3600} hours. Only fed creatures add to the Aquarium's luck. You have ${fmt(st.data.food)} food.</p>`];
  }

  /** Who can share a tank: creatures to move into this one, or shared tanks this one could join. */
  private combineHtml(): [string, string] {
    const key = this.ctx.id ?? '';
    const st = this.store;
    if (!st.isTank(key)) return ['', ''];
    const shared = key.startsWith('s:');
    const used = st.spaceOf(st.membersOf(key));
    const row = (s: Species, btn: string, note: string) =>
      `<div class="row"><span class="rowart">${art(s)}</span><div class="grow"><b>${s.name}</b><small style="color:${RARITY_COLOR[s.rarity]}">${s.rarity} · takes ${SPACE[s.rarity]} room</small>${note ? `<small>${note}</small>` : ''}</div>${btn}</div>`;
    const singles = SPECIES.filter((s) => s.id !== key && st.isTank(s.id));
    const fits = singles.filter((s) => st.canJoin(key, s.id));
    const into = fits.map((s) => {
      const size = sharedSize(used + SPACE[s.rarity])!;
      return row(s, `<button class="btn buy" data-act="joinTank" data-arg="${key}|${s.id}">Move in</button>`, `Makes a ${TANK_SIZE_NAME[size].toLowerCase()}`);
    }).join('');
    // a fish with its own tank could also join a shared tank that is already standing
    const join = shared ? '' : Object.keys(st.data.shared).map((sid) => `s:${sid}`).filter((k) => st.canJoin(k, key)).map((k) => {
      const names = st.membersOf(k).map((id) => SPECIES_BY_ID[id]?.name).filter(Boolean).join(', ');
      return `<div class="row"><i class="ic big">${icon.fish('#5fc0cf')}</i><div class="grow"><b>Shared tank</b><small>${names}</small></div><button class="btn buy" data-act="joinTank" data-arg="${k}|${key}">Join</button></div>`;
    }).join('');
    const tooBig = singles.length - fits.length;
    const title = shared ? 'Add to the shared tank' : `Share with ${SPECIES_BY_ID[key].name}`;
    const intro = `<p class="note">Creatures that share a tank swim together in one bigger tank (room used now: ${used} of ${SHARED_MAX}). Common and uncommon fish take 1 room, rare and epic 2, legendary and mythic 4.</p>`;
    return [title, intro + (join ? `<h2 class="gram-h">Join a shared tank</h2>${join}` : '')
      + `<h2 class="gram-h">${shared ? 'Move in' : 'Move in with it'}</h2>`
      + (into || '<p class="note">No one else fits. Catch more fish, or take someone out of a shared tank first.</p>')
      + (tooBig ? `<p class="note">${tooBig} more ${tooBig === 1 ? 'is' : 'are'} too big to fit in this tank.</p>` : '')];
  }

  /** Landmarks and items for the hall: unlocked ones are free to put out; locked ones say how to earn them. */
  private hallItemsHtml() {
    const st = this.store, d = st.data;
    return HALL_ITEMS.map((x) => {
      const open = x.unlocked(d);
      const n = st.hallItemCount(x.id);
      const btn = !open ? `<small class="need">🔒 ${x.how}</small>`
        : n >= x.max ? '<span class="max">In the hall</span>'
          : `<button class="btn buy" data-act="placeItem" data-arg="${x.id}">Place</button>`;
      const count = x.max > 1 && n ? ` · ${n} of ${x.max} out` : '';
      return `<div class="row ${open ? '' : 'dim'}"><div class="grow"><b>${x.name}</b><small>${x.info}${x.cw > 1 ? ' · takes 2 spaces' : ''}${count}</small></div>${btn}</div>`;
    }).join('') + '<p class="note">Landmarks unlock as you play and are free to put out. To move one or put it away, tap it while arranging.</p>';
  }

  /** Dressing up one tank: sand, a centrepiece and the light, bought once and used in any tank. */
  private decorHtml(): [string, string] {
    const key = this.ctx.id ?? '';
    const st = this.store;
    if (!st.isTank(key)) return ['', ''];
    const slots: DecorSlot[] = ['sand', 'prop', 'light'];
    const body = slots.map((slot) => {
      const inUse = st.decorOf(key, slot);
      const row = (name: string, info: string, color: string, btn: string) =>
        `<div class="row"><span class="swatch" style="background:${color}"></span><div class="grow"><b>${name}</b><small>${info}</small></div>${btn}</div>`;
      const none = slot === 'prop' ? row('Nothing', 'Just sand, a rock and some weed', 'transparent',
        inUse === null ? '<span class="max">In use</span>' : `<button class="btn" data-act="useDecor" data-arg="${key}|prop|">Use</button>`) : '';
      const rows = DECOR.filter((d) => d.slot === slot).map((d) => {
        const owned = st.ownsDecor(d.id);
        const btn = inUse === d.id ? '<span class="max">In use</span>'
          : owned ? `<button class="btn" data-act="useDecor" data-arg="${key}|${slot}|${d.id}">Use</button>`
          : d.cost ? `<button class="btn buy" data-act="buyDecor" data-arg="${key}|${d.id}" ${st.canAfford(d.cost) ? '' : 'disabled'}>${this.chips(d.cost)}</button>`
          : '<button class="btn buy" data-act="gramShop">GRAM shop</button>';
        return row(d.name, d.gram && !owned ? `${d.info} · GRAM set` : d.info, d.color, btn);
      });
      return `<h2 class="gram-h">${DECOR_SLOT_NAME[slot]}</h2>` + none + rows.join('');
    }).join('');
    const name = key.startsWith('s:') ? 'The shared tank' : `${SPECIES_BY_ID[key].name}'s tank`;
    return [name, body + '<p class="note">Buy a decoration once and use it in as many tanks as you like. The Abyss and Royal Reef sets are sold in the GRAM shop.</p>'];
  }

  /** Grinding crops into fish food, feeding every tank, and what the Fish Feeder is doing. */
  private feedHtml() {
    const st = this.store, d = st.data;
    const want = st.wantsFood.length, hungry = st.hungry.length;
    const caught = Object.keys(d.journal).length;
    const rows = CROPS.filter((c) => (d.crops[c.id] ?? 0) > 0).map((c) => {
      const n = d.crops[c.id];
      return `<div class="row"><i class="ic big">${icon.crop(c.color)}</i><div class="grow"><b>${c.name} ×${n}</b><small>1 → ${foodOf(c)} fish food · or sells for ${fmt(c.price * st.cropMult)}</small></div>
        <button class="btn" data-act="grind" data-arg="${c.id}:1">Grind 1</button><button class="btn" data-act="grind" data-arg="${c.id}:all">All</button></div>`;
    }).join('');
    const feeders = d.structs.filter((x) => x.type === 'feeder');
    const harvesters = d.structs.filter((x) => x.type === 'harvester');
    const auto = feeders.length
      ? `<p class="note">Fish Feeder${feeders.length > 1 ? 's' : ''} working: keeps ${Math.max(...feeders.map((f) => feederReserve(f.level)))} food ground from your produce (smallest crops first) and feeds any tank under half full.${harvesters.length ? ' Your Harvester keeps the beds picked and replanted.' : ' Add a Harvester (needs a Sprinkler) so the beds pick and replant themselves.'}</p>`
      : `<p class="note">Build a <b>Fish Feeder</b> (1×1, needs an Aquarium) to grind crops and feed the tanks for you. With sprinklers and a <b>Harvester</b> the whole farm runs itself.</p>`;
    return `<div class="row"><i class="ic big">${icon.fish('#e0705a')}</i><div class="grow"><b>${fmt(d.food)} fish food</b><small>${caught} tank${caught === 1 ? '' : 's'} · ${hungry ? `${hungry} hungry` : 'none hungry'} · ${want} could eat now</small></div>
        ${want && d.food >= 1 ? `<button class="btn buy" data-act="feedAll">Feed ${Math.min(want, Math.floor(d.food))}</button>` : ''}</div>
      ${auto}
      <p class="note">Grind produce into fish food</p>
      ${rows || '<p class="note">No produce in your bag. Harvest garden beds to make fish food.</p>'}`;
  }

  private helpHtml() {
    const step = (ic: string, title: string, text: string) =>
      `<div class="row"><i class="ic">${ic}</i><div class="grow"><b>${title}</b><small>${text}</small></div></div>`;
    return [
      step(icon.rod, 'Fish', 'Tap the water to cast. When the float dips, hold Strike! and reel. Keep the tension bar out of the red or the line snaps.'),
      step(icon.wood, 'Collect debris', 'Tap drifting wood and junk to hook it for wood, scrap and rope.'),
      step(icon.plus, 'Walk', 'Tap your deck to walk there, or use WASD / arrow keys.'),
      step(icon.cooler, 'Sell', 'Catches go in your cooler. Open the Bag and sell them for coins.'),
      step(icon.hammer, 'Build', 'Switch to Build, then tap a + to add platforms or wooden dock tiles, or tap a tile to place structures on it. Drag to pan the view.'),
      step(icon.boat, 'Sail', 'Built a Boathouse? Your own ship is moored beside it — tap it to upgrade and dress it up, or tap Sail to head out. Tap the water to steer, tap the deck to walk around it, Drop anchor to fish from the rail, and beach it by an island to go ashore. Autopilot sails you home.'),
      step(icon.fish('#e0705a'), 'Aquarium', 'Tap your Aquarium to walk inside: every fish you catch gets its own tank. Keep them fed with fish food ground from your crops, or let a Fish Feeder and a Harvester run it for you.'),
      step(icon.shop, 'Upgrade', 'Spend coins in the Shop on better rods, lures and boats, and grow your dock, to reach rarer fish and dragons.'),
      step(icon.rotate, 'Rotate the view', 'Tap the round arrow button (or press R) to turn the camera 90°. Pinch or scroll to zoom.'),
      `<button class="btn primary wide" data-act="close">Let’s fish!</button>`,
      `<p class="note">You can reopen this any time with the ? button.</p>`,
    ].join('');
  }

  private chips(c: Cost) {
    return Object.entries(c)
      .filter(([, v]) => v)
      .map(([m, v]) => {
        const have = m === 'coins' ? this.store.data.coins : this.store.data.mats[m as 'wood'];
        return `<span class="chip ${have < (v ?? 0) ? 'short' : ''}"><i class="ic">${ICON_OF[m]}</i>${fmt(v ?? 0)}</span>`;
      })
      .join('');
  }

  private costBtn(act: string, cost: Cost, label: string, arg = '') {
    const ok = this.store.canAfford(cost);
    return `<button class="btn buy" data-act="${act}" data-arg="${arg}" ${ok ? '' : 'disabled'}>${label}<span class="chips">${this.chips(cost)}</span></button>`;
  }

  // ------------------------------------------------------------ gear (Tackle Shop + Craft)
  /** The four upgrade ladders. Rod and hook start at the Workbench; the rest need a Tackle Shop. */
  private gearHtml() {
    const s = this.store, d = s.data;
    const level: Record<GearKind, number> = { rod: d.rod, reel: d.reel, lure: d.bait, hook: d.hook };
    const stat: Record<GearKind, (i: number) => string> = {
      rod: (i) => `cast ${RODS[i].range}m · line ×${RODS[i].line.toFixed(2)}`,
      reel: (i) => `reel ×${REELS[i].speed.toFixed(2)} · cools ×${REELS[i].recover.toFixed(2)}`,
      lure: (i) => `luck +${LURES[i].luck.toFixed(1)} · bites ${Math.round((1 - LURES[i].bite) * 100)}% faster`,
      hook: (i) => `haul ×${HOOKS[i].haul} · +${HOOKS[i].bonus} loot`,
    };
    const rows = (Object.keys(GEAR) as GearKind[]).map((kind) => {
      const ladder = GEAR[kind];
      const i = Math.min(level[kind], ladder.length) - 1;
      const next = s.nextGear(kind);
      const why = s.gearBlocked(kind);
      const right = !next
        ? '<span class="max">MAX</span>'
        : why
          ? `<small class="need">🔒 ${why}</small>`
          : this.costBtn('gear', next.tier.cost ?? {}, next.tier.shop === undefined ? 'Craft' : 'Buy', kind);
      return `<div class="row"><i class="ic big">${GEAR_ICON[kind]}</i><div class="grow">
        <b>${ladder[i].name} <small>Lv ${i + 1}/${ladder.length}</small></b>
        <small>${stat[kind](i)}</small>
        ${next ? `<small class="nextup">Next · <b>${next.tier.name}</b> — ${next.tier.info}</small>` : ''}
      </div>${right}</div>`;
    }).join('');
    const head = s.shopTier
      ? `<p class="note">Your Tackle Shop is Lv ${s.shopTier} and stocks gear up to tier ${s.shopTier + 2}. Upgrade it for the rest.</p>`
      : `<p class="note">A <b>Tackle Shop</b> (Build mode · 2×2 · ${this.chips(STRUCTS.tackle.cost)}) stocks the better rods, reels, lures and hooks. The first rungs can be crafted at a Workbench.</p>`;
    return head + rows + `<p class="note">Luck right now: <b>+${s.luck.toFixed(2)}</b> — lure ${s.lureTier.name}, bait shops, aquarium and dock all add to it. A Coral Nursery draws rare fish in close to the base. Rarer fish need both luck and the gear to hold them.</p>`;
  }

  private shopHtml() {
    const d = this.store.data;
    const tab = (id: string, label: string) => `<button data-act="tab" data-arg="${id}" class="${this.shopTab === id ? 'on' : ''}">${label}</button>`;
    const tabs = `<div class="tabs">${tab('gear', 'Gear')}${tab('seeds', 'Seeds')}${tab('boats', 'Boats')}${tab('dock', 'Dock')}${tab('hats', 'Hats')}${this.gram ? tab('gram', 'GRAM') : ''}</div>`;
    if (this.shopTab === 'gear') return tabs + this.gearHtml();
    if (this.shopTab === 'gram' && this.gram) return tabs + this.gramHtml(this.gram);
    if (this.shopTab === 'seeds') {
      return tabs + CROPS.map((c) => `<div class="row"><i class="ic big">${icon.crop(c.color)}</i><div class="grow"><b>${c.name} seeds <small>(have ${d.seeds[c.id] ?? 0})</small></b><small>Grows in ${Math.round(c.grow / 60)} min · sells for ${fmt(c.price)}</small></div>
        ${this.costBtn('seed', { coins: c.seed }, '+1', c.id)}${this.costBtn('seed5', { coins: c.seed * 5 }, '+5', c.id)}</div>`).join('');
    }
    if (this.shopTab === 'dock') return tabs + this.dockHtml();
    if (this.shopTab === 'hats') return tabs + this.hatsHtml();
    return tabs + this.boatsHtml();
  }

  private boatsHtml() {
    const d = this.store.data;
    const boats = d.boats.map((b, i) => {
      const next = b.level < BOAT_MAX_LEVEL ? this.costBtn('boatUp', boatUpgradeCost(b.level), `Lv ${b.level + 1}`, b.id) : '<span class="max">MAX</span>';
      const trip = boatTripSeconds(b.level);
      const pct = Math.round((((b.t ?? 0) % trip) / trip) * 100);
      return `<div class="row"><button class="swatch" style="background:${BOAT_COLORS[b.pal % 6]}" data-act="boatPaint" data-arg="${b.id}" title="Repaint"></button>
        <div class="grow"><b>${BOAT_NAMES[b.level - 1]} #${i + 1}</b>
          <small>Lv ${b.level} · ~${Math.round(this.store.boatRate(b.level))} materials every ${mmss(trip)}</small>
          <div class="bar prog"><i style="width:${pct}%"></i></div></div>${next}</div>`;
    }).join('');
    const slots = this.store.boatSlots;
    const buy = d.boats.length < slots
      ? `<div class="row"><i class="ic big">${icon.boat}</i><div class="grow"><b>New boat</b><small>Works salvage grounds and brings home wood, scrap and metal — even while you are away</small></div>${this.costBtn('buyBoat', boatCost(d.boats.length), 'Buy')}</div>`
      : `<p class="note">${slots ? `All ${slots} berths are full. Upgrade a Boathouse for another (max 6).` : 'Build a Boathouse (Build mode, 2×2) to own boats.'}</p>`;
    const mult = `<p class="note">Fleet haul bonus: <b>+${Math.round((this.store.boatMult - 1) * 100)}%</b> from boathouses, radio towers and dock length. Boats bring materials, never coins — coins come out of what you catch.</p>`;
    return `${boats}${buy}${mult}`;
  }

  private dockHtml() {
    const st = this.store, extra = st.extraDock;
    const built = st.data.structs.filter((x) => st.onDock(x)).length;
    return `<p class="note">Your dock has <b>${st.data.dock.length}</b> of ${MAX_DOCK_TILES} tiles. It is built the way platforms are: in Build mode, tap a brown <b>+</b> on the water beside the dock to add a tile, or tap a dock tile to put a building on it. Boathouses, markets, smokehouses and more all stand on planks.</p>
      <div class="row"><i class="ic big">${icon.dock}</i><div class="grow"><b>Next dock tile</b><small>${extra + 1 >= MAX_DOCK_TILES ? 'The dock is as big as the moorings allow.' : 'Cheaper than concrete, but wood and rope hungry — each tile costs more than the last.'}</small>
        <div class="chips">${extra + 1 >= MAX_DOCK_TILES ? '' : this.chips(st.nextDockCost)}</div></div><button class="btn" data-mode="build">Build</button></div>
      <div class="row"><div class="grow"><b>What this dock adds</b><small>Luck +${(dockLuckOf(extra)).toFixed(2)} from its bait tables and rod holders<br/>Boat haul +${Math.round(dockBoatOf(extra) * 100)}% from the crane and cleats — your whole fleet is on +${Math.round((st.boatMult - 1) * 100)}%<br/>${built} building${built === 1 ? '' : 's'} standing on it</small></div></div>
      <p class="note">A longer dock puts you over deeper water without buying a longer rod, and every open edge is a fishing spot. The deep-water species only bite well offshore — check the Journal for how far out each one lives.</p>`;
  }

  private bagHtml() {
    const d = this.store.data;
    const rows: string[] = [];
    const groups = new Map<string, { n: number; v: number; best: number }>();
    for (const [id, size, v] of d.cooler) {
      const g = groups.get(id) ?? { n: 0, v: 0, best: 0 };
      g.n++;
      g.v += v;
      g.best = Math.max(g.best, size);
      groups.set(id, g);
    }
    for (const [id, g] of groups) {
      const s = SPECIES_BY_ID[id];
      if (!s) continue;
      rows.push(`<div class="row"><i class="ic big fishic">${art(s)}</i><div class="grow"><b>${s.name} ×${g.n}</b><small style="color:${RARITY_COLOR[s.rarity]}">${s.rarity} · best ${g.best} cm</small></div><span class="val"><i class="ic">${icon.coin}</i>${fmt(g.v * this.store.sellMult)}</span></div>`);
    }
    if (d.smoked > 0) {
      rows.push(`<div class="row"><i class="ic big">${icon.fish('#c98a4b')}</i><div class="grow"><b>Smoked fish</b><small>cured in the smokehouse</small></div><span class="val"><i class="ic">${icon.coin}</i>${fmt(this.store.smokedValue)}</span></div>`);
    }
    for (const [id, n] of Object.entries(d.finds)) {
      const f = FIND_BY_ID[id];
      if (!n || !f?.value) continue;
      rows.push(`<div class="row"><i class="ic big">${icon.island}</i><div class="grow"><b>${f.name} ×${n}</b><small>${f.info}</small></div><span class="val"><i class="ic">${icon.coin}</i>${fmt(f.value * n * this.store.sellMult)}</span></div>`);
    }
    for (const [id, n] of Object.entries(d.crops)) {
      if (!n) continue;
      const c = CROP_BY_ID[id];
      if (!c) continue;
      rows.push(`<div class="row"><i class="ic big">${icon.crop(c.color)}</i><div class="grow"><b>${c.name} ×${n}</b><small>fresh produce</small></div><span class="val"><i class="ic">${icon.coin}</i>${fmt(c.price * n * this.store.cropMult)}</span></div>`);
    }
    const total = this.store.pendingValue;
    const bonus = this.store.sellMult > 1 ? ` <small>(market +${Math.round((this.store.sellMult - 1) * 100)}%)</small>` : '';
    const sell = total > 0 ? `<button class="btn primary wide" data-act="sell">Sell all for <i class="ic">${icon.coin}</i>${fmt(total)}${bonus}</button>` : '<p class="note">Catch fish or harvest crops, then sell them here. Selling is the only way coins come in.</p>';
    const seeds = Object.entries(d.seeds).filter(([, n]) => n > 0).map(([id, n]) => `<span class="chip"><i class="ic">${icon.crop(CROP_BY_ID[id]?.color ?? '#999')}</i>${CROP_BY_ID[id]?.name ?? id} ×${n}</span>`).join('');
    return `${rows.join('')}${sell}
      <div class="row"><div class="grow"><b>Materials</b><div class="chips">${this.chips({ ...d.mats })}<span class="chip"><i class="ic">${icon.water}</i>${d.water}/${this.store.waterCap}</span></div></div></div>
      <div class="row"><span class="swatch" style="background:linear-gradient(135deg, ${this.store.active.look.top} 55%, ${this.store.active.look.sash} 55%)"></span><div class="grow"><b>${this.store.active.name}</b><small>${this.store.active.perk?.text ?? 'The original — no perk'} · ${this.store.residents.length} living here</small></div><button class="btn" data-act="open" data-arg="crew">Crew</button></div>
      <div class="row"><i class="ic big">${icon.hat}</i><div class="grow"><b>${HATS.find((h) => h.id === d.hatId)?.name ?? 'Hat'}</b><small>${d.hat ? 'Wearing it' : 'Hair out'} · ${d.hats.length}/${HATS.filter((x) => hatShown(x, d.hats)).length} collected</small></div><button class="btn" data-act="open" data-arg="hats">Hats</button></div>
      ${this.rodSkinHtml()}
      <div class="row"><div class="grow"><b>Seeds</b><div class="chips">${seeds || '<small>None — buy some in the Shop.</small>'}</div></div></div>`;
  }

  private journalHtml() {
    const j = this.store.data.journal;
    const found = SPECIES.filter((s) => j[s.id]).length;
    const card = (s: Species) => {
      const e = j[s.id];
      return e
        ? `<div class="jcard" style="--rar:${RARITY_COLOR[s.rarity]}"><div class="fishart">${art(s)}</div><b>${s.name}</b><small>${s.rarity}</small><small>×${e.n} · best ${e.best}cm</small></div>`
        : `<div class="jcard unknown"><div class="fishart">${art(s)}</div><b>???</b><small style="color:${RARITY_COLOR[s.rarity]}">${s.rarity}</small><small>${requirement(s)}</small></div>`;
    };
    const groups = KIND_ORDER.map((kind) => {
      const list = SPECIES.filter((s) => s.kind === kind);
      if (!list.length) return '';
      const got = list.filter((s) => j[s.id]).length;
      return `<p class="note">${KIND_NAME[kind]} · ${got}/${list.length}</p><div class="grid">${list.map(card).join('')}</div>`;
    }).join('');
    const hv = this.store.data.harvests;
    const crops = CROPS.map((c) => `<div class="jcard ${hv[c.id] ? '' : 'unknown'}" style="--rar:#6fb34f"><div class="fishart">${icon.crop(hv[c.id] ? c.color : '#9aa39f')}</div><b>${hv[c.id] ? c.name : '???'}</b><small>${hv[c.id] ? `harvested ×${hv[c.id]}` : 'not grown yet'}</small></div>`).join('');
    const fl = this.store.data.foundLog;
    const finds = FINDS.map((f) => `<div class="jcard ${fl[f.id] ? '' : 'unknown'}" style="--rar:#e0922f"><div class="fishart">${icon.island}</div><b>${fl[f.id] ? f.name : '???'}</b><small>${fl[f.id] ? `found ×${fl[f.id]}` : f.minOff ? `islands ${f.minOff}m+ out` : 'on island beaches'}</small></div>`).join('');
    const got = new Set(this.store.data.ach);
    const achs = ACHIEVEMENTS.map((a) => `<div class="jcard ach ${got.has(a.id) ? '' : 'unknown'}" style="--rar:#e0b52f"><div class="ach-ic">${got.has(a.id) ? a.icon : '🔒'}</div><b>${a.name}</b><small>${a.info}</small></div>`).join('');
    const care = this.store.has('aquarium') ? ` · ${this.store.fedCount} tanks fed` : '';
    return `<p class="note">Discovered ${found}/${SPECIES.length} species${care} · aquarium luck +${this.store.aquariumLuck.toFixed(2)}</p>
      <p class="note">Achievements · ${ACHIEVEMENTS.filter((a) => got.has(a.id)).length}/${ACHIEVEMENTS.length}</p><div class="grid">${achs}</div>
      ${groups}<p class="note">Garden</p><div class="grid">${crops}</div>
      <p class="note">Island treasures · ${this.store.data.sea.charted.length} islands charted</p><div class="grid">${finds}</div>`;
  }

  private tileHtml() {
    const { i, j, dock } = this.ctx;
    if (i === undefined || j === undefined || this.store.layerAt(i, j) !== (dock ? 'dock' : 'deck') || this.store.structAt(i, j)) return '';
    const items = STRUCT_ORDER.map((t) => {
      const d = STRUCTS[t];
      const at = this.store.anchorFor(t, i, j);
      const blocks = !!at && !!dock && this.store.wouldBlockDock(t, at);
      const fits = at !== null && !blocks;
      const locked = d.requires && !this.store.has(d.requires) ? STRUCTS[d.requires].name : '';
      const heavy = dock && d.deckOnly;
      const why = this.store.isReserved(i, j) ? 'keep the stairs clear' : heavy ? 'too heavy for a dock' : blocks ? 'would block the dock' : `needs ${d.size}×${d.size} space`;
      const right = locked ? `<small class="need">🔒 needs ${locked}</small>` : fits ? this.costBtn('place', d.cost, 'Build', t) : `<small class="need">${why}</small>`;
      return `<div class="row ${fits && !locked ? '' : 'dim'}"><div class="grow"><b>${d.name} <small>${d.size}×${d.size} · up to Lv ${d.maxLevel}</small></b><small>${d.blurb}<br/>${d.effect(1)}</small></div>${right}</div>`;
    }).join('');
    return `${items}<button class="btn danger wide" data-act="${dock ? 'removeDockTile' : 'removeTile'}">${dock ? 'Remove this dock tile' : 'Remove this platform tile'}</button>`;
  }

  private expandHtml() {
    if (this.ctx.dock) {
      const n = this.store.data.dock.length;
      return `<div class="row"><i class="ic big">${icon.dock}</i><div class="grow"><b>Wooden dock tile</b><small>Floats at water level, joined to your dock. You have ${n} of ${MAX_DOCK_TILES} tiles — each one costs more than the last. Buildings fit on docks too.</small></div>${this.costBtn('expandDock', this.store.nextDockCost, 'Build')}</div>
        <p class="note">A long dock reaches deeper water without a better rod, and adds fishing spots, luck and boat haul.</p>`;
    }
    const n = this.store.data.tiles.length;
    return `<div class="row"><i class="ic big">${icon.platform}</i><div class="grow"><b>Concrete platform</b><small>Extends your base by one tile. You have ${n}${n >= 121 ? ' (max)' : ''} of 121 tiles — each one costs more than the last.</small></div>${this.costBtn('expand', this.store.nextTileCost, 'Build')}</div>
      <p class="note">Short on wood and rope? Hook drifting debris, or send a boat out for salvage.</p>`;
  }

  private structHtml(): [string, string] {
    const s = this.ctx.id ? this.store.structById(this.ctx.id) : undefined;
    if (!s) return ['', ''];
    const d = STRUCTS[s.type];
    const up = s.level < d.maxLevel
      ? `<div class="row"><div class="grow"><b>Upgrade to Lv ${s.level + 1}</b><small>${d.effect(s.level + 1)}</small></div>${this.costBtn('upgrade', upgradeCost(s.type, s.level), 'Upgrade', s.id)}</div>`
      : d.maxLevel > 1 ? '<p class="note">Max level reached — it’s a landmark now!</p>' : '';
    const shortcut = s.type === 'tackle' ? `<button class="btn primary wide" data-act="open" data-arg="tackle">Browse the gear</button>`
      : s.type === 'smoke' ? `<button class="btn primary wide" data-act="openSmoke" data-arg="${s.id}">Open the smokehouse</button>`
        : s.type === 'feeder' ? `<button class="btn primary wide" data-act="open" data-arg="feed">Fish food &amp; feeding</button>`
          : s.type === 'aquarium' && this.mode === 'play' ? `<button class="btn primary wide" data-act="enterAquarium">Go inside</button>` : '';
    const colorable = !['bed', 'lantern', 'net'].includes(s.type);
    const swatches = PALETTES.map((p, i) => `<button class="swatch ${i === s.pal ? 'on' : ''}" title="${p.name}" style="background:linear-gradient(135deg, ${p.wall} 50%, ${p.accent} 50%)" data-act="paint" data-arg="${i}"></button>`).join('');
    const body = `<p class="note">${d.effect(s.level)}</p>${shortcut}${up}
      ${colorable ? `<div class="row"><div class="grow"><b>Colors</b><div class="swatches">${swatches}</div></div></div>` : ''}
      <div class="row actions"><button class="btn" data-act="rotate"><i class="ic">${icon.rotate}</i> Rotate</button>${s.id === 'home' ? '' : '<button class="btn danger" data-act="removeStruct">Remove (½ refund)</button>'}</div>`;
    return [`${d.name}${d.maxLevel > 1 ? ` · Lv ${s.level}/${d.maxLevel}` : ''}`, body];
  }

  private bedHtml(): [string, string] {
    const s = this.ctx.id ? this.store.structById(this.ctx.id) : undefined;
    if (!s) return ['', ''];
    const owned = CROPS.filter((c) => (this.store.data.seeds[c.id] ?? 0) > 0);
    const body = owned.length
      ? owned.map((c) => `<div class="row"><i class="ic big">${icon.crop(c.color)}</i><div class="grow"><b>${c.name} <small>×${this.store.data.seeds[c.id]}</small></b><small>${Math.round(c.grow / 60)} min · needs ~3 waterings · sells ${fmt(c.price)}</small></div><button class="btn buy" data-act="plant" data-arg="${c.id}">Plant</button></div>`).join('')
      : '<p class="note">No seeds. Buy some in the Shop, or find them in crates.</p><button class="btn primary wide" data-act="open" data-arg="shop">Open Shop</button>';
    return ['Plant seeds', body];
  }

  private tierRow(n: number, name: string, done: boolean, what: string) {
    return `<div class="tier ${done ? 'done' : ''}"><span>${done ? '✓' : n}</span><div><b>${name}</b><small>${what}</small></div></div>`;
  }

  private craftHtml() {
    const s = this.store, d = s.data;
    const tiers = `<div class="tiers">
      ${this.tierRow(1, 'Workbench', s.has('workbench'), 'rope, first rods and hooks')}
      ${this.tierRow(2, 'Smelter', s.has('smelter'), 'scrap → metal')}
      ${this.tierRow(3, 'Tackle Shop', s.has('tackle'), 'the whole gear ladder')}</div>`;
    if (!s.has('workbench'))
      return `${tiers}<p class="note">Build a <b>Workbench</b> (Build mode · 1×1 · ${this.chips(STRUCTS.workbench.cost)}) to start crafting. Palm fronds and kelp give fiber.</p>`;
    const rope = (n: number) => this.costBtn('rope', scaleCost(ROPE_RECIPE, n), `×${n}`, String(n));
    return `${tiers}
      <p class="note">Materials</p>
      <div class="row"><i class="ic big">${icon.rope}</i><div class="grow"><b>Rope</b><small>Twist 3 fiber into rope · have ${d.mats.rope}</small></div>${rope(1)}${rope(5)}${rope(20)}</div>
      <div class="row"><i class="ic big">${icon.metal}</i><div class="grow"><b>Metal</b><small>${s.has('smelter') ? 'Tap your Smelter to melt scrap into metal.' : 'Build a Smelter to melt scrap into metal.'} · have ${d.mats.metal}</small></div></div>
      <div class="row"><i class="ic big">${icon.pearl}</i><div class="grow"><b>Pearls &amp; dragon scales</b><small>Only from legendary catches, dragons and sunken chests — the top of every gear ladder needs them.${this.gram ? ' Dragon scales are also in the GRAM shop.' : ''} Have ${d.mats.pearl} pearls, ${d.mats.scale} scales.</small></div></div>
      <p class="note">Gear</p>${this.gearHtml()}`;
  }

  private smelterHtml() {
    const s = this.ctx.id ? this.store.structById(this.ctx.id) : undefined;
    if (!s) return '';
    const q = s.smelt?.q ?? 0;
    const each = SMELT_SECONDS[s.level - 1] ?? 15;
    const pct = q ? Math.round(((s.smelt?.t ?? 0) / each) * 100) : 0;
    const cap = 10 + 5 * (s.level - 1);
    return `<div class="row"><i class="ic big">${icon.metal}</i><div class="grow"><b>${q ? `Smelting… ${q} queued` : 'Cold furnace'}</b>
        <small>${this.chips(SMELT_COST)} → 1 metal · ${each}s each · holds ${cap} · have ${this.store.data.mats.metal} metal</small>
        ${q ? `<div class="bar prog"><i style="width:${pct}%"></i></div>` : ''}</div></div>
      <div class="row actions">${this.costBtn('smelt', SMELT_COST, 'Smelt ×1', '1')}${this.costBtn('smelt', scaleCost(SMELT_COST, 5), '×5', '5')}${this.costBtn('smelt', scaleCost(SMELT_COST, 10), '×10', '10')}</div>
      <p class="note">Metal runs through everything: hooks, rods, reels, sprinklers, boathouses, the Aquarium and the Dragon Shrine.</p>`;
  }

  private smokeHtml() {
    const s = this.ctx.id ? this.store.structById(this.ctx.id) : undefined;
    if (!s) return '';
    const total = smokeSeconds(s.level);
    const batch = smokeBatch(s.level);
    if (s.cure) {
      const pct = Math.round((s.cure.t / total) * 100);
      const left = Math.max(0, Math.ceil(total - s.cure.t));
      return `<div class="row"><i class="ic big">${icon.fish('#c98a4b')}</i><div class="grow"><b>Curing ${s.cure.n} fish…</b>
        <small>${mmss(left)} left · will be worth ${fmt(Math.round(s.cure.value * smokeMult(s.level) * this.store.sellMult))} coins</small>
        <div class="bar prog"><i style="width:${pct}%"></i></div></div></div>
        <p class="note">It keeps curing while the app is closed. Come back and sell from your Bag.</p>`;
    }
    const have = this.store.data.cooler.length;
    const take = Math.min(batch, have);
    const preview = [...this.store.data.cooler].sort((a, b) => b[2] - a[2]).slice(0, take).reduce((acc, c) => acc + c[2], 0);
    return `<div class="row"><i class="ic big">${icon.fish('#c98a4b')}</i><div class="grow"><b>Cold smoker</b>
        <small>Takes your ${batch} best fish and cures them for ${mmss(total)} at ×${smokeMult(s.level).toFixed(2)} value. Cooler: ${have}/${this.store.coolerCap}.</small></div></div>
      ${take > 0
        ? `<button class="btn primary wide" data-act="cure" data-arg="${s.id}">Cure ${take} fish <small>${fmt(Math.round(preview * this.store.sellMult))} → ${fmt(Math.round(preview * smokeMult(s.level) * this.store.sellMult))}</small></button>`
        : '<p class="note">Nothing in the cooler yet — go catch something.</p>'}
      <p class="note">Smoking is where a big haul turns into real money, and it keeps working offline.</p>`;
  }

  hideLoading() {
    const l = document.getElementById('loading');
    if (l) {
      l.classList.add('done');
      setTimeout(() => l.remove(), 600);
    }
  }
}
