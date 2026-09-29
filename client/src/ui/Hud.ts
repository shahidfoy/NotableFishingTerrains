// DOM overlay: resources, mode bar, contextual hint + action button, fight meter, bottom sheets
// (shop / bag / journal / build / structure / seed picker), catch card, toasts, floaters.

import {
  BAIT_COST, BAIT_NAMES, BOAT_COLORS, BOAT_NAMES, CROPS, CROP_BY_ID, Cost, HOOK_COST, HOOK_INFO, HOOK_NAMES, PALETTES, RARITY_COLOR,
  ROD_CRAFT, ROD_NAMES, ROD_RANGE, ROPE_RECIPE, SMELT_COST, SMELT_SECONDS, SPECIES, SPECIES_BY_ID, STRUCTS, STRUCT_ORDER,
  boatCost, boatUpgradeCost, scaleCost, upgradeCost,
} from '../data/content';
import type { CatchInfo, FightView } from '../fishing/Fishing';
import { Store } from '../state/Store';
import { backButton } from '../telegram';
import { icon } from './icons';

export type Mode = 'play' | 'build';
export type SheetKind = 'shop' | 'bag' | 'journal' | 'tile' | 'expand' | 'struct' | 'bed' | 'craft' | 'smelter';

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
const ICON_OF: Record<string, string> = { coins: icon.coin, wood: icon.wood, scrap: icon.scrap, rope: icon.rope, fiber: icon.fiber, metal: icon.metal };

export class Hud {
  private el: HTMLElement;
  private q = (s: string) => this.el.querySelector(s) as HTMLElement;
  private hintEl: HTMLElement;
  private actionBtn: HTMLButtonElement;
  private fightEl: HTMLElement;
  private sheet: HTMLElement;
  private toastEl: HTMLElement;
  private floatLayer: HTMLElement;
  private open: SheetKind | null = null;
  private shopTab: 'gear' | 'seeds' | 'boats' = 'gear';
  /** Sheet context: the tapped tile or structure. */
  ctx: { i?: number; j?: number; id?: string } = {};
  mode: Mode = 'play';

