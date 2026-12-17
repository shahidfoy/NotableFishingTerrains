// Renders every catch badge to badges/art/catch-<species>.png (384x384, Tamamo's largest badge
// size) and a contact sheet of all of them, badges/art/all.png.
//
//   cd tools/badges && npm install && npm run render
//
// esbuild bundles art.ts (and the game's own content.ts and fishArt.ts) for Node; resvg draws the SVG.

import { build } from 'esbuild';
import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', '..', 'badges', 'art');
const bundle = join(here, '.art.mjs');

await build({ entryPoints: [join(here, 'art.ts')], bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'warning' });
const { badgeSvg, BADGE_SPECIES } = await import(pathToFileURL(bundle).href);

mkdirSync(out, { recursive: true });
const png = (svg, width) => new Resvg(svg, { fitTo: { mode: 'width', value: width }, background: 'rgba(0,0,0,0)' }).render().asPng();

const cells = [];
for (const s of BADGE_SPECIES) {
  const svg = badgeSvg(s);
  writeFileSync(join(out, `catch-${s.id}.png`), png(svg, 384));
  cells.push(svg);
}

// the contact sheet: ten to a row, for reviewing the set at a glance
const per = 10, size = 96, gap = 8;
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
