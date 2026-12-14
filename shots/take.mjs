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

await page.goto('http://localhost:5173/?slot=shots');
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
  d.food = 14;
  d.crops = { radish: 6, carrot: 3 };
  d.seeds = { radish: 5, carrot: 4 };
  s.emit();
  return { big, wide: wide.length, log, aq: aq && [aq.i, aq.j], feeder: feeder && [feeder.i, feeder.j], harv: harv && [harv.i, harv.j], caught: Object.keys(d.journal).length, species: sp.length, hungry: s.hungry.map((x) => x.id) };
});
console.log(JSON.stringify(info));
await wait(1500);

// 1. the base, with the Aquarium, Feeder and Harvester
await page.evaluate(() => {
  const g = window.game;
  g.hud.closeSheet?.();
  const aq = g.store.data.structs.find((s) => s.type === 'aquarium');
  const c = g.base.centerOf(aq);
  g.rig.frame(c, 9, true);
});
await wait(2000);
await shot('1-base');

// 2. inside the hall
await page.evaluate(() => window.game.enterAquarium());
await wait(3500);
await shot('2-inside');

// 3. a wider look across the hall
await page.evaluate(() => { const g = window.game; g.rig.frame(g.player.position.clone(), 11, true); });
await wait(1500);
await shot('3-hall-wide');

// 4. a showcase tank up close, 5. its tank card, 6. the Decorate sheet
const big = info.big[0], big2 = info.big[1];
for (const [n, id] of [['4-showcase', big], ['5-showcase-2', big2]]) {
  if (!id) continue;
  await page.evaluate((id) => {
    const g = window.game;
    g.hud.closeSheet();
    const t = g.hall.tanks.find((k) => k.species.id === id);
    g.player.position.set(t.x, 0, t.z + t.hz + 1.2);
    g.rig.frame(new g.player.position.constructor(t.x, 0.6, t.z), 6, true);
  }, id);
  await wait(2500);
  await shot(n);
}
await page.evaluate((id) => window.game.hud.openSheet('tank', { id }), big);
await wait(1500);
await shot('6-tank-card');
await page.evaluate((id) => window.game.hud.openSheet('decor', { id }), big);
await wait(1500);
await shot('7-decorate');
await page.evaluate(() => { const el = document.querySelector('.sheet .body'); if (el) el.scrollTop = 99999; });
await wait(800);
await shot('7b-decorate-light');

// 8. desktop size view of the hall
await page.evaluate(() => window.game.hud.closeSheet());
await page.setViewportSize({ width: 1280, height: 800 });
await page.evaluate(() => { const g = window.game; g.player.position.set(0, 0, g.hall.spawn.z - 2); g.rig.frame(g.player.position.clone(), 15, true); });
await wait(2000);
await shot('8-hall-desktop');

await browser.close();