  constructor(app: HTMLElement, private store: Store, private hd: HudHandlers) {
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
            <span data-waterwrap><i class="ic">${icon.water}</i><b data-water>0</b></span>
          </div>
        </div>
        <button class="pill cooler" data-act="open" data-arg="bag"><i class="ic">${icon.cooler}</i><b data-cooler>0</b></button>
      </div>
      <div class="fight hidden">
        <div class="meter"><span>Tension</span><div class="bar"><i data-tension></i></div></div>
        <div class="meter"><span>Distance</span><div class="bar dist"><i data-progress></i><em data-fishicon>${icon.fish('#3a3024')}</em></div></div>
      </div>
      <div class="floaters"></div>
      <div class="bottom">
        <div class="hintrow"><div class="hint"></div><button class="actionbtn hidden"></button></div>
        <nav class="modes">
          <button data-mode="play"><i class="ic">${icon.rod}</i><span>Play</span></button>
          <button data-mode="build"><i class="ic">${icon.hammer}</i><span>Build</span></button>
          <button data-act="open" data-arg="craft"><i class="ic">${icon.anvil}</i><span>Craft</span></button>
          <button data-act="open" data-arg="shop"><i class="ic">${icon.shop}</i><span>Shop</span></button>
          <button data-act="open" data-arg="bag"><i class="ic">${icon.bag}</i><span>Bag</span></button>
          <button data-act="open" data-arg="journal"><i class="ic">${icon.book}</i><span>Journal</span></button>
        </nav>
      </div>
      <div class="sheet hidden"><div class="sheet-inner"></div></div>
      <div class="toast hidden"></div>
    </div>`);
    app.appendChild(this.el);
    this.hintEl = this.q('.hint');
    this.actionBtn = this.q('.actionbtn') as HTMLButtonElement;
    this.fightEl = this.q('.fight');
    this.sheet = this.q('.sheet');
    this.toastEl = this.q('.toast');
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
      if (act === 'tab') {
        this.shopTab = arg as typeof this.shopTab;
        return this.renderSheet();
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
    const inc = this.store.income;
    this.q('[data-income]').textContent = inc > 0 ? `+${inc.toFixed(1)}/s` : '';
    this.q('[data-wood]').textContent = String(d.mats.wood);
    this.q('[data-fiber]').textContent = String(d.mats.fiber);
    this.q('[data-metal]').textContent = String(d.mats.metal);
    this.q('[data-metalwrap]').classList.toggle('hidden', !d.mats.metal && !this.store.has('smelter'));
    this.q('[data-scrap]').textContent = String(d.mats.scrap);
    this.q('[data-rope]').textContent = String(d.mats.rope);
    this.q('[data-water]').textContent = `${d.water}/${this.store.waterCap}`;
    this.q('[data-waterwrap]').classList.toggle('hidden', this.store.waterCap === 0);
    this.q('[data-cooler]').textContent = `${d.cooler.length}/${this.store.coolerCap}`;
    this.q('.pill.cooler').classList.toggle('full', d.cooler.length >= this.store.coolerCap);
    if (this.open) this.renderSheet();
  }

  setMode(m: Mode) {
    this.mode = m;
    this.q('[data-mode="play"]').classList.toggle('on', m === 'play');
    this.q('[data-mode="build"]').classList.toggle('on', m === 'build');
    this.el.classList.toggle('build', m === 'build');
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

  toast(msg: string, tone: 'good' | 'bad' | 'info' = 'info') {
    this.toastEl.textContent = msg;
    this.toastEl.className = `toast ${tone}`;
    const el = this.toastEl as unknown as { _t: number };
    clearTimeout(el._t);
    el._t = window.setTimeout(() => this.toastEl.classList.add('hidden'), 2400);
  }

  // ------------------------------------------------------------ floaters
  private floaters: { el: HTMLElement; t: number; world: { x: number; y: number; z: number } }[] = [];

  floatAt(world: { x: number; y: number; z: number }, text: string, cls = 'coin') {
    const el = h(`<div class="floater ${cls}">${text}</div>`);
    this.floatLayer.appendChild(el);
    this.floaters.push({ el, t: 0, world: { ...world } });
  }

  frame(dt: number, project: (p: { x: number; y: number; z: number }) => { x: number; y: number; visible: boolean }) {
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
  showCatch(info: CatchInfo, res: { kept: boolean; firstTime: boolean; record: boolean }) {
    const s = info.species;
    const card = h(`<div class="catch">
      <div class="card" style="--rar:${RARITY_COLOR[s.rarity]}">
        ${res.firstTime ? '<div class="ribbon">New species!</div>' : res.record ? '<div class="ribbon">New record!</div>' : ''}
        <div class="rar">${s.rarity}</div>
        <div class="fishart">${icon.fish(s.color)}</div>
        <h2>${s.name}</h2>
        <div class="stats"><span>${Math.round(info.size)} cm</span><span><i class="ic">${icon.coin}</i>${Math.round(info.value * this.store.sellMult)}</span></div>
        <p>${res.kept ? 'Added to your cooler.' : 'Cooler full — released it. Sell from your Bag!'}</p>
        <button class="btn primary" data-act="dismissCatch">Nice!</button>
      </div></div>`);
    this.el.appendChild(card);
    const close = () => card.remove();
    card.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-act="dismissCatch"]') || e.target === card) close();
    });
    setTimeout(close, 4500);
  }

  // ------------------------------------------------------------ sheets
  openSheet(kind: SheetKind, ctx?: { i?: number; j?: number; id?: string }) {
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
    backButton.hide();
    this.hd.closed(kind);
  }

  get sheetOpen() {
    return this.open;
  }

  private renderSheet() {
    const inner = this.sheet.querySelector('.sheet-inner') as HTMLElement;
    const scroll = inner.querySelector('.body')?.scrollTop ?? 0;
    const views: Record<SheetKind, () => [string, string]> = {
      shop: () => ['Shop', this.shopHtml()],
      bag: () => ['Bag', this.bagHtml()],
      journal: () => ['Journal', this.journalHtml()],
      tile: () => ['Build here', this.tileHtml()],
      expand: () => ['New platform', this.expandHtml()],
      struct: () => this.structHtml(),
      bed: () => this.bedHtml(),
      craft: () => ['Craft', this.craftHtml()],
      smelter: () => ['Smelter', this.smelterHtml()],
    };
    if (!this.open) return;
    const [title, body] = views[this.open]();
    if (!body) return this.closeSheet();
    inner.innerHTML = `<header><h1>${title}</h1><button class="x" data-act="close">${icon.close}</button></header><div class="body">${body}</div>`;
    (inner.querySelector('.body') as HTMLElement).scrollTop = scroll;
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

  private shopHtml() {
    const d = this.store.data;
    const tab = (id: string, label: string) => `<button data-act="tab" data-arg="${id}" class="${this.shopTab === id ? 'on' : ''}">${label}</button>`;
    const tabs = `<div class="tabs">${tab('gear', 'Gear')}${tab('seeds', 'Seeds')}${tab('boats', 'Boats')}</div>`;
    if (this.shopTab === 'gear') {
      const bc = BAIT_COST[d.bait - 1];
      return `${tabs}
        <div class="row"><i class="ic big">${icon.rod}</i><div class="grow"><b>${ROD_NAMES[d.rod - 1]}</b><small>Rod upgrades are crafted — open <b>Craft</b> (needs a Workbench).</small></div></div>
        <div class="row"><i class="ic big">${icon.fish('#d9c56b')}</i><div class="grow"><b>${BAIT_NAMES[d.bait - 1]} bait</b><small>Lv ${d.bait} · quicker bites, rarer fish</small></div>
          ${bc !== undefined ? this.costBtn('bait', { coins: bc }, BAIT_NAMES[d.bait]) : '<span class="max">MAX</span>'}</div>`;
    }
    if (this.shopTab === 'seeds') {
      return tabs + CROPS.map((c) => `<div class="row"><i class="ic big">${icon.crop(c.color)}</i><div class="grow"><b>${c.name} seeds <small>(have ${d.seeds[c.id] ?? 0})</small></b><small>Grows in ${Math.round(c.grow / 60)} min · sells for ${c.price}</small></div>
        ${this.costBtn('seed', { coins: c.seed }, '+1', c.id)}${this.costBtn('seed5', { coins: c.seed * 5 }, '+5', c.id)}</div>`).join('');
    }
    const boats = d.boats.map((b, i) => {
      const next = b.level < 5 ? this.costBtn('boatUp', { coins: boatUpgradeCost(b.level) }, `Lv ${b.level + 1}`, b.id) : '<span class="max">MAX</span>';
      return `<div class="row"><button class="swatch" style="background:${BOAT_COLORS[b.pal % 6]}" data-act="boatPaint" data-arg="${b.id}" title="Repaint"></button>
        <div class="grow"><b>${BOAT_NAMES[b.level - 1]} #${i + 1}</b><small>Lv ${b.level} · +${this.store.boatRate(b.level).toFixed(2)}/s</small></div>${next}</div>`;
    }).join('');
    const slots = this.store.boatSlots;
    const buy = d.boats.length < slots
      ? `<div class="row"><i class="ic big">${icon.boat}</i><div class="grow"><b>New boat</b><small>Fishes the open sea and earns while you're away</small></div>${this.costBtn('buyBoat', { coins: boatCost(d.boats.length) }, 'Buy')}</div>`
      : `<p class="note">${slots ? `All ${slots} boat slots used. Upgrade a Boathouse for more (max 4).` : 'Build a Boathouse (Build mode, 2×2) to own fishing boats.'}</p>`;
    return `${tabs}${boats}${buy}`;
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
      rows.push(`<div class="row"><i class="ic big fishic">${icon.fish(s.color)}</i><div class="grow"><b>${s.name} ×${g.n}</b><small style="color:${RARITY_COLOR[s.rarity]}">${s.rarity} · best ${g.best} cm</small></div><span class="val"><i class="ic">${icon.coin}</i>${fmt(g.v * this.store.sellMult)}</span></div>`);
    }
    for (const [id, n] of Object.entries(d.crops)) {
      if (!n) continue;
      const c = CROP_BY_ID[id];
      rows.push(`<div class="row"><i class="ic big">${icon.crop(c.color)}</i><div class="grow"><b>${c.name} ×${n}</b><small>fresh produce</small></div><span class="val"><i class="ic">${icon.coin}</i>${fmt(c.price * n * this.store.sellMult)}</span></div>`);
    }
    const total = this.store.coolerValue + this.store.cropValue;
    const bonus = this.store.sellMult > 1 ? ` <small>(market +${Math.round((this.store.sellMult - 1) * 100)}%)</small>` : '';
    const sell = total > 0 ? `<button class="btn primary wide" data-act="sell">Sell all for <i class="ic">${icon.coin}</i>${fmt(total)}${bonus}</button>` : '<p class="note">Catch fish or harvest crops, then sell them here.</p>';
    const seeds = Object.entries(d.seeds).filter(([, n]) => n > 0).map(([id, n]) => `<span class="chip"><i class="ic">${icon.crop(CROP_BY_ID[id].color)}</i>${CROP_BY_ID[id].name} ×${n}</span>`).join('');
    return `${rows.join('')}${sell}
      <div class="row"><div class="grow"><b>Materials</b><div class="chips">${this.chips({ ...d.mats })}<span class="chip"><i class="ic">${icon.water}</i>${d.water}/${this.store.waterCap}</span></div></div></div>
      <div class="row"><i class="ic big">${icon.hat}</i><div class="grow"><b>Bamboo hat</b><small>${d.hat ? 'Wearing it' : 'Hair out'}</small></div><button class="btn" data-act="hat">${d.hat ? 'Take off' : 'Put on'}</button></div>
      <div class="row"><div class="grow"><b>Seeds</b><div class="chips">${seeds || '<small>None — buy some in the Shop.</small>'}</div></div></div>`;
  }

  private journalHtml() {
    const j = this.store.data.journal;
    const found = SPECIES.filter((s) => j[s.id]).length;
    const fish = SPECIES.map((s) => {
      const e = j[s.id];
      return e
        ? `<div class="jcard" style="--rar:${RARITY_COLOR[s.rarity]}"><div class="fishart">${icon.fish(s.color)}</div><b>${s.name}</b><small>${s.rarity}</small><small>×${e.n} · best ${e.best}cm</small></div>`
        : `<div class="jcard unknown"><div class="fishart">${icon.fish('#9aa39f')}</div><b>???</b><small>${s.rarity}</small><small>needs ${s.minDepth}m+ water</small></div>`;
    }).join('');
    const hv = this.store.data.harvests;
    const crops = CROPS.map((c) => `<div class="jcard ${hv[c.id] ? '' : 'unknown'}" style="--rar:#6fb34f"><div class="fishart">${icon.crop(hv[c.id] ? c.color : '#9aa39f')}</div><b>${hv[c.id] ? c.name : '???'}</b><small>${hv[c.id] ? `harvested ×${hv[c.id]}` : 'not grown yet'}</small></div>`).join('');
    return `<p class="note">Fish: ${found}/${SPECIES.length} discovered</p><div class="grid">${fish}</div><p class="note">Garden</p><div class="grid">${crops}</div>`;
  }

  private tileHtml() {
    const { i, j } = this.ctx;
    if (i === undefined || j === undefined || !this.store.hasTile(i, j) || this.store.structAt(i, j)) return '';
    const items = STRUCT_ORDER.map((t) => {
      const d = STRUCTS[t];
      const fits = this.store.anchorFor(t, i, j) !== null;
      const locked = d.requires && !this.store.has(d.requires) ? STRUCTS[d.requires].name : '';
      const right = locked ? `<small class="need">🔒 needs ${locked}</small>` : fits ? this.costBtn('place', d.cost, 'Build', t) : '<small class="need">needs 2×2 space</small>';
      return `<div class="row ${fits && !locked ? '' : 'dim'}"><div class="grow"><b>${d.name} <small>${d.size}×${d.size}</small></b><small>${d.blurb}<br/>${d.effect(1)}</small></div>${right}</div>`;
    }).join('');
    return `${items}<button class="btn danger wide" data-act="removeTile">Remove this platform tile</button>`;
  }

  private expandHtml() {
    return `<div class="row"><i class="ic big">${icon.platform}</i><div class="grow"><b>Concrete platform</b><small>Extends your base by one tile. Your ${this.store.data.tiles.length}${this.store.data.tiles.length >= 121 ? ' (max)' : ''} tiles · max 11×11.</small></div>${this.costBtn('expand', this.store.nextTileCost, 'Build')}</div>
      <p class="note">Hook drifting debris for wood, scrap and rope.</p>`;
  }

  private structHtml(): [string, string] {
    const s = this.ctx.id ? this.store.structById(this.ctx.id) : undefined;
    if (!s) return ['', ''];
    const d = STRUCTS[s.type];
    const up = s.level < d.maxLevel
      ? `<div class="row"><div class="grow"><b>Upgrade to Lv ${s.level + 1}</b><small>${d.effect(s.level + 1)}</small></div>${this.costBtn('upgrade', upgradeCost(s.type, s.level), 'Upgrade', s.id)}</div>`
      : d.maxLevel > 1 ? '<p class="note">Max level reached — it’s a landmark now!</p>' : '';
    const colorable = !['bed', 'lantern', 'net'].includes(s.type);
    const swatches = PALETTES.map((p, i) => `<button class="swatch ${i === s.pal ? 'on' : ''}" title="${p.name}" style="background:linear-gradient(135deg, ${p.wall} 50%, ${p.accent} 50%)" data-act="paint" data-arg="${i}"></button>`).join('');
    const body = `<p class="note">${d.effect(s.level)}</p>${up}
      ${colorable ? `<div class="row"><div class="grow"><b>Colors</b><div class="swatches">${swatches}</div></div></div>` : ''}
      <div class="row actions"><button class="btn" data-act="rotate"><i class="ic">${icon.rotate}</i> Rotate</button>${s.id === 'home' ? '' : '<button class="btn danger" data-act="removeStruct">Remove (½ refund)</button>'}</div>`;
    return [`${d.name}${d.maxLevel > 1 ? ` · Lv ${s.level}` : ''}`, body];
  }

  private bedHtml(): [string, string] {
    const s = this.ctx.id ? this.store.structById(this.ctx.id) : undefined;
    if (!s) return ['', ''];
    const owned = CROPS.filter((c) => (this.store.data.seeds[c.id] ?? 0) > 0);
    const body = owned.length
      ? owned.map((c) => `<div class="row"><i class="ic big">${icon.crop(c.color)}</i><div class="grow"><b>${c.name} <small>×${this.store.data.seeds[c.id]}</small></b><small>${Math.round(c.grow / 60)} min · needs ~3 waterings · sells ${c.price}</small></div><button class="btn buy" data-act="plant" data-arg="${c.id}">Plant</button></div>`).join('')
      : '<p class="note">No seeds. Buy some in the Shop, or find them in crates.</p><button class="btn primary wide" data-act="open" data-arg="shop">Open Shop</button>';
    return ['Plant seeds', body];
  }

  private tierRow(n: number, name: string, done: boolean, what: string) {
    return `<div class="tier ${done ? 'done' : ''}"><span>${done ? '✓' : n}</span><div><b>${name}</b><small>${what}</small></div></div>`;
  }

  private craftHtml() {
    const s = this.store, d = s.data;
    const tiers = `<div class="tiers">
      ${this.tierRow(1, 'Workbench', s.has('workbench'), 'rope, hooks, rod upgrades')}
      ${this.tierRow(2, 'Smelter', s.has('smelter'), 'scrap → metal')}
      ${this.tierRow(3, 'Sprinkler', s.has('sprinkler'), 'auto-watering')}</div>`;
    if (!s.has('workbench'))
      return `${tiers}<p class="note">Build a <b>Workbench</b> (Build mode · 1×1 · ${this.chips(STRUCTS.workbench.cost)}) to start crafting. Palm fronds give fiber.</p>`;
    const rope = (n: number) => this.costBtn('rope', scaleCost(ROPE_RECIPE, n), `×${n}`, String(n));
    const hookCost = HOOK_COST[d.hook - 1];
    const rodCost = ROD_CRAFT[d.rod - 1];
    return `${tiers}
      <p class="note">Materials</p>
      <div class="row"><i class="ic big">${icon.rope}</i><div class="grow"><b>Rope</b><small>Twist 3 fiber into rope · have ${d.mats.rope}</small></div>${rope(1)}${rope(5)}</div>
      <div class="row"><i class="ic big">${icon.metal}</i><div class="grow"><b>Metal</b><small>${s.has('smelter') ? 'Tap your Smelter to melt scrap into metal.' : 'Build a Smelter to melt scrap into metal.'} · have ${d.mats.metal}</small></div></div>
      <p class="note">Tools</p>
      <div class="row"><i class="ic big">${icon.anvil}</i><div class="grow"><b>${HOOK_NAMES[d.hook - 1]}</b><small>${HOOK_INFO[d.hook - 1]}${hookCost ? `<br/>Next: ${HOOK_NAMES[d.hook]} — ${HOOK_INFO[d.hook]}` : ''}</small></div>
        ${hookCost ? this.costBtn('hook', hookCost, 'Craft') : '<span class="max">MAX</span>'}</div>
      <div class="row"><i class="ic big">${icon.rod}</i><div class="grow"><b>${ROD_NAMES[d.rod - 1]}</b><small>Lv ${d.rod} · range ${ROD_RANGE[d.rod - 1]}m${rodCost ? `<br/>Next: ${ROD_NAMES[d.rod]} · stronger line, faster reel` : ''}</small></div>
        ${rodCost ? this.costBtn('rod', rodCost, 'Craft') : '<span class="max">MAX</span>'}</div>`;
  }

  private smelterHtml() {
    const s = this.ctx.id ? this.store.structById(this.ctx.id) : undefined;
    if (!s) return '';
    const q = s.smelt?.q ?? 0;
    const each = SMELT_SECONDS[s.level - 1] ?? 15;
    const pct = q ? Math.round(((s.smelt?.t ?? 0) / each) * 100) : 0;
    return `<div class="row"><i class="ic big">${icon.metal}</i><div class="grow"><b>${q ? `Smelting… ${q} queued` : 'Cold furnace'}</b>
        <small>${this.chips(SMELT_COST)} → 1 metal · ${each}s each · have ${this.store.data.mats.metal} metal</small>
        ${q ? `<div class="bar prog"><i style="width:${pct}%"></i></div>` : ''}</div></div>
      <div class="row actions">${this.costBtn('smelt', SMELT_COST, 'Smelt ×1', '1')}${this.costBtn('smelt', scaleCost(SMELT_COST, 5), 'Smelt ×5', '5')}</div>
      <p class="note">Metal unlocks the Metal Hook, better rods, Sprinklers, Boathouse, Smokehouse and Radio Tower.</p>`;
  }

  hideLoading() {
    const l = document.getElementById('loading');
    if (l) {
      l.classList.add('done');
      setTimeout(() => l.remove(), 600);
    }
  }
}
