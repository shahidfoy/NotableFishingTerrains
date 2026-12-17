// Badge art for the catch badges: the game's legendary and mythic catches, one badge each.
//
// Each badge is a medal with its own little scene: the animal from the journal illustration
// (client/src/ui/fishArt.ts, so it is the same creature the player saw on their catch card), set in
// the place it is caught, from a stormy sky for the Storm Serpent to the aurora for the Aurora Ray.
// Legendary catches get a gold sunburst medal with five stars on a blue ribbon; mythic ones a rose
// and violet star medal with a gem and six stars on a violet ribbon.
// Drawn on a 96x96 canvas; render.mjs rasterises it to a 384x384 PNG, Tamamo's largest badge size.

import { SPECIES, Species } from '../../client/src/data/content';
import { speciesArt } from '../../client/src/ui/fishArt';

/** Which catches have a badge: the rare ones. Keep in step with server/src/catch-badges.js. */
export const BADGE_SPECIES = SPECIES.filter((s) => s.rarity === 'legendary' || s.rarity === 'mythic');

export type BBox = { x: number; y: number; width: number; height: number };

const INK = '#3a3024';
const C = 48; // the face's centre
const CY = 45;
const R = 33; // the face's radius

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c: number[]) => '#' + c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
const mix = (a: string, b: string, t: number) => {
  const A = rgb(a), B = rgb(b);
  return hex(A.map((v, i) => v + (B[i] - v) * t));
};
const f1 = (n: number) => n.toFixed(1);

