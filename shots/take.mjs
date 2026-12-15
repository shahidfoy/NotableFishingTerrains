import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 430, height: 860 }, deviceScaleFactor: 1 });
page.on('console', (m) => console.log('[page]', m.type(), m.text()));
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
const wait = (ms) => page.waitForTimeout(ms);
const shot = async (name) => { await page.screenshot({ path: OUT + name + '.png', timeout: 180000 }); console.log('saved', name); };

await page.goto('http://localhost:5173/?slot=shots&hour=13');
await page.waitForFunction(() => window.game?.store && window.game.hud, null, { timeout: 60000 });
await wait(2500);

const info = await page.evaluate(async () => {
  const g = window.game, s = g.store, d = s.data;
  const C = await import('/src/data/content.ts');
  const C2 = await import('/src/data/decor.ts');
  d.coins = 1e7;
  for (const m of Object.keys(d.mats)) d.mats[m] = 5000;
  const log = [];
  // grow the platform with the game's own rules
  for (let r = 1; r <= 5; r++) for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (!d.tiles.includes(`${i},${j}`)) s.addTile(i, j);
  const tiles = () => d.tiles.map((k) => k.split(',').map(Number));
  const place = (type) => {
    for (const [i, j] of tiles()) { const r = s.place(type, i, j); if (r.ok) return d.structs[d.structs.length - 1]; }
    log.push('could not place ' + type); return null;
  };
  for (const t of ['workbench', 'smelter', 'garden', 'market', 'sprinkler']) place(t);
  log.push('tiles ' + d.tiles.length);
  const aq = place('aquarium');
  const feeder = place('feeder');
  const harv = place('harvester');
  // beds near the harvester, some ripe
  for (let n = 0; n < 4; n++) {
    const b = place('bed');
    if (b) b.crop = { id: C.CROPS[n % 3].id, growth: n < 2 ? 1 : 0.4, wet: 100 };
  }
  // a journal: most species caught, a few hungry, the rest empty tanks
  const sp = C.SPECIES;
  d.journal = {}; d.tanks = {};
  sp.forEach((x, k) => {
    if (k % 4 === 3) return;
    d.journal[x.id] = { n: 1 + (k % 5), best: 40 + k * 3 };
    d.tanks[x.id] = k % 7 === 2 ? 0 : (k % 3 + 1) * 2400;
  });
  d.decor = C2.DECOR.map((x) => x.id);
  const caughtIds = Object.keys(d.journal);
  const bySpecies = Object.fromEntries(sp.map((x) => [x.id, x]));
  const big = caughtIds.filter((id) => ['legendary', 'mythic'].includes(bySpecies[id].rarity));
  const wide = caughtIds.filter((id) => ['rare', 'epic'].includes(bySpecies[id].rarity));
  const looks = [
    { sand: 'abysssand', prop: 'vent', light: 'abyssglow' },
    { sand: 'pearlsand', prop: 'palace', light: 'golden' },
    { sand: 'coralsand', prop: 'coral', light: 'neon' },
    { sand: 'volcanic', prop: 'wreck', light: 'moon' },
    { prop: 'castle', light: 'sunset' },
    { sand: 'pebbles', prop: 'chest' },
  ];
  d.tankLook = {};
  [...big, ...wide].slice(0, 14).forEach((id, n) => { d.tankLook[id] = looks[n % looks.length]; });
  // shared tanks: four small fish and a rare one; and a grand tank of big creatures
  const R = Object.fromEntries(sp.map((x) => [x.id, x.rarity]));
  const small = caughtIds.filter((id) => ['common', 'uncommon'].includes(R[id]));
  const epicIds = caughtIds.filter((id) => R[id] === 'epic' || R[id] === 'rare');
  const legIds = caughtIds.filter((id) => R[id] === 'legendary' || R[id] === 'mythic');
  const j1 = s.joinTank(small[0], small[1]);
  s.joinTank(j1.key, small[2]); s.joinTank(j1.key, small[3]);
  const r1 = s.joinTank(j1.key, epicIds[epicIds.length - 1]);
  const j2 = s.joinTank(legIds[legIds.length - 1], legIds[legIds.length - 2]);
  const r2 = s.joinTank(j2.key, epicIds[epicIds.length - 2]);
  log.push('shared ' + JSON.stringify([j1, r1, j2, r2].map((x) => x.ok)));
  // unlock and put out the hall items
  d.harvests.radish = 3; d.sea.charted.push('0,9'); d.foundLog.x = 1; d.earned = 250000;
  for (const t of ['lighthouse', 'shrine']) place(t);
  const I = await import('/src/data/hallItems.ts');
  const added = [];
  for (const x of I.HALL_ITEMS) { const r = s.addHallItem(x.id); added.push(x.id + ':' + (r.ok ? 'ok' : r.msg)); }
  s.addHallItem('bench'); s.addHallItem('palm');
  log.push('items ' + added.join(' '));
  d.food = 14;
  d.crops = { radish: 6, carrot: 3 };
  d.seeds = { radish: 5, carrot: 4 };
  s.emit();
  return { big, shared: [j1.key, j2.key], wide: wide.length, log, aq: aq && [aq.i, aq.j], feeder: feeder && [feeder.i, feeder.j], harv: harv && [harv.i, harv.j], caught: Object.keys(d.journal).length, species: sp.length, hungry: s.hungry.map((x) => x.id) };
});
console.log(JSON.stringify(info));
await wait(1500);

