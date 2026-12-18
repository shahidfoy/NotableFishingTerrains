// Renders every catch badge (the legendary and mythic species) to badges/art/catch-<species>.png (384x384, Tamamo's largest badge
// size) and a contact sheet of all of them, badges/art/all.png.
//
//   cd tools/badges && npm install && npm run render
//
// esbuild bundles art.ts (and the game's own content.ts and fishArt.ts) for Node; resvg draws the SVG.

import { build } from 'esbuild';
import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', '..', 'badges', 'art');
const bundle = join(here, '.art.mjs');

await build({ entryPoints: [join(here, 'art.ts')], bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'warning' });
const { badgeSvg, spriteSvg, BADGE_SPECIES } = await import(pathToFileURL(bundle).href);

mkdirSync(out, { recursive: true });
// start clean, so a species that loses its badge loses its picture too
for (const f of readdirSync(out)) if (f.endsWith('.png')) rmSync(join(out, f));

/** Where the animal is actually drawn on its 96x48 canvas, so the badge can fit it to the face. */
function extent(svg) {
  const img = new Resvg(svg, { fitTo: { mode: 'width', value: 384 } }).render();
  const { width, height, pixels } = img;
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (pixels[(y * width + x) * 4 + 3] > 24) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  const k = 96 / width;
  return { x: x0 * k, y: y0 * k, width: (x1 - x0 + 1) * k, height: (y1 - y0 + 1) * k };
}
const png = (svg, width) => new Resvg(svg, { fitTo: { mode: 'width', value: width }, background: 'rgba(0,0,0,0)' }).render().asPng();

const cells = [];
for (const s of BADGE_SPECIES) {
  const svg = badgeSvg(s, extent(spriteSvg(s)));
  writeFileSync(join(out, `catch-${s.id}.png`), png(svg, 384));
  cells.push(svg);
}

// the contact sheet: five to a row, for reviewing the set at a glance
const per = 5, size = 96, gap = 8;
const rows = Math.ceil(cells.length / per);
const W = per * (size + gap) + gap, H = rows * (size + gap) + gap;
const sheet = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<rect width="${W}" height="${H}" fill="#f3ead8"/>
${cells.map((svg, i) => svg.replace('<svg ', `<svg x="${gap + (i % per) * (size + gap)}" y="${gap + Math.floor(i / per) * (size + gap)}" `)
  // each badge keeps its own ids inside a nested svg, but resvg resolves ids document-wide
  .replace(/id="([^"]+)"/g, `id="b${i}-$1"`).replace(/url\(#([^)]+)\)/g, `url(#b${i}-$1)`)).join('\n')}
</svg>`;
writeFileSync(join(out, 'all.png'), png(sheet, W * 3));
console.log(`Rendered ${cells.length} badges to ${out}`);
