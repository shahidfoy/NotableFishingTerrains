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
  d.food = 14;
  d.crops = { radish: 6, carrot: 3 };
  d.seeds = { radish: 5, carrot: 4 };
  s.emit();
  return { log, aq: aq && [aq.i, aq.j], feeder: feeder && [feeder.i, feeder.j], harv: harv && [harv.i, harv.j], caught: Object.keys(d.journal).length, species: sp.length, hungry: s.hungry.map((x) => x.id) };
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

// 4. a caught fish's tank card, 5. a hungry tank, 6. an empty tank, 7. the fish food sheet
const ids = await page.evaluate(() => {
  const g = window.game, d = g.store.data;
  const t = g.hall.tanks;
  return {
    fed: t.find((k) => k.caught && d.tanks[k.species.id] > 0)?.species.id,
    hungry: t.find((k) => k.caught && !(d.tanks[k.species.id] > 0))?.species.id,
    empty: t.find((k) => !k.caught)?.species.id,
  };
});
console.log(JSON.stringify(ids));
for (const [n, id] of [['4-tank-fed', ids.fed], ['5-tank-hungry', ids.hungry], ['6-tank-empty', ids.empty]]) {
  if (!id) continue;
  await page.evaluate((id) => {
    const g = window.game;
    const t = g.hall.tanks.find((k) => k.species.id === id);
    g.player.position.set(t.x, 0, t.z + 2.2);
    g.rig.frame(g.player.position.clone(), 5.5, true);
    g.hud.openSheet('tank', { id });
  }, id);
  await wait(1800);
  await shot(n);
}
await page.evaluate(() => window.game.hud.openSheet('feed'));
await wait(1200);
await shot('7-fish-food');

// 8. desktop size view of the hall
await page.evaluate(() => window.game.hud.closeSheet());
await page.setViewportSize({ width: 1280, height: 800 });
await page.evaluate(() => { const g = window.game; g.player.position.set(0, 0, g.hall.spawn.z - 2); g.rig.frame(g.player.position.clone(), 12, true); });
await wait(2000);
await shot('8-hall-desktop');

await browser.close();