// 1. the base, with the Aquarium, Feeder and Harvester
await page.evaluate(() => {
  const g = window.game;
  g.hud.closeSheet?.();
  const aq = g.store.data.structs.find((s) => s.type === 'aquarium');
  const c = g.base.centerOf(aq);
  g.player.position.set(c.x + 1.2, g.player.position.y, c.z + 3.2);
  g.rig.frame(c, 9, true);
});
await wait(2000);
await shot('1-base-aquarium');
await page.evaluate(() => {
  const g = window.game;
  const aq = g.store.data.structs.find((s) => s.type === 'aquarium');
  const c = g.base.centerOf(aq);
  g.player.position.set(c.x + 3.4, g.player.position.y, c.z + 0.6);
  g.rig.frame(c.clone().setZ(c.z + 1.2), 3.6, true);
});
await wait(2000);
await shot('1b-stairs-hint');

// 2. inside the hall
await page.evaluate(() => window.game.enterAquarium());
await wait(3500);
await shot('2-inside');

// 3. a wider look across the hall
await page.evaluate(() => { const g = window.game; g.rig.frame(g.player.position.clone(), 11, true); });
await wait(1500);
await shot('3-hall-wide');
console.log('hall', JSON.stringify(await page.evaluate(() => ({ tanks: window.game.hall.tanks.length, items: window.game.hall.items.map((i) => i.def.id), shared: window.game.hall.tanks.filter((t) => t.shared).map((t) => [t.key, t.size, t.members.map((m) => m.id)]) }))));

const view = (fn, arg) => page.evaluate(fn, arg);

// 12-13. zoomed out: the sea under the base round the hall
await view(() => { const g = window.game; g.hud.closeSheet(); g.player.position.set(0, 0, g.hall.depth / 2); g.rig.frame(g.player.position.clone(), 8, true); });
await wait(2500);
await shot('12-under-base');
await view(() => { const g = window.game; g.rig.frame(g.player.position.clone(), 15, true); });
await wait(2500);
await shot('13-under-base-wide');

// 14. by a side wall, looking out of the windows
await view(() => { const g = window.game; g.player.position.set(-g.hall.halfWidth + 1, 0, g.hall.depth / 2); g.rig.frame(g.player.position.clone(), 7.5, true); });
await wait(2500);
await shot('14-window-side');

// 15. turned round to the door: the stairs up to the base
await view(() => { const g = window.game; g.player.position.set(0, 0, g.hall.depth - 2); g.rig.yaw += Math.PI; g.rig.goalYaw += Math.PI; g.rig.frame(g.player.position.clone(), 9, true); });
await wait(2500);
await shot('15-door-stairs');
await view(() => { const g = window.game; g.player.position.set(0, 0, 2); g.rig.yaw -= Math.PI / 2; g.rig.goalYaw -= Math.PI / 2; g.rig.frame(g.player.position.clone(), 9, true); });
await wait(2500);
await shot('15b-back-reef');
await view(() => { const g = window.game; g.rig.yaw -= Math.PI / 2; g.rig.goalYaw -= Math.PI / 2; g.player.position.set(0, 0, g.hall.depth - 2); g.rig.frame(g.player.position.clone(), 6.5, true); });

// 16-17. the same at night (the sky and sea follow the island's clock)
await view(() => { history.replaceState(null, '', location.pathname + '?slot=shots&hour=21.5'); });
await wait(2500);
await view(() => { const g = window.game; g.player.position.set(0, 0, g.hall.depth / 2); g.rig.frame(g.player.position.clone(), 8, true); });
await wait(2500);
await shot('16-night-under-base');
await view(() => { const g = window.game; g.player.position.set(-g.hall.halfWidth + 1, 0, g.hall.depth / 2); g.rig.frame(g.player.position.clone(), 7.5, true); });
await wait(2500);
await shot('17-night-window');
await view(() => { history.replaceState(null, '', location.pathname + '?slot=shots&hour=13'); });
await wait(2500);

// 11. desktop size view of the hall
await page.setViewportSize({ width: 1280, height: 800 });
await page.evaluate(() => { const g = window.game; g.player.position.set(0, 0, g.hall.spawn.z - 2); g.rig.frame(g.player.position.clone(), 15, true); });
await wait(2000);
await shot('11-hall-desktop');

// 18-19. the open floor at dusk, from two angles (the floor used to flicker)
await page.evaluate(() => { history.replaceState(null, '', location.pathname + '?slot=shots&hour=18'); });
await wait(2500);
await page.evaluate(() => { const g = window.game; g.player.position.set(-g.hall.halfWidth / 2, 0, g.hall.depth * 0.6); g.rig.frame(g.player.position.clone(), 10, true); });
await wait(2000);
await shot('18-dusk-floor');
await page.evaluate(() => { const g = window.game; g.rig.yaw += Math.PI / 2; g.rig.goalYaw += Math.PI / 2; g.rig.frame(g.player.position.clone(), 12, true); });
await wait(2000);
await shot('19-dusk-floor-turned');

await browser.close();