/** A small seeded random, so a badge looks the same every time it is rendered. */
function random(id: string) {
  let seed = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

// ------------------------------------------------------------------ scene pieces

const grad = (id: string, stops: [number, string][]) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;

/** Sky above the waterline at y, water below it. */
function skyAndSea(y: number, sky: [string, string], sea: [string, string]) {
  return {
    defs: grad('sky', [[0, sky[0]], [1, sky[1]]]) + grad('sea', [[0, sea[0]], [1, sea[1]]]),
    body: `<rect x="0" y="0" width="96" height="${y}" fill="url(#sky)"/>
<rect x="0" y="${y}" width="96" height="${96 - y}" fill="url(#sea)"/>
<path d="M0 ${y} Q6 ${y - 1.6} 12 ${y} T24 ${y} T36 ${y} T48 ${y} T60 ${y} T72 ${y} T84 ${y} T96 ${y}" fill="none" stroke="${mix(sea[0], '#ffffff', 0.6)}" stroke-width="1.1" opacity=".8"/>`,
  };
}

/** Only water, top to bottom. */
function deep(top: string, bottom: string) {
  return { defs: grad('sea', [[0, top], [1, bottom]]), body: `<rect width="96" height="96" fill="url(#sea)"/>` };
}

/** Shafts of light slanting down from the surface. */
function rays(color: string, opacity: number, from = 12) {
  return [[20, 9], [38, 6], [56, 10], [74, 7]].map(([x, w]) =>
    `<polygon points="${x},${from} ${x + w},${from} ${x + w + 12},90 ${x + 4},90" fill="${color}" opacity="${opacity}"/>`).join('');
}

function bubbles(rnd: () => number, color: string, n = 5, y0 = 22, y1 = 70) {
  return Array.from({ length: n }, () => {
    const x = 20 + rnd() * 56, y = y0 + rnd() * (y1 - y0), r = 0.7 + rnd() * 1.3;
    return `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r)}" fill="none" stroke="${color}" stroke-width=".6" opacity=".75"/><circle cx="${f1(x - r * 0.35)}" cy="${f1(y - r * 0.35)}" r="${f1(r * 0.25)}" fill="${color}" opacity=".8"/>`;
  }).join('');
}

function stars(rnd: () => number, n: number, y0: number, y1: number, color = '#fffbe8') {
  return Array.from({ length: n }, () => {
    const x = 14 + rnd() * 68, y = y0 + rnd() * (y1 - y0), r = 0.25 + rnd() * 0.55;
    return `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r)}" fill="${color}" opacity="${f1(0.55 + rnd() * 0.45)}"/>`;
  }).join('');
}

/** A four-pointed twinkle. */
function twinkle(x: number, y: number, r: number, color: string) {
  const q = r * 0.22;
  return `<path d="M${x} ${y - r} L${x + q} ${y - q} L${x + r} ${y} L${x + q} ${y + q} L${x} ${y + r} L${x - q} ${y + q} L${x - r} ${y} L${x - q} ${y - q} Z" fill="${color}"/>`;
}

/** Glowing specks in dark water. */
function specks(rnd: () => number, n: number, color: string) {
  return Array.from({ length: n }, () => {
    const x = 16 + rnd() * 64, y = 18 + rnd() * 60, r = 0.4 + rnd() * 0.8;
    return `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r * 2.4)}" fill="${color}" opacity=".18"/><circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r)}" fill="${color}" opacity=".9"/>`;
  }).join('');
}

/** A ragged sea floor along the bottom. */
function floor(color: string, y = 70, rnd?: () => number) {
  const pts: string[] = ['0,96', `0,${y + 4}`];
  for (let x = 0; x <= 96; x += 8) pts.push(`${x},${f1(y + (rnd ? rnd() * 6 - 3 : Math.sin(x / 9) * 2.5))}`);
  pts.push('96,96');
  return `<polygon points="${pts.join(' ')}" fill="${color}"/>`;
}

function sun(x: number, y: number, r: number, color: string, halo: string) {
  return `<circle cx="${x}" cy="${y}" r="${r * 2.1}" fill="${halo}" opacity=".35"/><circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;
}

function cloud(x: number, y: number, s: number, color: string, opacity = 1) {
  return `<g opacity="${opacity}" fill="${color}"><ellipse cx="${x}" cy="${y}" rx="${9 * s}" ry="${3.4 * s}"/><circle cx="${x - 3.5 * s}" cy="${y - 2 * s}" r="${3.6 * s}"/><circle cx="${x + 2.5 * s}" cy="${y - 3 * s}" r="${4.6 * s}"/></g>`;
}

/** A small sailing ship's silhouette on the waterline. */
function ship(x: number, y: number, color: string) {
  return `<g fill="${color}"><path d="M${x - 9} ${y - 3} L${x + 9} ${y - 3} L${x + 6} ${y + 0.5} L${x - 6} ${y + 0.5} Z"/><rect x="${x - 0.5}" y="${y - 16}" width="1" height="13"/><path d="M${x + 0.6} ${y - 15} Q${x + 8} ${y - 10} ${x + 0.6} ${y - 4.5} Z"/><path d="M${x - 0.6} ${y - 13} Q${x - 6.5} ${y - 9} ${x - 0.6} ${y - 4.5} Z"/></g>`;
}

// ------------------------------------------------------------------ one scene per catch

type Scene = { defs: string; back: string };

function scene(s: Species): Scene {
  const rnd = random(s.id);
  const with_ = (b: { defs: string; body: string }, extra: string): Scene => ({ defs: b.defs, back: b.body + extra });
  switch (s.id) {
    case 'marlin': // open blue water under a high sun
      return with_(skyAndSea(26, ['#8fd3f0', '#d9f2fb'], ['#3e93c9', '#123e6e']),
        sun(66, 15, 4.5, '#fff6c8', '#fff1a6') + cloud(30, 16, 0.8, '#ffffff', 0.9) + rays('#e9fbff', 0.12, 26) + bubbles(rnd, '#cdeffb', 4, 34, 74));
    case 'ghostmarlin': // a pale sea in fog
      return with_(skyAndSea(28, ['#c9d8dc', '#eef4f2'], ['#7fa7b5', '#2e4d5f']),
        '<rect x="0" y="20" width="96" height="10" fill="#ffffff" opacity=".45"/><ellipse cx="30" cy="54" rx="26" ry="5" fill="#eaf6f6" opacity=".18"/><ellipse cx="66" cy="68" rx="24" ry="4" fill="#eaf6f6" opacity=".15"/>' + rays('#ffffff', 0.08, 28));
    case 'oarfish': // the twilight zone, where the light gives out
      return with_(deep('#2b6f8a', '#07152b'), rays('#bff0ff', 0.09) + specks(rnd, 8, '#9ff3ff'));
    case 'whiteshark': // a boat overhead, and nothing between you and it
      return with_(skyAndSea(29, ['#a9d8ee', '#e4f4fa'], ['#3a86b8', '#0f2f57']),
        ship(34, 29, '#2b3540') + rays('#e3f7ff', 0.1, 29) + bubbles(rnd, '#cdeffb', 3, 30, 70));
    case 'megalodon': // the deep, with a shoal fleeing; the shark is drawn too big for the frame
      return with_(deep('#1f5a86', '#061428'),
        rays('#bfe7ff', 0.1) + '<g fill="#bfe7ff" opacity=".55"><path d="M22 24 l4 -1.5 l0 3 z M26 24 l-1 -1 l0 2 z"/><path d="M28 19 l4 -1.5 l0 3 z"/><path d="M18 30 l4 -1.5 l0 3 z"/></g>' + floor('#0a1a2e', 72, rnd) + '<g stroke="#c9c1a8" stroke-width="1.1" stroke-linecap="round" opacity=".75" fill="none"><path d="M24 76 Q30 70 36 76"/><path d="M26 74 L26 78 M29 72.5 L29 77.5 M32 72.5 L32 77.5"/><path d="M60 78 L74 74"/></g>');
    case 'kraken': // colossal squid: the black abyss, lit by its own kind
      return with_(deep('#18264a', '#03060f'), specks(rnd, 12, '#7fe3ff'));
    case 'seakraken': // a ship on a dark red sea
      return with_(skyAndSea(24, ['#4a2f4a', '#9a5a5a'], ['#6a1f30', '#14060c']),
        ship(62, 24, '#160a10') + cloud(26, 12, 0.9, '#2e1c2e', 0.9) + specks(rnd, 5, '#ff9aa8'));
    case 'reefdragon': // a coral reef
      return with_(deep('#46c1c2', '#16607a'),
        rays('#f2ffff', 0.13) + floor('#e8d3a0', 78)
        + '<g stroke="#b8475a" stroke-width="2.4" stroke-linecap="round" fill="none"><path d="M24 84 L24 70 M24 76 L19 69 M24 74 L29 66"/><path d="M70 86 L70 68 M70 75 L76 70 M70 72 L65 64"/></g>'
        + '<g fill="#ff8a6a"><circle cx="40" cy="80" r="5"/><circle cx="46" cy="79" r="4"/><circle cx="56" cy="81" r="4.5"/></g>'
        + '<path d="M82 84 Q78 72 84 64 Q86 74 82 84" fill="#5fbf7a"/><path d="M14 84 Q12 74 17 68 Q18 77 14 84" fill="#5fbf7a"/>'
        + bubbles(rnd, '#ffffff', 4, 20, 50));
    case 'stormdragon': { // a thunderstorm over a heaving sea
      const rain = Array.from({ length: 14 }, () => `<path d="M${f1(10 + rnd() * 76)} ${f1(8 + rnd() * 26)} l-1.6 4.2"/>`).join('');
      return with_(skyAndSea(40, ['#33324f', '#6c6f8f'], ['#3f5a7a', '#141f33']),
        cloud(28, 14, 1.2, '#24233a') + cloud(64, 12, 1.4, '#2b2a44')
        + '<path d="M58 16 L52 28 L57 28 L51 40 L63 24 L57.5 24 L62 16 Z" fill="#fff3a0" stroke="#ffe066" stroke-width=".6"/>'
        + `<g stroke="#c9d6f2" stroke-width=".55" opacity=".6">${rain}</g>`);
    }
    case 'abyssdragon': // the abyss, over hot vents
      return with_(deep('#251f45', '#05030c'),
        specks(rnd, 10, '#b99bff') + '<path d="M26 86 L30 72 L34 86 Z" fill="#1a1428"/><path d="M60 86 L65 70 L70 86 Z" fill="#1a1428"/><ellipse cx="30" cy="70" rx="5" ry="3" fill="#ff7a3a" opacity=".35"/><ellipse cx="65" cy="68" rx="6" ry="3.5" fill="#ff7a3a" opacity=".35"/>');
    case 'tidedragon': // a golden dawn and a great wave
      return with_(skyAndSea(46, ['#ffcf7a', '#ffeec2'], ['#2f8fae', '#0f3a5e']),
        sun(70, 30, 7, '#fff3c0', '#ffd36a')
        + '<path d="M-4 52 Q18 20 46 26 Q62 30 58 42 Q52 34 44 38 Q40 46 52 50 L96 54 L96 96 L-4 96 Z" fill="#2a7fa3" opacity=".9"/><path d="M8 40 Q22 24 44 27" fill="none" stroke="#e9fbff" stroke-width="1.6" stroke-linecap="round"/>');
    case 'sunkoi': // a sunset pond with lily pads
      return with_(skyAndSea(34, ['#ff9a5a', '#ffd38a'], ['#3f8f86', '#164a4a']),
        sun(48, 30, 8, '#fff0a0', '#ffd06a')
        + '<rect x="34" y="35" width="28" height="1.4" fill="#ffe7a0" opacity=".7"/><rect x="38" y="38" width="20" height="1" fill="#ffe7a0" opacity=".5"/>'
        + '<g fill="#4f9a4a" stroke="#2f6a34" stroke-width=".5"><path d="M18 70 a6 3 0 1 0 8 -2 l-4 2 z"/><path d="M68 76 a7 3.4 0 1 0 9 -2 l-4.5 2 z"/></g><circle cx="74" cy="73.5" r="1.6" fill="#ffb3c8"/>');
    case 'sirenray': // a turquoise lagoon over white sand
      return with_(deep('#5fd6d2', '#1a7f9a'),
        rays('#ffffff', 0.15) + floor('#f3e6bd', 76) + '<g fill="#f7b3c0"><circle cx="30" cy="80" r="1.6"/><circle cx="70" cy="82" r="1.3"/></g>' + bubbles(rnd, '#ffffff', 4, 20, 50));
    case 'narwhal': // under arctic ice
      return with_(deep('#6fc3dc', '#123e5e'),
        '<path d="M0 0 L96 0 L96 20 L82 24 L70 18 L58 22 L44 16 L30 23 L16 18 L0 22 Z" fill="#eaf8ff"/><path d="M0 22 L16 18 L30 23 L44 16 L58 22 L70 18 L82 24 L96 20" fill="none" stroke="#a9d9ec" stroke-width="1.2"/>'
        + rays('#ffffff', 0.1, 22) + bubbles(rnd, '#e8fbff', 4, 30, 70));
    case 'whitewhale': // a grey sea and a whaling ship far off
      return with_(skyAndSea(30, ['#8a98a0', '#c6cfcf'], ['#4c6b74', '#142a33']),
        cloud(66, 20, 1, '#6f7c84') + ship(30, 30, '#1f2a30') + rays('#e6f2f2', 0.07, 30));
    case 'islandturtle': // tropical water with an island on the horizon
      return with_(skyAndSea(28, ['#7fd0ef', '#dff5fb'], ['#3fb6b9', '#14607a']),
        sun(26, 14, 4, '#fff6c8', '#fff1a6')
        + '<path d="M60 28 Q68 21 76 28 Z" fill="#6fae5a"/><path d="M68 25 Q69 18 70 15" stroke="#7a5a3a" stroke-width="1" fill="none"/><path d="M70 15 q-5 0 -7 3 M70 15 q5 -1 7 2 M70 15 q-2 -4 -6 -4 M70 15 q3 -4 7 -3" stroke="#3f8f4a" stroke-width="1.3" fill="none" stroke-linecap="round"/>'
        + rays('#ffffff', 0.1, 28));
    case 'worldserpent': // the edge of the world: a deep green sea and the curve of the earth
      return with_(deep('#1f5f52', '#04150f'),
        '<circle cx="48" cy="150" r="76" fill="none" stroke="#7fd6a8" stroke-width="1.2" opacity=".5"/><circle cx="48" cy="150" r="82" fill="none" stroke="#7fd6a8" stroke-width=".6" opacity=".3"/>' + specks(rnd, 6, '#b8ffd8'));
    case 'auroraray': // the northern lights over a night sea
      return with_(skyAndSea(40, ['#071430', '#173a5a'], ['#14305a', '#040a18']),
        stars(rnd, 14, 6, 36)
        + '<path d="M0 26 Q20 10 40 20 T80 14 T110 18" fill="none" stroke="#6dffc4" stroke-width="5" opacity=".45" stroke-linecap="round"/><path d="M0 32 Q24 18 46 26 T96 22" fill="none" stroke="#7fd8ff" stroke-width="3" opacity=".35" stroke-linecap="round"/>'
        + '<rect x="0" y="41" width="96" height="6" fill="#6dffc4" opacity=".12"/>');
    case 'starwhale': // a sky full of stars, mirrored in the sea
      return with_(skyAndSea(50, ['#050b22', '#1a2f5e'], ['#10244a', '#030713']),
        stars(rnd, 26, 6, 48) + '<path d="M24 16 L34 12 L42 20 L54 14 L64 22" fill="none" stroke="#bfe9ff" stroke-width=".5" opacity=".6"/>'
        + twinkle(24, 16, 2, '#ffffff') + twinkle(54, 14, 1.6, '#ffffff') + stars(rnd, 8, 54, 84, '#9fe8ff'));
    case 'phantommedusa': // a violet night under a full moon
      return with_(skyAndSea(32, ['#1a0f33', '#4a2f6a'], ['#2a1850', '#07031a']),
        stars(rnd, 10, 6, 28) + sun(68, 16, 6, '#f4ecff', '#d79bff') + '<ellipse cx="68" cy="34" rx="8" ry="1.2" fill="#f4ecff" opacity=".45"/>' + specks(rnd, 6, '#d79bff'));
    default:
      return with_(deep('#4aa3c4', '#1f5f86'), rays('#ffffff', 0.1) + bubbles(rnd, '#e8fbff'));
  }
}

// ------------------------------------------------------------------ the medal

function starPoints(x: number, y: number, outer: number, inner: number, points: number, turn = -Math.PI / 2) {
  const pts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const a = turn + (i * Math.PI) / points;
    const r = i % 2 ? inner : outer;
    pts.push(`${f1(x + Math.cos(a) * r)},${f1(y + Math.sin(a) * r)}`);
  }
  return pts.join(' ');
}

/** The shape behind the rim: a gold sunburst for legendary, a rose and violet star for mythic. */
function backing(mythic: boolean) {
  return mythic
    ? `<polygon points="${starPoints(C, CY, 47, 37, 12)}" fill="url(#burst)" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`
    : `<polygon points="${starPoints(C, CY, 46.5, 39.5, 20)}" fill="url(#burst)" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>`;
}

/** The ribbon across the bottom: five stars for legendary, six for mythic. */
function ribbon(mythic: boolean) {
  const color = mythic ? '#8a3fc0' : '#2f5f9e';
  const n = mythic ? 6 : 5;
  const y = 82;
  const dark = mix(color, '#1c140e', 0.45);
  const tail = (x0: number, x1: number, tip: number) =>
    `<path d="M${x0} ${y - 2} L${x1} ${y - 2} L${x1} ${y + 8} L${x0} ${y + 8} L${tip} ${y + 3} Z" fill="${dark}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>`;
  const band = `<path d="M19 ${y - 5} Q48 ${y - 9} 77 ${y - 5} L77 ${y + 5} Q48 ${y + 1} 19 ${y + 5} Z" fill="url(#band)" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>`;
  const row = Array.from({ length: n }, (_, i) => {
    const x = C + (i - (n - 1) / 2) * 8.2;
    const yy = y - 2.6 + Math.pow((x - C) / 29, 2) * 1.5;
    return `<polygon points="${starPoints(x, yy, 3, 1.3, 5)}" fill="#ffe27a" stroke="${INK}" stroke-width=".6" stroke-linejoin="round"/>`;
  }).join('');
  return tail(14, 22, 18) + tail(82, 74, 78) + band + row;
}

/**
 * The animal, scaled to fit the face from the extent it is actually drawn at (render.mjs measures
 * it), tilted up toward the light, with a white keyline and a soft shadow so it stands off the scene.
 */
function animal(s: Species, box: BBox) {
  const art = speciesArt(s).replace(/id="([^"]+)"/g, 'id="a-$1"').replace(/url\(#([^)]+)\)/g, 'url(#a-$1)');
  const k = Math.min(62 / box.width, 34 / box.height) * (BIGGER[s.id] ?? 1);
  const w = 96 * k, h = 48 * k;
  const x = C - (box.x + box.width / 2) * k, y = CY + 2 - (box.y + box.height / 2) * k;
  const placed = art.replace('<svg ', `<svg x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" `);
  return `<g transform="rotate(-8 ${C} ${CY + 2})" filter="url(#lift)">${placed}</g>`;
}

/** Animals drawn larger than the frame on purpose. */
const BIGGER: Record<string, number> = { megalodon: 1.35 };

export function badgeSvg(s: Species, box: BBox = { x: 0, y: 0, width: 96, height: 48 }): string {
  const mythic = s.rarity === 'mythic';
  const sc = scene(s);
  const glow = s.glow ? `<circle cx="${C}" cy="${CY + 2}" r="24" fill="url(#glow)"/>` : '';
  const rim = mythic ? ['#ffc2d6', '#e0455f', '#5a2a8a'] : ['#fff0b0', '#f0b040', '#9a5418'];
  const burst: [string, number][] = mythic
    ? [['#ffd6f0', 0], ['#c070e0', 0.55], ['#5a2a8a', 1]]
    : [['#fff2b8', 0], ['#f0b040', 0.6], ['#b86a1c', 1]];
  const gem = mythic
    ? `<path d="M${C} 2.5 L${C + 5} 7.5 L${C} 13 L${C - 5} 7.5 Z" fill="#7fe8ff" stroke="${INK}" stroke-width="1.1" stroke-linejoin="round"/><path d="M${C} 2.5 L${C + 5} 7.5 L${C} 7.5 Z" fill="#e8fdff"/>`
    : '';
  const shine = mythic
    ? twinkle(19, 20, 3.2, '#ffffff') + twinkle(78, 64, 2.4, '#ffffff') + twinkle(81, 22, 1.8, '#ffe8ff')
    : twinkle(20, 22, 2.8, '#fffbe0') + twinkle(79, 62, 2.2, '#fffbe0');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96">
<defs>
  ${sc.defs}
  <radialGradient id="burst" cx=".5" cy=".42" r=".6">${burst.map(([c, o]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</radialGradient>
  <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${rim[0]}"/><stop offset=".5" stop-color="${rim[1]}"/><stop offset="1" stop-color="${rim[2]}"/></linearGradient>
  <linearGradient id="band" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mythic ? '#b070e0' : '#4f86c6'}"/><stop offset="1" stop-color="${mythic ? '#5a2a8a' : '#1f3f6e'}"/></linearGradient>
  <radialGradient id="shade" cx=".5" cy=".35" r=".7"><stop offset=".6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".35"/></radialGradient>
  ${s.glow ? `<radialGradient id="glow"><stop offset="0" stop-color="${s.glow}" stop-opacity=".6"/><stop offset="1" stop-color="${s.glow}" stop-opacity="0"/></radialGradient>` : ''}
  <clipPath id="face"><circle cx="${C}" cy="${CY}" r="${R}"/></clipPath>
  <filter id="lift" x="-20%" y="-20%" width="140%" height="140%">
    <feMorphology in="SourceAlpha" operator="dilate" radius=".9" result="grown"/>
    <feFlood flood-color="#ffffff" flood-opacity=".9"/><feComposite in2="grown" operator="in" result="keyline"/>
    <feOffset in="grown" dx=".6" dy="1.6" result="drop"/><feGaussianBlur in="drop" stdDeviation="1.1" result="blur"/>
    <feFlood flood-color="#000814" flood-opacity=".45"/><feComposite in2="blur" operator="in" result="shadow"/>
    <feMerge><feMergeNode in="shadow"/><feMergeNode in="keyline"/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>
</defs>
${backing(mythic)}
<circle cx="${C}" cy="${CY}" r="${R + 6}" fill="${INK}"/>
<circle cx="${C}" cy="${CY}" r="${R + 5}" fill="url(#rim)"/>
<circle cx="${C}" cy="${CY}" r="${R + 3.4}" fill="none" stroke="#ffffff" stroke-opacity=".45" stroke-width=".7"/>
<circle cx="${C}" cy="${CY}" r="${R + 1.2}" fill="${INK}"/>
<g clip-path="url(#face)">
  ${sc.back}
  ${glow}
  ${animal(s, box)}
  <circle cx="${C}" cy="${CY}" r="${R}" fill="url(#shade)"/>
  <path d="M${C - 24} ${CY - 20} Q${C} ${CY - 34} ${C + 24} ${CY - 20}" fill="none" stroke="#ffffff" stroke-opacity=".22" stroke-width="3" stroke-linecap="round"/>
</g>
${gem}
${ribbon(mythic)}
${shine}
</svg>`;
}

/** The species drawing alone, for render.mjs to measure. */
export const spriteSvg = (s: Species) => speciesArt(s);
