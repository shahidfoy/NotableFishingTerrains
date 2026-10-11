// Hand-built SVG illustrations for every species in the journal, catch card and bag.
//
// Each animal has its own anatomy rather than being one silhouette re-tinted: the fish share a
// configurable body/fin/pattern builder (a mackerel's wavy back stripes, a tuna's finlets and
// crescent tail, a koi's patches and barbels...), while eels, flatfish, crustaceans, cephalopods,
// sharks, rays, jellyfish, pufferfish and the four dragons each get a dedicated drawing.
// Everything is drawn in the game's cartoon ink outline on a 96×48 canvas, facing right.

import { DRAGON_LOOKS, DragonLook } from '../data/dragons';
import type { Species } from '../data/content';
import { hashString, mulberry32 } from '../util/math';

const INK = '#3a3024';
type Pt = [number, number];

// ------------------------------------------------------------------ helpers
const toRgb = (h: string): [number, number, number] => {
  const s = h.replace('#', '');
  const v = s.length === 3 ? s.split('').map((c) => c + c).join('') : s;
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
};
const toHex = (c: number[]) => '#' + c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
const mix = (a: string, b: string, t: number) => {
  const A = toRgb(a), B = toRgb(b);
  return toHex([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]);
};
const dk = (h: string, t = 0.3) => mix(h, '#1c140e', t);
const lt = (h: string, t = 0.3) => mix(h, '#ffffff', t);
const r1 = (n: number) => Math.round(n * 10) / 10;

const svg = (defs: string, body: string) =>
  `<svg viewBox="0 0 96 48" xmlns="http://www.w3.org/2000/svg" role="img">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>`;

const vgrad = (id: string, stops: [number, string][], x2 = 0, y2 = 1) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;
const rgrad = (id: string, inner: string, outer: string, oa = 0) =>
  `<radialGradient id="${id}"><stop offset="0" stop-color="${inner}"/><stop offset="1" stop-color="${outer}" stop-opacity="${oa}"/></radialGradient>`;

const ink = (w = 1.2) => `stroke="${INK}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;
const cubic = (a: Pt, b: Pt, c: Pt, d: Pt, t: number): Pt => {
  const u = 1 - t;
  return [u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0], u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1]];
};
const sampleCubic = (a: Pt, b: Pt, c: Pt, d: Pt, n = 14) => Array.from({ length: n + 1 }, (_, i) => cubic(a, b, c, d, i / n));
const yAt = (pts: Pt[], x: number) => {
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    if ((x0 - x) * (x1 - x) <= 0 && x0 !== x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return x > pts[0][0] ? pts[0][1] : pts[pts.length - 1][1];
};

/** Catmull-Rom through control points, with a tangent at every sample. */
function spline(pts: Pt[], per = 10) {
  const out: { x: number; y: number; tx: number; ty: number }[] = [];
  const P = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      const df = (a: number, b: number, c: number, d: number) => 0.5 * ((-a + c) + 2 * (2 * a - 5 * b + 4 * c - d) * t + 3 * (-a + 3 * b - 3 * c + d) * t2);
      const tx = df(p0[0], p1[0], p2[0], p3[0]), ty = df(p0[1], p1[1], p2[1], p3[1]);
      const l = Math.hypot(tx, ty) || 1;
      out.push({ x: f(p0[0], p1[0], p2[0], p3[0]), y: f(p0[1], p1[1], p2[1], p3[1]), tx: tx / l, ty: ty / l });
    }
  }
  const e = pts[pts.length - 1], q = out[out.length - 1];
  out.push({ x: e[0], y: e[1], tx: q.tx, ty: q.ty });
  return out;
}

const eye = (x: number, y: number, r = 3.2, iris = '#e8b84a', pupil = INK) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="#fbf7ea" ${ink(1)}/><circle cx="${x + r * 0.12}" cy="${y}" r="${r * 0.66}" fill="${iris}"/><circle cx="${x + r * 0.16}" cy="${y}" r="${r * 0.38}" fill="${pupil}"/><circle cx="${x - r * 0.12}" cy="${y - r * 0.28}" r="${r * 0.2}" fill="#fff"/>`;

// ================================================================== the fish builder
interface FinSpec { a: number; b: number; side: -1 | 1; h: number; tip?: number; color?: string }
interface FishP {
  base: string; belly: string; back?: string; accent?: string; fin?: string; eyeColor?: string;
  hh: number; hb: number; pw: number; xm?: number; nose?: number; drop?: number;
  tail?: 'fork' | 'lunate' | 'round' | 'fan'; tw?: number;
  dorsal?: FinSpec[]; anal?: boolean;
  pat?: string[]; patColors?: string[];
  bill?: number; barbels?: boolean; finlets?: boolean; lobed?: boolean; beak?: boolean; bigMouth?: boolean; eyeR?: number;
}

function fishSvg(id: string, p: FishP): string {
  const rng = mulberry32(hashString(id));
  const X0 = 24, nose = p.nose ?? 88, drop = p.drop ?? 1.5, xm = p.xm ?? 54;
  const { hh, hb, pw } = p;
  const tw = p.tw ?? hh * 1.05;
  const back = p.back ?? dk(p.base, 0.28);
  const fin = p.fin ?? mix(p.base, p.belly, 0.3);
  const acc = p.accent ?? dk(p.base, 0.45);

  const F: Pt[] = [[nose, 24 + drop], [nose - 3, 24 - hh * 0.5 + drop * 0.3], [xm + 18, 24 - hh], [xm, 24 - hh]];
  const B: Pt[] = [[xm, 24 - hh], [xm - 16, 24 - hh], [X0 + 14, 24 - pw], [X0, 24 - pw]];
  const BB: Pt[] = [[X0, 24 + pw], [X0 + 14, 24 + pw], [xm - 16, 24 + hb], [xm, 24 + hb]];
  const BF: Pt[] = [[xm, 24 + hb], [xm + 18, 24 + hb], [nose - 5, 24 + hb * 0.55 + drop], [nose, 24 + drop]];
  const top = [...sampleCubic(F[0], F[1], F[2], F[3]), ...sampleCubic(B[0], B[1], B[2], B[3])];
  const bot = [...sampleCubic(BB[0], BB[1], BB[2], BB[3]), ...sampleCubic(BF[0], BF[1], BF[2], BF[3])].reverse();
  const P = (q: Pt) => `${r1(q[0])},${r1(q[1])}`;
  const body = `M${P(F[0])} C${P(F[1])} ${P(F[2])} ${P(F[3])} C${P(B[1])} ${P(B[2])} ${P(B[3])} L${P(BB[0])} C${P(BB[1])} ${P(BB[2])} ${P(BB[3])} C${P(BF[1])} ${P(BF[2])} ${P(BF[3])} Z`;

  const defs = [
    vgrad(`b-${id}`, [[0, back], [0.45, p.base], [0.6, mix(p.base, p.belly, 0.6)], [1, p.belly]]),
    `<clipPath id="c-${id}"><path d="${body}"/></clipPath>`,
    `<pattern id="s-${id}" width="4.4" height="3.8" patternUnits="userSpaceOnUse"><path d="M0 3.8Q2.2 0.3 4.4 3.8" fill="none" stroke="#000" stroke-opacity=".5" stroke-width=".55"/></pattern>`,
  ].join('');

  // ---- fins
  const sweep = (f: FinSpec) => {
    const pts = f.side < 0 ? top : bot;
    const yF = yAt(pts, f.b), yR = yAt(pts, f.a);
    const tf = f.tip ?? 0.3;
    const tx = f.a + (f.b - f.a) * tf, ty = yAt(pts, tx) + f.side * f.h;
    const d = `M${f.b},${r1(yF - f.side * 2.5)} L${f.b},${r1(yF)} C${r1(f.b - 3)},${r1(yF + f.side * f.h * 0.75)} ${r1(tx + 5)},${r1(ty)} ${r1(tx)},${r1(ty)} C${r1(tx - 3)},${r1(ty - f.side * f.h * 0.35)} ${r1(f.a + 3)},${r1(yR + f.side * f.h * 0.1)} ${f.a},${r1(yR)} L${f.a},${r1(yR - f.side * 2.5)} Z`;
    let rays = '';
    const n = Math.max(3, Math.round((f.b - f.a) / 2.6));
    for (let k = 1; k < n; k++) {
      const t = k / n, bx = f.a + (f.b - f.a) * t, by = yAt(pts, bx);
      const ex = bx < tx ? f.a + (tx - f.a) * ((bx - f.a) / (tx - f.a)) : tx + (f.b - tx) * ((bx - tx) / (f.b - tx));
      const ey = bx < tx ? yR + f.side * f.h * 0.1 + (ty - (yR + f.side * f.h * 0.1)) * ((bx - f.a) / (tx - f.a)) : ty + (yF + f.side * f.h * 0.05 - ty) * ((bx - tx) / (f.b - tx));
      rays += `<path d="M${r1(bx)},${r1(by)} L${r1(ex)},${r1(ey)}" stroke="${dk(f.color ?? fin, 0.45)}" stroke-width=".55" stroke-opacity=".55" fill="none"/>`;
    }
    return `<path d="${d}" fill="${f.color ?? fin}" ${ink(1)}/>${rays}`;
  };
  const dorsal = p.dorsal ?? [{ a: xm - 16, b: xm + 3, side: -1, h: hh * 0.7 } as FinSpec];
  const others: FinSpec[] = [];
  if (p.anal !== false) others.push({ a: X0 + 10, b: X0 + 22, side: 1, h: hb * 0.5, tip: 0.3 });
  others.push({ a: xm + 2, b: xm + 11, side: 1, h: hb * 0.55, tip: 0.25 });

  // ---- tail
  const tlen = 18;
  const tailD = {
    fork: `M${X0 + 2},${24 - pw} C${X0 - 4},${24 - pw - 1} ${X0 - 11},${24 - tw + 2} ${X0 - tlen},${24 - tw} C${X0 - 13},${24 - tw * 0.4} ${X0 - 11},22 ${X0 - 10},24 C${X0 - 11},26 ${X0 - 13},${24 + tw * 0.4} ${X0 - tlen},${24 + tw} C${X0 - 11},${24 + tw - 2} ${X0 - 4},${24 + pw + 1} ${X0 + 2},${24 + pw} Z`,
    lunate: `M${X0 + 2},${24 - pw} C${X0 - 6},${24 - pw} ${X0 - 13},${24 - tw * 0.9} ${X0 - 19},${24 - tw} C${X0 - 12},${24 - tw * 0.35} ${X0 - 8},21 ${X0 - 8},24 C${X0 - 8},27 ${X0 - 12},${24 + tw * 0.35} ${X0 - 19},${24 + tw} C${X0 - 13},${24 + tw * 0.9} ${X0 - 6},${24 + pw} ${X0 + 2},${24 + pw} Z`,
    round: `M${X0 + 2},${24 - pw} C${X0 - 6},${24 - tw} ${X0 - 17},${24 - tw * 0.85} ${X0 - 17},24 C${X0 - 17},${24 + tw * 0.85} ${X0 - 6},${24 + tw} ${X0 + 2},${24 + pw} Z`,
    fan: `M${X0 + 2},${24 - pw} C${X0 - 3},${24 - tw * 1.2} ${X0 - 12},${24 - tw * 1.35} ${X0 - 19},${24 - tw * 0.55} C${X0 - 14},${24 - tw * 0.2} ${X0 - 15},21 ${X0 - 12},24 C${X0 - 15},27 ${X0 - 14},${24 + tw * 0.2} ${X0 - 19},${24 + tw * 0.55} C${X0 - 12},${24 + tw * 1.35} ${X0 - 3},${24 + tw * 1.2} ${X0 + 2},${24 + pw} Z`,
  }[p.tail ?? 'fork'];
  const tailFill = p.tail === 'fan' ? p.fin ?? fin : fin;
  let tailRays = '';
  for (let k = 0; k < 7; k++) {
    const f = (k - 3) / 3;
    tailRays += `<path d="M${X0 + 1},${r1(24 + f * pw * 0.7)} L${X0 - 15},${r1(24 + f * tw * 0.85)}" stroke="${dk(tailFill, 0.4)}" stroke-width=".55" stroke-opacity=".5" fill="none"/>`;
  }
  let lobe = '';
  if (p.lobed) lobe = `<path d="M${X0 - 2},24 h-14" stroke="${INK}" stroke-width="5" stroke-linecap="round"/><path d="M${X0 - 2},24 h-14" stroke="${fin}" stroke-width="3.4" stroke-linecap="round"/>`;

  // ---- bill (behind the head)
  const bill = p.bill ? `<path d="M${nose - 6},${24 + drop - 1.7} L${nose + p.bill},${24 + drop} L${nose - 6},${24 + drop + 1.7} Z" fill="${dk(p.back ?? p.base, 0.15)}" ${ink(1)}/>` : '';

  // ---- markings, all clipped to the body
  let marks = '';
  for (const pat of p.pat ?? []) {
    if (pat === 'stripes') for (let i = 0; i < 8; i++) {
      const x = X0 + 10 + i * 6.6;
      marks += `<path d="M${x},${24 - hh - 1} q2.6,${hh * 0.3} -0.4,${hh * 0.62} t1,${hh * 0.5}" fill="none" stroke="${acc}" stroke-width="1.5" stroke-linecap="round" opacity=".85"/>`;
    }
    if (pat === 'row') for (let i = 0; i < 6; i++) marks += `<circle cx="${nose - 22 - i * 5}" cy="${24 - hh * 0.22 + i * 0.1}" r="1.15" fill="${acc}" opacity=".85"/>`;
    if (pat === 'lateral') marks += `<path d="M${X0 + 4},${24 - 0.5} Q${xm},${24 - hh * 0.25} ${nose - 15},${24 - 1.5}" fill="none" stroke="${p.accent ?? '#dfeaee'}" stroke-width="${Math.max(1.6, hh * 0.32)}" opacity=".7"/>`;
    if (pat === 'lines') for (let i = 0; i < 4; i++) marks += `<path d="M${X0 + 6},${24 - hh * 0.5 + i * hh * 0.32} Q${xm},${24 - hh * 0.6 + i * hh * 0.32} ${nose - 12},${24 - hh * 0.35 + i * hh * 0.3}" fill="none" stroke="${acc}" stroke-width=".8" opacity=".6"/>`;
    if (pat === 'gillspot') marks += `<circle cx="${nose - 24}" cy="${24 - hh * 0.05}" r="2.3" fill="${INK}" opacity=".75"/>`;
    if (pat === 'goldbrow') marks += `<path d="M${nose - 3},${24 + drop - 2} Q${nose - 14},${24 - hh * 0.95} ${nose - 26},${24 - hh * 0.6} L${nose - 26},${24 - hh * 0.2} Z" fill="#e8b84a" opacity=".55"/>`;
    if (pat === 'redscales') for (let r = 0; r < 4; r++) marks += `<path d="M${X0 + 8},${24 - hh * 0.7 + r * hh * 0.36} Q${xm},${24 - hh * 0.85 + r * hh * 0.36} ${nose - 14},${24 - hh * 0.5 + r * hh * 0.32}" fill="none" stroke="${dk(p.base, 0.4)}" stroke-width=".7" opacity=".45"/>`;
    if (pat === 'speckle') for (let i = 0; i < 26; i++) marks += `<circle cx="${r1(X0 + 6 + rng() * 52)}" cy="${r1(24 - hh * 0.95 + rng() * hh * 1.3)}" r="${r1(0.35 + rng() * 0.45)}" fill="${acc}" opacity=".8"/>`;
    if (pat === 'whitespeckle') for (let i = 0; i < 34; i++) marks += `<circle cx="${r1(X0 + 5 + rng() * 55)}" cy="${r1(24 - hh + rng() * (hh + hb))}" r="${r1(0.45 + rng() * 0.7)}" fill="#fff" opacity=".8"/>`;
    if (pat === 'spots') for (let i = 0; i < 18; i++) marks += `<ellipse cx="${r1(X0 + 8 + rng() * 50)}" cy="${r1(24 - hh * 0.9 + rng() * hh * 1.5)}" rx="${r1(0.9 + rng() * 1.3)}" ry="${r1(0.9 + rng() * 1.1)}" fill="${acc}" opacity=".7"/>`;
    if (pat === 'blotch') for (let i = 0; i < 5; i++) marks += `<ellipse cx="${r1(X0 + 12 + i * 10 + rng() * 4)}" cy="${r1(24 - hh * 0.4 + rng() * hh * 0.5)}" rx="${r1(4 + rng() * 3)}" ry="${r1(3 + rng() * 2)}" fill="${lt(p.base, 0.35)}" opacity=".45" transform="rotate(${r1(rng() * 60 - 30)} ${X0 + 12 + i * 10} 24)"/>`;
    if (pat === 'ajstripe') marks += `<path d="M${nose - 2},${24 + drop} Q${nose - 20},${24 - hh * 0.35} ${xm - 4},${24 - hh * 0.5} T${X0 + 6},${24 - pw * 0.3}" fill="none" stroke="${acc}" stroke-width="2.6" opacity=".8"/>`;
    if (pat === 'photophores') for (let i = 0; i < 10; i++) {
      // a row of light organs down the belly, the night shift's calling card
      const x = X0 + 6 + i * 5.4, y = r1(yAt(bot, x) - Math.max(1.4, hb * 0.22));
      marks += `<circle cx="${x}" cy="${y}" r="1.7" fill="${acc}" opacity=".45"/><circle cx="${x}" cy="${y}" r=".75" fill="#fff"/>`;
    }
    if (pat === 'tunaband') marks += `<path d="M${X0 + 6},24 Q${xm},${24 + hb * 0.2} ${nose - 14},${24 + hb * 0.35}" fill="none" stroke="${lt(p.belly, 0.2)}" stroke-width="1.1" opacity=".7"/>`;
    if (pat === 'marlinbars') for (let i = 0; i < 9; i++) marks += `<path d="M${X0 + 6 + i * 6},${24 - hh} L${X0 + 8 + i * 6},${24 + hb * 0.1}" stroke="${acc}" stroke-width="1.5" opacity=".6"/>`;
    if (pat === 'patches') {
      const cols = p.patColors ?? ['#f27c9a', '#f2c14e'];
      for (let i = 0; i < 9; i++) marks += `<ellipse cx="${r1(X0 + 6 + rng() * 56)}" cy="${r1(24 - hh * 0.8 + rng() * hh * 1.5)}" rx="${r1(2 + rng() * 3.4)}" ry="${r1(1.6 + rng() * 2.6)}" fill="${cols[i % cols.length]}" opacity=".8" transform="rotate(${r1(rng() * 90 - 45)} ${X0 + 30} 24)"/>`;
    }
    if (pat === 'koi') {
      const spots: [number, number, number, number, string][] = [
        [34, 20, 8, 5.5, '#f4f1ea'], [52, 17, 9, 4.6, '#e2551f'], [66, 21, 6, 4.2, '#f4f1ea'], [44, 27, 6, 3.6, '#2a2a2a'], [30, 26, 4.5, 3, '#e2551f'], [72, 26, 4, 2.6, '#e2551f'],
      ];
      for (const [cx, cy, rx, ry, c] of spots) marks += `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${c}" opacity=".92" transform="rotate(${r1(rng() * 24 - 12)} ${cx} ${cy})"/>`;
    }
  }
  const finlets = p.finlets
    ? Array.from({ length: 5 }, (_, i) => {
      const x = X0 + 4 + i * 4.6;
      return `<path d="M${x + 3},${r1(yAt(top, x + 3) + 0.5)} L${x},${r1(yAt(top, x) - 3.4)} L${x - 0.5},${r1(yAt(top, x - 0.5) + 0.5)} Z" fill="#f2d24a" ${ink(0.7)}/>` +
        `<path d="M${x + 3},${r1(yAt(bot, x + 3) - 0.5)} L${x},${r1(yAt(bot, x) + 3.4)} L${x - 0.5},${r1(yAt(bot, x - 0.5) - 0.5)} Z" fill="#f2d24a" ${ink(0.7)}/>`;
    }).join('')
    : '';

  // ---- head details
  const gx = nose - 19;
  const gill = `<path d="M${gx},${24 - hh * 0.72} Q${gx - 4},24 ${gx},${24 + hb * 0.68}" fill="none" stroke="${dk(p.base, 0.55)}" stroke-width="1" opacity=".85"/><path d="M${gx + 2.6},${24 - hh * 0.6} Q${gx - 0.5},24 ${gx + 2.6},${24 + hb * 0.5}" fill="none" stroke="${dk(p.base, 0.4)}" stroke-width=".55" opacity=".5"/>`;
  const px = gx - 1, py = 24 + hb * 0.12;
  const pect = `<path d="M${px + 2},${py - 2.6} C${px - 3},${py - 3.4} ${px - 8},${py + 0.5} ${px - 10},${py + 5.6} C${px - 6},${py + 4.6} ${px - 2},${py + 3.4} ${px + 3},${py + 2.4} Z" fill="${fin}" fill-opacity=".92" ${ink(0.9)}/>` +
    Array.from({ length: 4 }, (_, i) => `<path d="M${px + 1},${py - 0.8 + i * 1.1} L${px - 7 + i * 0.8},${py + 3.4 + i * 0.9}" stroke="${dk(fin, 0.4)}" stroke-width=".45" opacity=".55"/>`).join('');
  const ey = 24 + drop * 0.6 - hh * 0.22;
  const mouthY = 24 + drop + 1.2;
  const mouth = p.bigMouth
    ? `<path d="M${nose},${mouthY} Q${nose - 8},${mouthY + 3.6} ${nose - 15},${mouthY - 0.6}" fill="none" ${ink(1.1)}/><path d="M${nose - 1},${mouthY + 0.4} q-2,5 -8,4.2 q-3,-0.4 -4,-2" fill="${dk(p.belly, 0.1)}" fill-opacity=".85" ${ink(0.9)}/>`
    : `<path d="M${nose},${mouthY} q-3.4,2.4 -6.2,1.4" fill="none" ${ink(1)}/>`;
  const beak = p.beak ? `<path d="M${nose + 0.6},${24 + drop - 3} Q${nose + 3},${24 + drop + 1.4} ${nose - 1.4},${24 + drop + 5} L${nose - 6},${24 + drop + 4} L${nose - 6},${24 + drop - 3} Z" fill="#f4efe0" ${ink(1)}/><path d="M${nose - 5},${24 + drop + 1} h5" stroke="${INK}" stroke-width=".7"/>` : '';
  const barbels = p.barbels ? `<path d="M${nose - 1},${mouthY - 0.6} q4.4,1.2 3.6,6.4" fill="none" ${ink(0.9)}/><path d="M${nose - 3},${mouthY} q3.4,3 1,8.4" fill="none" ${ink(0.9)}/>` : '';
  const sheen = `<ellipse cx="${xm + 6}" cy="${24 - hh * 0.62}" rx="${r1(hh * 1.4)}" ry="${r1(Math.max(1.2, hh * 0.17))}" fill="#fff" opacity=".24" transform="rotate(-3 ${xm} ${24 - hh * 0.6})"/>`;

  const paths = [
    bill,
    `<path d="${tailD}" fill="${tailFill}" ${ink(1.1)}/>${tailRays}${lobe}`,
    ...dorsal.map(sweep),
    ...others.map(sweep),
    `<path d="${body}" fill="url(#b-${id})" ${ink(1.5)}/>`,
    `<g clip-path="url(#c-${id})"><path d="${body}" fill="url(#s-${id})" opacity=".2"/>${marks}</g>`,
    finlets, gill, pect, mouth, beak, barbels,
    eye(nose - 12, r1(ey), p.eyeR ?? 3.3, p.eyeColor ?? '#e8b84a'),
    sheen,
  ];
  return svg(defs, paths.join(''));
}

const D = (a: number, b: number, h: number, tip = 0.3, side: -1 | 1 = -1, color?: string): FinSpec => ({ a, b, side, h, tip, color });

const FISH: Record<string, FishP> = {
  anchovy: { base: '#a9bcc4', belly: '#f1f5f4', back: '#5e7f8d', accent: '#e4eef1', hh: 6, hb: 5.5, pw: 2.2, xm: 52, drop: 2.5, tw: 8, dorsal: [D(46, 57, 5)], pat: ['lateral'], eyeR: 3.4 },
  sardine: { base: '#6f97ad', belly: '#eef3f2', back: '#2f5670', accent: '#1f3a4f', hh: 8, hb: 7.5, pw: 2.8, xm: 52, tw: 10, dorsal: [D(44, 58, 6)], pat: ['row'], eyeR: 3.5 },
  mackerel: { base: '#3f7f8f', belly: '#e5eeea', back: '#1f4f66', accent: '#183848', hh: 8.5, hb: 7.5, pw: 2.4, xm: 56, tw: 11, dorsal: [D(58, 70, 7, 0.3), D(38, 48, 5)], pat: ['stripes'], finlets: true },
  mullet: { base: '#a9b59a', belly: '#f1f0e2', back: '#6a7a58', accent: '#5c684d', hh: 9, hb: 8, pw: 3.2, xm: 54, drop: 0.5, tw: 10, dorsal: [D(60, 70, 6, 0.4), D(36, 46, 5)], pat: ['lines'] },
  bream: { base: '#cdbfae', belly: '#f7efe4', back: '#8f7f72', accent: '#5a4a3e', hh: 14, hb: 12, pw: 3.4, xm: 54, drop: 3, tw: 12, dorsal: [D(32, 72, 7, 0.55)], pat: ['gillspot', 'goldbrow', 'lines'], eyeColor: '#f2c14e' },
  snapper: { base: '#d9644f', belly: '#f8cbb8', back: '#a8382e', accent: '#8f2c26', fin: '#c9483c', hh: 12.5, hb: 10.5, pw: 3.6, xm: 54, drop: 2, tw: 12, dorsal: [D(32, 70, 8, 0.6)], pat: ['redscales'], eyeColor: '#f2d24a' },
  seabass: { base: '#7f95a2', belly: '#e7ecec', back: '#4a6272', accent: '#2c3e4a', hh: 10.5, hb: 9, pw: 3.4, xm: 54, tw: 11, dorsal: [D(54, 70, 8, 0.3), D(32, 46, 6)], pat: ['speckle', 'gillspot'] },
  parrot: { base: '#3fa0a8', belly: '#f4c6a0', back: '#2a6f86', accent: '#f27c9a', hh: 14, hb: 12.5, pw: 4, xm: 56, nose: 85, drop: 3, tail: 'round', tw: 11, dorsal: [D(30, 72, 7, 0.5)], pat: ['patches'], patColors: ['#f27c9a', '#f2c14e', '#9be0a8'], beak: true, fin: '#f27c9a' },
  grouper: { base: '#8a7355', belly: '#d9cbb0', back: '#5a4a35', accent: '#3f3324', hh: 15, hb: 12, pw: 5, xm: 52, drop: 4, tail: 'round', tw: 13, dorsal: [D(28, 74, 8, 0.6)], pat: ['blotch', 'spots'], bigMouth: true, eyeR: 3.6 },
  amberjack: { base: '#8ea695', belly: '#eef1e2', back: '#5d7a68', accent: '#e6b83c', hh: 10, hb: 9, pw: 3, xm: 54, tw: 12, dorsal: [D(56, 70, 7, 0.3), D(34, 46, 5)], pat: ['ajstripe'], fin: '#d9b64a' },
  tuna: { base: '#2d4f78', belly: '#dde6ec', back: '#152c4b', accent: '#f2d24a', hh: 13, hb: 11, pw: 2.6, xm: 52, nose: 90, drop: 1, tail: 'lunate', tw: 14, dorsal: [D(44, 60, 9, 0.35), D(30, 36, 4)], finlets: true, pat: ['tunaband'], fin: '#3d6a9a' },
  koi: { base: '#f2b43c', belly: '#fff0c0', back: '#d98f1c', accent: '#e2551f', hh: 10, hb: 9, pw: 3.4, xm: 54, drop: 1, tail: 'fan', tw: 13, dorsal: [D(34, 62, 9, 0.4)], pat: ['koi'], barbels: true, fin: '#ffe2a0' },
  swordfish: { base: '#5a7d9c', belly: '#dfe7ec', back: '#2c4560', accent: '#22354a', hh: 10, hb: 8, pw: 2.4, xm: 44, nose: 66, drop: 0, bill: 28, tail: 'lunate', tw: 15, dorsal: [D(34, 52, 12, 0.25)], fin: '#48688a' },
  marlin: { base: '#2f5f9e', belly: '#e6f0f5', back: '#173a6d', accent: '#9fd0ff', hh: 9.5, hb: 8, pw: 2.4, xm: 44, nose: 68, drop: 0, bill: 26, tail: 'lunate', tw: 14, dorsal: [D(24, 62, 14, 0.55, -1, '#2a5590')], pat: ['marlinbars'], fin: '#2a5590' },
  sunkoi: { base: '#ff7a2a', belly: '#ffe6a0', back: '#d9401c', accent: '#ffd23a', hh: 10.5, hb: 9.5, pw: 3.4, xm: 54, drop: 1, tail: 'fan', tw: 14, dorsal: [D(32, 64, 10, 0.4, -1, '#ffb347')], pat: ['patches'], patColors: ['#ffe14a', '#ff3d1f', '#fff4c0'], barbels: true, fin: '#ffb347', eyeColor: '#fff07a' },
  ghostmarlin: { base: '#bfe6f2', belly: '#f6fcff', back: '#7fb3c9', accent: '#ffffff', hh: 9.5, hb: 8, pw: 2.4, xm: 44, nose: 68, drop: 0, bill: 26, tail: 'lunate', tw: 14, dorsal: [D(24, 62, 14, 0.55, -1, '#9fd3e6')], pat: ['marlinbars', 'whitespeckle'], fin: '#9fd3e6', eyeColor: '#7ff0ff' },
  lanternfish: { base: '#3f5a86', belly: '#9fb4d0', back: '#1f2f4f', accent: '#5fe6ff', hh: 7, hb: 6.5, pw: 2.2, xm: 56, drop: 1, tw: 9, dorsal: [D(44, 58, 6)], pat: ['photophores'], eyeR: 4.2, eyeColor: '#5fe6ff' },
  hatchetfish: { base: '#c9d6e6', belly: '#f4f8ff', back: '#5a6f8f', accent: '#9fd0ff', hh: 9, hb: 15, pw: 2, xm: 58, drop: -1, tw: 8, dorsal: [D(50, 60, 5, 0.4)], pat: ['photophores'], eyeR: 4.6, eyeColor: '#9fd0ff' },
  viperfish: { base: '#2c3d52', belly: '#5f7a8f', back: '#16202e', accent: '#7ff7e8', hh: 6, hb: 6, pw: 2.4, xm: 60, drop: 1, tw: 8, dorsal: [D(66, 72, 9, 0.2, -1, '#7ff7e8')], pat: ['photophores'], bigMouth: true, eyeR: 3.6, eyeColor: '#7ff7e8' },
  moonkoi: { base: '#dfe8ff', belly: '#ffffff', back: '#9fb0d8', accent: '#cfe0ff', hh: 10, hb: 9, pw: 3.4, xm: 54, drop: 1, tail: 'fan', tw: 14, dorsal: [D(34, 62, 9, 0.4, -1, '#eef4ff')], pat: ['patches', 'whitespeckle'], patColors: ['#b8c8f0', '#f4f8ff', '#8fa0d0'], barbels: true, fin: '#eef4ff', eyeColor: '#9fe8ff' },
  coelacanth: { base: '#4f6a8a', belly: '#9fb4c6', back: '#2f4560', accent: '#ffffff', hh: 11, hb: 10, pw: 4, xm: 52, drop: 2, tail: 'round', tw: 10, dorsal: [D(50, 62, 7, 0.4), D(30, 42, 6)], pat: ['whitespeckle'], lobed: true, fin: '#3d5878' },
};

// ================================================================== flatfish & eel
function flounder(id: string, c: { base: string; belly: string }): string {
  const rng = mulberry32(hashString(id));
  const defs = vgrad(`b-${id}`, [[0, lt(c.base, 0.12)], [1, dk(c.base, 0.2)]]) + `<clipPath id="c-${id}"><ellipse cx="50" cy="25" rx="31" ry="14.5"/></clipPath>`;
  let spots = '';
  for (let i = 0; i < 26; i++) spots += `<circle cx="${r1(24 + rng() * 52)}" cy="${r1(13 + rng() * 24)}" r="${r1(0.8 + rng() * 2)}" fill="${rng() < 0.3 ? '#d9853a' : dk(c.base, 0.45)}" opacity="${r1(0.35 + rng() * 0.4)}"/>`;
  let rays = '';
  for (let i = 0; i < 22; i++) {
    const a = Math.PI * 0.08 + (i / 21) * Math.PI * 1.84;
    rays += `<path d="M${r1(50 + Math.cos(a) * 31)},${r1(25 + Math.sin(a) * 14.5)} L${r1(50 + Math.cos(a) * 38)},${r1(25 + Math.sin(a) * 19.5)}" stroke="${dk(c.base, 0.5)}" stroke-width=".6" opacity=".55"/>`;
  }
  return svg(defs,
    `<ellipse cx="50" cy="25" rx="39" ry="20" fill="${mix(c.base, c.belly, 0.25)}" ${ink(1.3)}/>${rays}` +
    `<path d="M14,25 L4,17 Q1,25 4,33 Z" fill="${mix(c.base, c.belly, 0.25)}" ${ink(1.1)}/>` +
    `<ellipse cx="50" cy="25" rx="31" ry="14.5" fill="url(#b-${id})" ${ink(1.5)}/>` +
    `<g clip-path="url(#c-${id})">${spots}<path d="M22,25 Q50,23 74,26" stroke="${dk(c.base, 0.5)}" stroke-width=".9" fill="none" opacity=".5"/></g>` +
    `<path d="M68,30 q8,-1 12,5 q-8,4 -13,-1 z" fill="${mix(c.base, c.belly, 0.3)}" ${ink(0.9)}/>` +
    `<path d="M80,26 q3.4,1.4 2.4,4.6" fill="none" ${ink(1)}/>` +
    eye(74, 17.5, 3.3, '#d9a83c') + eye(69, 15, 2.9, '#d9a83c') +
    `<ellipse cx="48" cy="19" rx="18" ry="1.8" fill="#fff" opacity=".2"/>`);
}

function moray(id: string, c: { base: string; belly: string; spot: string }): string {
  const path = 'M4,40 C14,47 22,34 32,34 S46,24 56,26 S70,18 76,21';
  const defs = vgrad(`b-${id}`, [[0, c.base], [1, c.belly]]);
  return svg(defs,
    `<path d="${path}" transform="translate(0,-5)" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" opacity=".9"/>` +
    `<path d="${path}" transform="translate(0,-5)" fill="none" stroke="${dk(c.base, 0.1)}" stroke-width="2.4" stroke-linecap="round" opacity=".85"/>` +
    `<path d="${path}" fill="none" stroke="${INK}" stroke-width="10.4" stroke-linecap="round"/>` +
    `<path d="${path}" fill="none" stroke="url(#b-${id})" stroke-width="8.2" stroke-linecap="round"/>` +
    `<path d="${path}" fill="none" stroke="${c.belly}" stroke-width="2.4" stroke-linecap="round" transform="translate(0,2.6)" opacity=".45"/>` +
    `<path d="${path}" fill="none" stroke="${c.spot}" stroke-width="3.2" stroke-linecap="round" stroke-dasharray="0.1 5.6" opacity=".85" transform="translate(0,-1.4)"/>` +
    `<path d="${path}" fill="none" stroke="${dk(c.base, 0.5)}" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="0.1 3.4" opacity=".55" transform="translate(0,1.6)"/>` +
    // head with a gaping mouth full of needle teeth
    `<path d="M70,15 C78,13 88,16 92,22 L92,23 L78,25 C73,25 69,22 70,15 Z" fill="${c.base}" ${ink(1.3)}/>` +
    `<path d="M92,23.5 C86,29.5 78,29 72,26 L78,25 Z" fill="${c.belly}" ${ink(1.3)}/>` +
    `<path d="M91,22.6 L78,25.2 L72,26.4" fill="none" stroke="${INK}" stroke-width="1.6"/><path d="M90.6,23 C86,28 79,27.6 74,26" fill="#6b1f2a" opacity=".8"/>` +
    Array.from({ length: 6 }, (_, i) => `<path d="M${88 - i * 2.6},${23.6 - i * 0.3} l0.7,2.2 l0.9,-2.1 Z" fill="#fbf7ea"/><path d="M${87 - i * 2.4},${24.6 + i * 0.1} l0.6,-2 l0.9,2 Z" fill="#fbf7ea"/>`).join('') +
    `<circle cx="86.5" cy="18.4" r="0.9" fill="${INK}"/>` + eye(80, 18, 2.6, '#e8d848') +
    `<path d="M88,18 q1.6,-0.2 2,1.2" fill="none" ${ink(0.8)}/><path d="M70,17 q1.8,3 0.6,6.4" fill="none" stroke="${dk(c.base, 0.5)}" stroke-width=".9"/>`);
}

// ================================================================== crustaceans
function crab(id: string, c: { base: string; light: string; king?: boolean }): string {
  const defs = vgrad(`b-${id}`, [[0, lt(c.base, 0.22)], [1, dk(c.base, 0.2)]]);
  const big = !!c.king;
  const cx = 48, cy = big ? 28 : 29, rx = big ? 15 : 20, ry = big ? 10 : 12.5;
  let legs = '', claws = '';
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const y0 = cy - 1 + i * 4.2, x0 = cx + s * (rx - 2);
      const kx = x0 + s * (big ? 12 : 9), ky = y0 - 5 + i * 0.8, fx = kx + s * (big ? 5 : 4), fy = y0 + (big ? 11 : 10) - i;
      const d = `M${x0},${y0} L${kx},${ky} L${fx},${fy}`;
      legs += `<path d="${d}" fill="none" stroke="${INK}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="${mix(c.base, c.light, 0.2)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    const ax = cx + s * (rx - 4), ay = cy - 5;
    const ex = cx + s * (rx + (big ? 9 : 7)), ey = cy - (big ? 11 : 12);
    const fx = ex + s * 3, fy = ey - 8;
    claws += `<path d="M${ax},${ay} L${ex},${ey}" stroke="${INK}" stroke-width="4.2" stroke-linecap="round"/><path d="M${ax},${ay} L${ex},${ey}" stroke="${c.base}" stroke-width="2.8" stroke-linecap="round"/>` +
      `<path d="M${ex - s * 4},${ey} Q${ex - s * 6},${fy + 2} ${fx - s * 1},${fy - 3} Q${fx + s * 3},${fy} ${ex + s * 5},${ey - 2} Q${ex + s * 5},${ey + 3} ${ex + s * 1},${ey + 4} Z" fill="url(#b-${id})" ${ink(1.2)}/>` +
      `<path d="M${fx - s * 1},${fy - 3} Q${fx - s * 5},${fy + 5} ${ex - s * 1},${ey - 1}" fill="none" stroke="${INK}" stroke-width="1.1"/>` +
      `<path d="M${fx - s * 0.6},${fy - 2.6} l${s * 1},2.6" stroke="#f6e9c8" stroke-width="1.2" stroke-linecap="round"/>`;
  }
  let spikes = '';
  if (big) for (let i = 0; i < 13; i++) {
    const a = Math.PI * (0.05 + (i / 12) * 0.9);
    const px = cx + Math.cos(a + Math.PI) * rx, py = cy + Math.sin(a + Math.PI) * ry * 0.95;
    spikes += `<path d="M${r1(px - 1.3)},${r1(py + 0.8)} L${r1(px + Math.cos(a + Math.PI) * 4)},${r1(py + Math.sin(a + Math.PI) * 4.4)} L${r1(px + 1.3)},${r1(py + 0.8)} Z" fill="${dk(c.base, 0.1)}" ${ink(0.8)}/>`;
  }
  const rng = mulberry32(hashString(id));
  let bumps = '';
  for (let i = 0; i < 16; i++) bumps += `<circle cx="${r1(cx + (rng() - 0.5) * rx * 1.5)}" cy="${r1(cy + (rng() - 0.5) * ry * 1.3)}" r="${r1(0.5 + rng() * 0.9)}" fill="${rng() < 0.5 ? c.light : dk(c.base, 0.4)}" opacity=".6"/>`;
  return svg(defs,
    legs + claws + spikes +
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#b-${id})" ${ink(1.5)}/>` +
    `<path d="M${cx - rx * 0.6},${cy + 2} Q${cx},${cy - 3} ${cx + rx * 0.6},${cy + 2}" fill="none" stroke="${dk(c.base, 0.45)}" stroke-width="1" opacity=".7"/>` +
    `<path d="M${cx},${cy - ry + 3} V${cy + 3}" stroke="${dk(c.base, 0.45)}" stroke-width=".9" opacity=".6"/>` + bumps +
    `<path d="M${cx - 5},${cy + ry - 2.5} q5,3.4 10,0" fill="none" ${ink(1)}/>` +
    `<path d="M${cx - 5},${cy - ry + 1.5} L${cx - 6.6},${cy - ry - 3.2}" stroke="${INK}" stroke-width="1.6" stroke-linecap="round"/><path d="M${cx + 5},${cy - ry + 1.5} L${cx + 6.6},${cy - ry - 3.2}" stroke="${INK}" stroke-width="1.6" stroke-linecap="round"/>` +
    `<circle cx="${cx - 6.6}" cy="${cy - ry - 4}" r="2.2" fill="#fbf7ea" ${ink(1)}/><circle cx="${cx + 6.6}" cy="${cy - ry - 4}" r="2.2" fill="#fbf7ea" ${ink(1)}/><circle cx="${cx - 6.6}" cy="${cy - ry - 4.2}" r="1.1" fill="${INK}"/><circle cx="${cx + 6.6}" cy="${cy - ry - 4.2}" r="1.1" fill="${INK}"/>`);
}

function shrimp(id: string, c: { base: string; band: string }): string {
  const pts: Pt[] = [[66, 22], [57, 10], [42, 8], [30, 17], [27, 30], [20, 38]];
  const sp = spline(pts, 12);
  const N = sp.length;
  const cxm = pts.reduce((a, p) => a + p[0], 0) / pts.length, cym = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const defs = vgrad(`b-${id}`, [[0, lt(c.base, 0.4)], [1, c.base]]);
  const belly = (q: (typeof sp)[number]) => {
    let nx = -q.ty, ny = q.tx;
    if (nx * (cxm - q.x) + ny * (cym - q.y) < 0) { nx = -nx; ny = -ny; }
    return { nx, ny };
  };
  const tail = sp[N - 1];
  const tAng = (Math.atan2(tail.ty, tail.tx) * 180) / Math.PI;
  let out = '';
  // tail fan: telson in the middle, uropods either side
  for (let i = -2; i <= 2; i++) out += `<ellipse cx="${r1(tail.x + tail.tx * 5)}" cy="${r1(tail.y + tail.ty * 5)}" rx="6.4" ry="${i === 0 ? 2.8 : 2.4}" fill="${lt(c.base, 0.2)}" fill-opacity=".92" ${ink(0.9)} transform="rotate(${r1(tAng + i * 24)} ${r1(tail.x)} ${r1(tail.y)})"/>`;
  // six abdominal segments, tail first so each overlaps the next
  const idxs = [56, 47, 38, 29, 20, 12];
  let paddles = '';
  idxs.forEach((idx, k) => {
    const q = sp[idx], b = belly(q), t = idx / (N - 1);
    const ry = 7.6 * (1 - 0.5 * t), rot = (Math.atan2(q.ty, q.tx) * 180) / Math.PI;
    paddles += `<path d="M${r1(q.x + b.nx * ry * 0.8)},${r1(q.y + b.ny * ry * 0.8)} l${r1(b.nx * 3.6 - q.tx * 2)},${r1(b.ny * 3.6 - q.ty * 2)}" stroke="${INK}" stroke-width="1.5" stroke-linecap="round"/>`;
    out += `<ellipse cx="${r1(q.x)}" cy="${r1(q.y)}" rx="5.8" ry="${r1(ry)}" fill="${k % 2 ? mix(c.base, c.band, 0.55) : c.base}" ${ink(1.1)} transform="rotate(${r1(rot)} ${r1(q.x)} ${r1(q.y)})"/>` +
      `<ellipse cx="${r1(q.x - q.ty * ry * 0.35)}" cy="${r1(q.y + q.tx * ry * 0.35)}" rx="3.4" ry="${r1(ry * 0.4)}" fill="#fff" opacity=".22" transform="rotate(${r1(rot)} ${r1(q.x - q.ty * ry * 0.35)} ${r1(q.y + q.tx * ry * 0.35)})"/>`;
  });
  return svg(defs,
    paddles +
    // walking legs and antennae
    [0, 1, 2, 3].map((i) => `<path d="M${58 + i * 3},27 l${-2 + i * 0.4},7 l-2.4,4" fill="none" stroke="${INK}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>`).join('') +
    `<path d="M75,20 Q88,3 95,11" fill="none" stroke="${INK}" stroke-width="1.1" stroke-linecap="round"/><path d="M75,23 Q90,17 95,26" fill="none" stroke="${INK}" stroke-width=".9" stroke-linecap="round"/>` +
    out +
    // carapace, rostrum, eye
    `<path d="M74,13 L88,8 L77,19 Z" fill="${c.band}" ${ink(1)}/><path d="M77,12.4 l2.4,3.2 M80,11.4 l2,3.4" stroke="${INK}" stroke-width=".8" stroke-linecap="round"/>` +
    `<ellipse cx="64" cy="20" rx="12" ry="9" fill="url(#b-${id})" ${ink(1.4)} transform="rotate(-24 64 20)"/>` +
    `<path d="M56,17 Q64,10 72,16" fill="none" stroke="${dk(c.base, 0.35)}" stroke-width=".9" opacity=".6"/><path d="M54,22 Q64,26 72,22" fill="none" stroke="${dk(c.base, 0.35)}" stroke-width=".8" opacity=".5"/>` +
    `<circle cx="73" cy="21" r="3" fill="#1c140e" ${ink(0.8)}/><circle cx="72.2" cy="20" r=".95" fill="#fff"/>` +
    `<ellipse cx="60" cy="12.6" rx="6" ry="1.6" fill="#fff" opacity=".28" transform="rotate(-24 60 12.6)"/>`);
}

function lobster(id: string, c: { base: string; band: string }): string {
  const defs = vgrad(`b-${id}`, [[0, lt(c.base, 0.2)], [1, dk(c.base, 0.18)]]);
  let out = '';
  // tail fan
  for (let i = -2; i <= 2; i++) out += `<ellipse cx="${8 - Math.abs(i) * 0.6}" cy="${33 + i * 3}" rx="6" ry="2.6" fill="${lt(c.base, 0.1)}" ${ink(1)} transform="rotate(${i * 26} 12 33)"/>`;
  for (let i = 0; i < 6; i++) {
    const x = 16 + i * 5.4, y = 31 - i * 0.8, r = 5.6 + i * 0.35;
    out += `<ellipse cx="${x}" cy="${y}" rx="3.6" ry="${r}" fill="${i % 2 ? c.band : c.base}" ${ink(1)}/><path d="M${x + 1},${y - r + 1} V${y + r - 1}" stroke="${dk(c.base, 0.4)}" stroke-width=".6" opacity=".5"/>`;
    out += `<path d="M${x},${y + r - 0.5} l-1.6,3.6" stroke="${INK}" stroke-width="1" stroke-linecap="round"/>`;
  }
  // long spiny antennae (a spiny lobster has no crushing claws, just these)
  const ant = (d: string, w: number) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w + 1.6}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${c.base}" stroke-width="${w}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${INK}" stroke-width="${w * 0.9}" stroke-dasharray="0.1 3" stroke-linecap="round" opacity=".7"/>`;
  out += ant('M66,18 C74,10 84,5 95,3', 2.2) + ant('M65,21 C75,17 86,13 95,11', 2) + `<path d="M64,24 C74,26 84,24 92,20" stroke="${INK}" stroke-width=".9" fill="none"/><path d="M64,26 C74,29 84,29 93,26" stroke="${INK}" stroke-width=".8" fill="none"/>`;
  let legs = '';
  for (let i = 0; i < 5; i++) {
    const x = 42 + i * 4.6;
    legs += `<path d="M${x},33 l${2 + i * 0.6},5 l${-2},6" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M${x},33 l${2 + i * 0.6},5 l${-2},6" fill="none" stroke="${c.base}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  return svg(defs, `<g transform="translate(5,2) scale(0.93)">` +
    legs + out +
    `<path d="M38,29 C38,15 54,11 68,17 C72,19 72,29 66,31 L44,33 Z" fill="url(#b-${id})" ${ink(1.5)}/>` +
    `<path d="M50,15 Q52,24 46,32 M58,14 Q60,22 56,32" fill="none" stroke="${dk(c.base, 0.4)}" stroke-width=".8" opacity=".6"/>` +
    `<path d="M40,22 Q56,24 68,22" fill="none" stroke="${c.band}" stroke-width="2" opacity=".6"/>` +
    Array.from({ length: 5 }, (_, i) => `<path d="M${44 + i * 5},${16 - Math.sin(i) * 0.6} l1.1,-2.6 l1.1,2.6 Z" fill="${dk(c.base, 0.25)}" ${ink(0.6)}/>`).join('') +
    `<path d="M66,15 l4,-5 l1.6,5 Z" fill="${dk(c.base, 0.2)}" ${ink(0.8)}/>` +
    `<circle cx="65" cy="19.5" r="2.5" fill="#1c140e" ${ink(0.8)}/><circle cx="64.4" cy="18.8" r=".8" fill="#fff"/>` +
    `<circle cx="47" cy="19" r="1.5" fill="${c.band}" opacity=".7"/><circle cx="55" cy="22" r="1.2" fill="${c.band}" opacity=".7"/><circle cx="60" cy="26" r="1.3" fill="${c.band}" opacity=".7"/></g>`);
}

// ================================================================== cephalopods
function squid(id: string, c: { base: string; back: string; dot: string; giant?: boolean; eye?: string }): string {
  const rng = mulberry32(hashString(id));
  const giant = !!c.giant;
  const defs = vgrad(`b-${id}`, [[0, c.back], [0.55, c.base], [1, lt(c.base, 0.35)]]) + rgrad(`g-${id}`, c.eye ?? '#f2c14e', c.eye ?? '#f2c14e', 0) +
    `<clipPath id="c-${id}"><path d="M6,24 C16,14 38,13 60,17 L60,31 C38,35 16,34 6,24 Z"/></clipPath>`;
  let dots = '';
  for (let i = 0; i < 46; i++) dots += `<circle cx="${r1(10 + rng() * 48)}" cy="${r1(15 + rng() * 18)}" r="${r1(0.4 + rng() * 0.9)}" fill="${c.dot}" opacity="${r1(0.3 + rng() * 0.45)}"/>`;
  const arm = (y0: number, curl: number, len: number, w: number, club = false) => {
    const x1 = 62 + len * 0.5, x2 = 62 + len;
    const d = `M60,${y0} C${x1},${y0 + curl} ${x1 + 6},${y0 - curl} ${x2},${y0 + curl * 0.4}`;
    let s = `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w + 1.5}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${c.base}" stroke-width="${w}" stroke-linecap="round"/>`;
    s += `<path d="${d}" fill="none" stroke="${lt(c.base, 0.6)}" stroke-width="${w * 0.45}" stroke-dasharray="0.1 ${giant ? 2.4 : 2}" stroke-linecap="round" opacity=".85"/>`;
    if (club) s += `<ellipse cx="${x2}" cy="${y0 + curl * 0.4}" rx="${giant ? 3.6 : 3}" ry="${giant ? 2.4 : 2}" fill="${c.base}" ${ink(0.9)}/>`;
    return s;
  };
  let arms = '';
  const ys = [19.5, 21.5, 23.5, 25.5, 27.5, 29];
  ys.forEach((y, i) => { arms += arm(y, (i % 2 ? 3 : -3) * (0.6 + rng() * 0.6), 20 + rng() * 6 - (giant ? 0 : 2), giant ? 2.4 : 1.8); });
  arms += arm(22, -5, giant ? 33 : 31, giant ? 2 : 1.4, true) + arm(26.5, 5, giant ? 34 : 32, giant ? 2 : 1.4, true);
  if (giant) for (let i = 0; i < 3; i++) arms += `<path d="M${82 + i * 3},${21 + i} q2,-2.6 3.6,-0.6" fill="none" stroke="${INK}" stroke-width="1"/>`;
  const fins = `<path d="M6,24 C10,12 18,6 26,12 C20,15 16,18 14,24 C16,30 20,33 26,36 C18,42 10,36 6,24 Z" fill="${mix(c.base, c.back, 0.35)}" ${ink(1.2)}/>` +
    `<path d="M9,24 L22,13 M9,24 L22,35 M10,24 L20,24" stroke="${dk(c.base, 0.45)}" stroke-width=".55" opacity=".5"/>`;
  return svg(defs, `<g transform="translate(-1,1.4) scale(0.92)">` +
    arms + fins +
    `<path d="M6,24 C16,14 38,13 60,17 L60,31 C38,35 16,34 6,24 Z" fill="url(#b-${id})" ${ink(1.5)}/>` +
    `<g clip-path="url(#c-${id})">${dots}</g>` +
    `<path d="M14,20 C30,16 46,16 58,19" fill="none" stroke="#fff" stroke-width="1.6" opacity=".22" stroke-linecap="round"/>` +
    `<path d="M58,16 C64,17 68,20 68,24 C68,28 64,31 58,32 Z" fill="${mix(c.base, c.back, 0.2)}" ${ink(1.3)}/>` +
    (giant
      ? `<circle cx="63" cy="21" r="5.2" fill="#160f1a" ${ink(1.2)}/><circle cx="63" cy="21" r="3.9" fill="url(#g-${id})"/><circle cx="63" cy="21" r="3.9" fill="${c.eye}" opacity=".8"/><rect x="62.4" y="17.6" width="1.3" height="6.8" rx=".6" fill="#160f1a"/><circle cx="61.6" cy="19.4" r="1" fill="#fff" opacity=".8"/>`
      : `<circle cx="63.4" cy="21.5" r="4.2" fill="#fbf7ea" ${ink(1.1)}/><circle cx="64" cy="21.5" r="2.6" fill="#1c140e"/><circle cx="63" cy="20.4" r=".9" fill="#fff"/>`) + `</g>`);
}

function cuttlefish(id: string, c: { base: string; stripe: string }): string {
  const mantle = 'M6,24 C14,12 40,10 66,15 L66,33 C40,38 14,36 6,24 Z';
  const defs = vgrad(`b-${id}`, [[0, dk(c.base, 0.18)], [0.6, c.base], [1, lt(c.base, 0.3)]]) + `<clipPath id="c-${id}"><path d="${mantle}"/></clipPath>`;
  let stripes = '';
  for (let i = 0; i < 10; i++) stripes += `<path d="M${13 + i * 5.4},${11 + (i % 2)} q3.4,${6 + (i % 3)} 0.4,${11 + (i % 3)} t0.6,${9}" fill="none" stroke="${c.stripe}" stroke-width="${i % 2 ? 1.6 : 2.6}" stroke-linecap="round" opacity=".7"/>`;
  let skirtRays = '';
  for (let i = 0; i < 16; i++) {
    const x = 12 + i * 3.6;
    skirtRays += `<path d="M${x},${17.4 - Math.sin(i / 16 * 3) * 1.4} v-3.4 M${x},${30.6 + Math.sin(i / 16 * 3) * 1.4} v3.4" stroke="${dk(c.base, 0.4)}" stroke-width=".55" opacity=".5"/>`;
  }
  let arms = '';
  for (let i = 0; i < 8; i++) {
    const y = 18.5 + i * 1.6, d = `M68,${y} q6,${i % 2 ? 3 : -3} 11,${(i - 3.5) * 1.5}`;
    arms += `<path d="${d}" fill="none" stroke="${INK}" stroke-width="3.6" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${mix(c.base, c.stripe, 0.15)}" stroke-width="2.2" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${lt(c.base, 0.7)}" stroke-width=".9" stroke-dasharray="0.1 2.2" stroke-linecap="round"/>`;
  }
  for (const s2 of [-1, 1]) {
    const d = `M68,${24 + s2 * 1.6} C80,${24 + s2 * 9} 86,${24 - s2 * 5} 92,${24 + s2 * 3}`;
    arms += `<path d="${d}" fill="none" stroke="${INK}" stroke-width="2.8" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${c.base}" stroke-width="1.4" stroke-linecap="round"/><ellipse cx="92" cy="${24 + s2 * 3}" rx="2.4" ry="1.6" fill="${c.base}" ${ink(0.8)}/>`;
  }
  return svg(defs,
    arms +
    // the swimming skirt runs the whole length of the mantle on both sides
    `<path d="${mantle}" fill="${lt(c.base, 0.38)}" fill-opacity=".9" ${ink(1.2)} transform="translate(0,24) scale(1,1.26) translate(0,-24)"/>` + skirtRays +
    `<path d="${mantle}" fill="url(#b-${id})" ${ink(1.5)}/><g clip-path="url(#c-${id})">${stripes}<ellipse cx="38" cy="16" rx="24" ry="2" fill="#fff" opacity=".22"/></g>` +
    `<path d="M62,14 C71,15 75,19 74,24 C75,29 71,33 62,34 Z" fill="${mix(c.base, c.stripe, 0.18)}" ${ink(1.3)}/>` +
    `<ellipse cx="69" cy="20" rx="3.6" ry="4" fill="#efe6b4" ${ink(1)}/><path d="M66.6,21 q1,-3 2.4,0 q1.4,-3 2.4,0" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="67.6" cy="18.6" r=".8" fill="#fff"/>` +
    `<ellipse cx="69" cy="29" rx="3.6" ry="3.4" fill="#efe6b4" ${ink(1)}/><path d="M66.6,29.4 q1,-2.6 2.4,0 q1.4,-2.6 2.4,0" fill="none" stroke="${INK}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`);
}

function octopus(id: string, c: { base: string; back: string; spot: string }): string {
  const rng = mulberry32(hashString(id));
  const defs = vgrad(`b-${id}`, [[0, c.back], [1, lt(c.base, 0.2)]]) + `<clipPath id="c-${id}"><ellipse cx="38" cy="19" rx="21" ry="16"/></clipPath>`;
  const armDefs: string[] = [
    'M30,32 C24,40 12,38 8,44', 'M34,33 C30,44 20,45 18,40', 'M38,34 C38,44 30,47 27,44', 'M42,34 C46,43 40,47 36,44',
    'M46,33 C54,42 62,40 66,45', 'M49,30 C60,34 68,32 74,38', 'M50,27 C62,28 70,24 78,30', 'M28,30 C20,32 12,28 6,34',
  ];
  let arms = '';
  for (const d of armDefs) arms += `<path d="${d}" fill="none" stroke="${INK}" stroke-width="6.4" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${c.base}" stroke-width="4.4" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${lt(c.base, 0.6)}" stroke-width="1.7" stroke-dasharray="0.1 3.1" stroke-linecap="round" transform="translate(0,1)"/>`;
  let spots = '';
  for (let i = 0; i < 26; i++) spots += `<circle cx="${r1(20 + rng() * 38)}" cy="${r1(6 + rng() * 26)}" r="${r1(0.6 + rng() * 1.5)}" fill="${c.spot}" opacity="${r1(0.25 + rng() * 0.4)}"/>`;
  return svg(defs,
    arms +
    `<ellipse cx="38" cy="19" rx="21" ry="16" fill="url(#b-${id})" ${ink(1.5)}/><g clip-path="url(#c-${id})">${spots}</g>` +
    `<path d="M50,26 C60,25 66,28 66,31 C66,34 58,34 50,33 Z" fill="${c.base}" ${ink(1.3)}/>` +
    `<ellipse cx="30" cy="9" rx="9" ry="2.2" fill="#fff" opacity=".22" transform="rotate(-12 30 9)"/>` +
    `<ellipse cx="55" cy="25" rx="4.8" ry="5.2" fill="#f0e3a4" ${ink(1.2)}/><rect x="52.4" y="24" width="5.4" height="2.2" rx="1" fill="${INK}"/><circle cx="53.6" cy="22.8" r=".9" fill="#fff"/>` +
    `<path d="M46,21 q4,-4.4 9,-3.4" fill="none" stroke="${dk(c.base, 0.4)}" stroke-width="1.2" stroke-linecap="round"/>`);
}

// ================================================================== sharks & rays
interface SharkP { back: string; belly: string; hammer?: boolean; teeth?: boolean; scars?: boolean; big?: boolean }
function shark(id: string, p: SharkP): string {
  const rng = mulberry32(hashString(id));
  const nose = p.hammer ? 78 : 91, X0 = 22, xm = 52;
  const hh = p.big ? 12.5 : 10.5, hb = p.big ? 11 : 9;
  const defs = vgrad(`b-${id}`, [[0, dk(p.back, 0.15)], [0.52, p.back], [0.55, p.belly], [1, lt(p.belly, 0.3)]]) +
    `<clipPath id="c-${id}"><path id="bd-${id}" d="M${nose},${25} C${nose - 4},${24 - hh * 0.6} ${xm + 14},${24 - hh} ${xm},${24 - hh} C${xm - 14},${24 - hh} ${X0 + 12},${24 - 3} ${X0},${24 - 2.6} L${X0},${24 + 2.6} C${X0 + 12},${24 + 3} ${xm - 14},${24 + hb} ${xm},${24 + hb} C${xm + 14},${24 + hb} ${nose - 8},${24 + 4} ${nose},25 Z"/></clipPath>`;
  const body = `M${nose},25 C${nose - 4},${24 - hh * 0.6} ${xm + 14},${24 - hh} ${xm},${24 - hh} C${xm - 14},${24 - hh} ${X0 + 12},21 ${X0},${24 - 2.6} L${X0},${24 + 2.6} C${X0 + 12},27 ${xm - 14},${24 + hb} ${xm},${24 + hb} C${xm + 14},${24 + hb} ${nose - 8},28.5 ${nose},25 Z`;
  const dark = dk(p.back, 0.15);
  const tail = `<path d="M${X0 + 1},${24 - 2.6} C${X0 - 4},${24 - 5} ${X0 - 8},${24 - 14} ${X0 - 16},${24 - 21} C${X0 - 14},${24 - 12} ${X0 - 12},${24 - 6} ${X0 - 9},24 C${X0 - 10},27 ${X0 - 10},30 ${X0 - 13},${24 + 8} C${X0 - 6},${24 + 6} ${X0 - 2},${24 + 4} ${X0 + 1},${24 + 2.6} Z" fill="${dark}" ${ink(1.3)}/>`;
  const dorsal = `<path d="M${xm + 5},${24 - hh + 2.2} C${xm - 1},${24 - hh - 5} ${xm - 7},${24 - hh - 11} ${xm - 8},${24 - hh - 14} C${xm - 14},${24 - hh - 8} ${xm - 16},${24 - hh - 2} ${xm - 19},${24 - hh + 3.8} L${xm - 6},${24 - hh + 3.6} Z" fill="${dark}" ${ink(1.3)}/>`;
  const dorsal2 = `<path d="M${X0 + 16},${24 - 4.2} L${X0 + 12},${24 - 9} L${X0 + 9},${24 - 3.6} Z" fill="${dark}" ${ink(0.9)}/><path d="M${X0 + 15},${24 + 4.2} L${X0 + 11},${24 + 8} L${X0 + 8},${24 + 3.6} Z" fill="${dark}" ${ink(0.9)}/>`;
  const pect = `<path d="M${nose - 26},${24 + 5} C${nose - 32},${24 + 10} ${nose - 40},${24 + 15} ${nose - 46},${24 + 19} C${nose - 40},${24 + 12} ${nose - 36},${24 + 9} ${nose - 32},${24 + 5} Z" fill="${dark}" ${ink(1.2)}/>`;
  let gills = '';
  for (let i = 0; i < 5; i++) gills += `<path d="M${nose - 26 - i * 2.4},${24 - 4.4 + i * 0.25} q-1.6,5 0,9.4" fill="none" stroke="${dk(p.back, 0.55)}" stroke-width="1" stroke-linecap="round" opacity=".85"/>`;
  let mouth = '';
  if (p.hammer) {
    mouth = `<ellipse cx="${nose + 5}" cy="24" rx="5.6" ry="${p.big ? 13 : 12}" fill="${p.back}" ${ink(1.4)} transform="rotate(-4 ${nose + 5} 24)"/><path d="M${nose + 2},${24 - 12} q3,-0.4 6,0.6 M${nose + 2},${24 + 12} q3,0.4 6,-0.6" fill="none" stroke="${dk(p.back, 0.5)}" stroke-width=".8" opacity=".6"/>` +
      eye(nose + 7, 24 - 11, 2.4, '#e8d16a') + eye(nose + 7, 24 + 11, 2.4, '#e8d16a') +
      `<path d="M${nose - 1},${27.5} q-5,3.4 -12,1.4" fill="none" ${ink(1.2)}/>`;
  } else {
    const my = 27.2;
    mouth = p.teeth
      ? `<path d="M${nose - 1},${my - 1} Q${nose - 14},${my + 7.4} ${nose - 27},${my - 1.4} L${nose - 25},${my - 3.2} Q${nose - 13},${my + 1.4} ${nose - 1},${my - 1.6} Z" fill="#5a1c24" ${ink(1.1)}/>` +
        Array.from({ length: 9 }, (_, i) => `<path d="M${nose - 3 - i * 2.6},${r1(my - 1.6 + i * 0.05 + Math.abs(i - 4) * 0.1)} l1.1,3.2 l1.1,-3.2 Z" fill="#fbf7ea" ${ink(0.5)}/><path d="M${nose - 3.5 - i * 2.6},${r1(my + 2.4 + Math.sin(i) * 0.4 + 1.6)} l1,-2.8 l1.1,2.8 Z" fill="#fbf7ea" ${ink(0.5)}/>`).join('')
      : `<path d="M${nose},${my - 1} q-8,4.6 -15,1" fill="none" ${ink(1.2)}/>`;
    mouth += `<circle cx="${nose - 10}" cy="${22.4}" r="${p.big ? 2.3 : 1.8}" fill="${INK}"/><circle cx="${nose - 10.6}" cy="${21.8}" r=".6" fill="#fff"/><circle cx="${nose - 2}" cy="23" r=".6" fill="${INK}"/>`;
  }
  let scars = '';
  if (p.scars) for (let i = 0; i < 6; i++) scars += `<path d="M${r1(30 + rng() * 32)},${r1(16 + rng() * 10)} l${r1(3 + rng() * 5)},${r1(-1 + rng() * 3)}" stroke="${lt(p.back, 0.45)}" stroke-width="1" opacity=".7" stroke-linecap="round"/>`;
  return svg(defs,
    tail + dorsal2 + dorsal + `<path d="${body}" fill="url(#b-${id})" ${ink(1.5)}/>` +
    `<g clip-path="url(#c-${id})">${scars}<path d="M${X0 + 4},22 Q${xm},${24 - hh * 0.8} ${nose - 8},22" fill="none" stroke="#fff" stroke-width="1.6" opacity=".16"/></g>` +
    pect + gills + mouth);
}

function stingray(id: string, c: { base: string; spot: string; light: string }): string {
  const rng = mulberry32(hashString(id));
  const defs = vgrad(`b-${id}`, [[0, lt(c.base, 0.12)], [1, dk(c.base, 0.18)]], 1, 0) + `<clipPath id="c-${id}"><path d="M84,24 C72,10 52,2 34,8 C24,12 20,18 20,24 C20,30 24,36 34,40 C52,46 72,38 84,24 Z"/></clipPath>`;
  let spots = '';
  for (let i = 0; i < 34; i++) spots += `<circle cx="${r1(24 + rng() * 54)}" cy="${r1(8 + rng() * 32)}" r="${r1(0.5 + rng() * 1.3)}" fill="${rng() < 0.6 ? c.light : c.spot}" opacity=".6"/>`;
  return svg(defs,
    `<path d="M22,24 C14,24 9,25 4,26 C10,27 15,26 22,26 Z" fill="${dk(c.base, 0.2)}" ${ink(1.1)}/><path d="M11,24.6 l-2.4,-3.2 l4.6,1.4 Z" fill="#f4efe0" ${ink(0.8)}/>` +
    `<path d="M84,24 C72,10 52,2 34,8 C24,12 20,18 20,24 C20,30 24,36 34,40 C52,46 72,38 84,24 Z" fill="${lt(c.base, 0.45)}" ${ink(1.5)}/>` +
    `<path d="M82,24 C71,12 52,5 35,10 C26,13 23,18 23,24 C23,30 26,35 35,38 C52,43 71,36 82,24 Z" fill="url(#b-${id})"/>` +
    `<g clip-path="url(#c-${id})">${spots}</g>` +
    `<path d="M76,24 C66,16 52,12 40,15" fill="none" stroke="#fff" stroke-width="1.4" opacity=".18"/>` +
    `<path d="M40,20 C44,17 50,17 54,19 M40,28 C44,31 50,31 54,29" fill="none" stroke="${dk(c.base, 0.5)}" stroke-width=".9" opacity=".55"/>` +
    `<ellipse cx="72" cy="17" rx="3.4" ry="3.2" fill="#fbf7ea" ${ink(1)}/><ellipse cx="72.6" cy="17" rx="2" ry="2.2" fill="#1c140e"/><circle cx="71.8" cy="16" r=".7" fill="#fff"/>` +
    `<ellipse cx="72" cy="31" rx="3.4" ry="3.2" fill="#fbf7ea" ${ink(1)}/><ellipse cx="72.6" cy="31" rx="2" ry="2.2" fill="#1c140e"/><circle cx="71.8" cy="30" r=".7" fill="#fff"/>` +
    `<path d="M60,20 q2,1.8 0.4,3.6 M60,28 q2,-1.8 0.4,-3.6" fill="none" stroke="${INK}" stroke-width="1" stroke-linecap="round"/>`);
}

function manta(id: string, c: { base: string; light: string }): string {
  const defs = vgrad(`b-${id}`, [[0, lt(c.base, 0.1)], [1, dk(c.base, 0.25)]], 1, 0) +
    `<clipPath id="c-${id}"><path d="M82,24 C74,14 62,8 46,2 C38,0 30,2 24,4 C34,12 40,18 44,24 C40,30 34,36 24,44 C30,46 38,48 46,46 C62,40 74,34 82,24 Z"/></clipPath>`;
  return svg(defs,
    `<path d="M46,23 C36,24 20,25 3,26.4 C20,27.6 36,26.4 46,25.4 Z" fill="${dk(c.base, 0.2)}" ${ink(1)}/>` +
    `<path d="M81,20.4 C85,19.4 89,17 90,12.6 C87,14.4 84,15 80,16.4 Z M81,27.6 C85,28.6 89,31 90,35.4 C87,33.6 84,33 80,31.6 Z" fill="${dk(c.base, 0.1)}" ${ink(0.9)}/>` +
    `<path d="M82,24 C74,14 62,8 46,2 C38,0 30,2 24,4 C34,12 40,18 44,24 C40,30 34,36 24,44 C30,46 38,48 46,46 C62,40 74,34 82,24 Z" fill="${lt(c.base, 0.5)}" ${ink(1.5)}/>` +
    `<path d="M80,24 C72,15 61,10 46,4.6 C39,3 33,4 29,5.4 C36,13 41,19 45,24 C41,29 36,35 29,42.6 C33,44 39,45 46,43.4 C61,38 72,33 80,24 Z" fill="url(#b-${id})"/>` +
    `<g clip-path="url(#c-${id})"><path d="M66,17 C60,12 54,10 50,12 C56,15 60,19 62,23 Z" fill="${c.light}" opacity=".85"/><path d="M66,31 C60,36 54,38 50,36 C56,33 60,29 62,25 Z" fill="${c.light}" opacity=".85"/>` +
    `<path d="M44,24 L60,24" stroke="${lt(c.base, 0.3)}" stroke-width="1" opacity=".4"/>${Array.from({ length: 8 }, (_, i) => `<circle cx="${34 + i * 3.2}" cy="${20 + (i % 2) * 8}" r="1" fill="${c.light}" opacity=".5"/>`).join('')}</g>` +
    `<path d="M86,22 q4,2 0,4" fill="none" stroke="${INK}" stroke-width="1.4"/>` +
    `<ellipse cx="74" cy="16.5" rx="2.8" ry="2.6" fill="#fbf7ea" ${ink(1)}/><circle cx="74.6" cy="16.5" r="1.6" fill="#1c140e"/><ellipse cx="74" cy="31.5" rx="2.8" ry="2.6" fill="#fbf7ea" ${ink(1)}/><circle cx="74.6" cy="31.5" r="1.6" fill="#1c140e"/>`);
}

// ================================================================== oddities
function jelly(id: string, c: { base: string; ring: string }): string {
  const defs = vgrad(`b-${id}`, [[0, lt(c.base, 0.55)], [0.7, c.base], [1, mix(c.base, '#9fd0ff', 0.4)]]) + `<clipPath id="c-${id}"><path d="M14,26 C14,6 32,2 48,2 C64,2 82,6 82,26 Z"/></clipPath>`;
  let tent = '';
  for (let i = 0; i < 12; i++) {
    const x = 18 + i * 5.4;
    tent += `<path d="M${x},27 q${i % 2 ? 3 : -3},6 0,11 t0,10" fill="none" stroke="${c.ring}" stroke-width=".9" stroke-linecap="round" opacity=".75"/>`;
  }
  let arms = '';
  for (let i = 0; i < 4; i++) {
    const x = 34 + i * 9.4;
    arms += `<path d="M${x},27 q-3.4,4 0,8 t0.4,8 t-1,4" fill="none" stroke="${INK}" stroke-width="4.4" stroke-linecap="round" opacity=".85"/><path d="M${x},27 q-3.4,4 0,8 t0.4,8 t-1,4" fill="none" stroke="${lt(c.ring, 0.45)}" stroke-width="3" stroke-linecap="round"/>`;
  }
  let frill = '';
  for (let i = 0; i < 13; i++) frill += `<ellipse cx="${16 + i * 5.3}" cy="26.6" rx="3" ry="2" fill="${lt(c.base, 0.35)}" ${ink(0.8)}/>`;
  return svg(defs,
    tent + arms +
    `<path d="M14,26 C14,6 32,2 48,2 C64,2 82,6 82,26 Z" fill="url(#b-${id})" fill-opacity=".92" ${ink(1.5)}/>` +
    `<g clip-path="url(#c-${id})">${Array.from({ length: 9 }, (_, i) => `<path d="M48,26 Q${20 + i * 7},12 ${18 + i * 7.5},2" fill="none" stroke="${c.ring}" stroke-width=".6" opacity=".35"/>`).join('')}` +
    // four horseshoe gonads: the moon jelly's calling card
    [[36, 15], [60, 15], [42, 21], [54, 21]].map(([x, y]) => `<path d="M${x - 4.4},${y + 3} a4.6,4.6 0 1 1 8.8,0" fill="none" stroke="${c.ring}" stroke-width="2.2" stroke-linecap="round" opacity=".85"/>`).join('') +
    `<ellipse cx="34" cy="9" rx="12" ry="3" fill="#fff" opacity=".4" transform="rotate(-18 34 9)"/></g>` + frill);
}

function puffer(id: string, c: { base: string; belly: string; spot: string }): string {
  const rng = mulberry32(hashString(id));
  const defs = vgrad(`b-${id}`, [[0, dk(c.base, 0.25)], [0.5, c.base], [0.7, c.belly], [1, lt(c.belly, 0.4)]]) + `<clipPath id="c-${id}"><circle cx="50" cy="25" r="18.5"/></clipPath>`;
  let spikes = '';
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2, x = 50 + Math.cos(a) * 18.5, y = 25 + Math.sin(a) * 18.5;
    spikes += `<path d="M${r1(x - Math.sin(a) * 1.3)},${r1(y + Math.cos(a) * 1.3)} L${r1(x + Math.cos(a) * 4)},${r1(y + Math.sin(a) * 4)} L${r1(x + Math.sin(a) * 1.3)},${r1(y - Math.cos(a) * 1.3)} Z" fill="${lt(c.belly, 0.2)}" ${ink(0.7)}/>`;
  }
  let spots = '';
  for (let i = 0; i < 20; i++) spots += `<circle cx="${r1(34 + rng() * 34)}" cy="${r1(9 + rng() * 17)}" r="${r1(0.9 + rng() * 1.9)}" fill="${c.spot}" opacity=".55"/>`;
  return svg(defs,
    `<path d="M32,25 L19,15 Q14,25 19,35 Z" fill="${c.base}" ${ink(1.2)}/><path d="M28,25 L21,20 M28,25 L21,25 M28,25 L21,30" stroke="${dk(c.base, 0.5)}" stroke-width=".6" opacity=".6"/>` +
    spikes +
    `<circle cx="50" cy="25" r="18.5" fill="url(#b-${id})" ${ink(1.5)}/>` +
    `<g clip-path="url(#c-${id})">${spots}<path d="M32,33 Q50,42 68,33" fill="none" stroke="${lt(c.belly, 0.5)}" stroke-width="3" opacity=".5"/></g>` +
    `<path d="M46,10 Q54,7 62,10" fill="none" stroke="#fff" stroke-width="1.8" opacity=".3" stroke-linecap="round"/>` +
    `<path d="M50,37 q6,3.6 10,-0.6 q-2,4.4 -6,5 q-2.6,0 -4,-4.4 Z" fill="${c.belly}" ${ink(1)}/>` +
    `<path d="M46,26 Q40,31 46,33 Q49,29 46,26 Z" fill="${lt(c.base, 0.1)}" ${ink(1)}/><path d="M45,28 l3,0.4 M45,30 l3,-0.2" stroke="${INK}" stroke-width=".5" opacity=".6"/>` +
    `<path d="M66,28 q5,-0.6 7.6,2.6 q-4.4,3.4 -8,0.2 Z" fill="${c.base}" ${ink(1)}/>` +
    `<path d="M74,22 q5,3 1.4,7.6 q-3.2,-1.4 -2,-4.4 q-2.8,-0.6 0.6,-3.2 Z" fill="${lt(c.belly, 0.2)}" ${ink(1)}/><path d="M73.4,26.4 h2.6" stroke="${INK}" stroke-width=".8"/><rect x="74.2" y="26.6" width="1.4" height="1.8" fill="#fbf7ea" ${ink(0.5)}/>` +
    eye(64, 22, 4.3, '#3a6f8f'));
}

function lionfish(id: string, c: { base: string; stripe: string; fan: string }): string {
  const defs = vgrad(`b-${id}`, [[0, c.base], [1, lt(c.base, 0.4)]]) + `<clipPath id="c-${id}"><ellipse cx="54" cy="27" rx="22" ry="11.5"/></clipPath>`;
  // dorsal venom spines fanned over the back, pectoral fan trailing like a veil
  let spines = '', veil = '';
  for (let i = 0; i < 13; i++) {
    const a = -2.6 + i * 0.22, x0 = 40 + i * 2.5, y0 = 16.4 + Math.abs(i - 6) * 0.35;
    spines += `<path d="M${x0},${y0} L${r1(x0 + Math.cos(a) * 20)},${r1(y0 + Math.sin(a) * 20)}" stroke="${i % 2 ? c.stripe : c.base}" stroke-width="1.5" stroke-linecap="round"/>`;
  }
  spines = `<path d="M40,17 L16,3 L64,16 L84,10 Z" fill="${c.fan}" fill-opacity=".35"/>` + spines;
  for (let i = 0; i < 12; i++) {
    const y1 = 22 + i * 1.6, x2 = 30 - i * 0.6, y2 = 32 + i * 1.4;
    veil += `<path d="M68,${y1} Q50,${y1 + 8} ${x2},${y2}" stroke="${i % 2 ? c.stripe : c.base}" stroke-width="1.3" fill="none" stroke-linecap="round" opacity=".9"/>`;
  }
  veil = `<path d="M68,22 Q52,30 26,32 L30,46 Q52,44 70,38 Z" fill="${c.fan}" fill-opacity=".4"/>` + veil;
  let bars = '';
  for (let i = 0; i < 8; i++) bars += `<path d="M${36 + i * 4.2},14 q1.4,13 -0.6,26" stroke="${i % 2 ? '#fff4e0' : c.stripe}" stroke-width="2.3" fill="none" opacity="${i % 2 ? 0.7 : 0.85}"/>`;
  return svg(defs, `<g transform="translate(5,5) scale(0.9)">` +
    `<path d="M33,27 L16,18 Q12,26 16,36 Z" fill="${c.fan}" fill-opacity=".85" ${ink(1)}/><path d="M32,27 L18,21 M32,27 L17,27 M32,27 L18,33" stroke="${c.stripe}" stroke-width=".7" opacity=".7"/>` +
    spines + veil +
    `<ellipse cx="54" cy="27" rx="22" ry="11.5" fill="url(#b-${id})" ${ink(1.5)}/><g clip-path="url(#c-${id})">${bars}</g>` +
    `<path d="M74,24 q8,-1 11,3 q-3,6 -11,4 Z" fill="${c.base}" ${ink(1.3)}/><path d="M85,27 q-4,2.4 -9,1.6" fill="none" ${ink(0.9)}/>` +
    `<path d="M73,19 l-2.6,-6 l4.4,4 M78,20.6 l-1,-6.4 l3.4,5.4" fill="none" stroke="${c.stripe}" stroke-width="1.2" stroke-linecap="round"/>` +
    eye(74, 24, 3.2, '#f2c14e') + `<ellipse cx="50" cy="19" rx="10" ry="1.6" fill="#fff" opacity=".22"/></g>`);
}

function angler(id: string, c: { base: string; light: string }): string {
  const defs = vgrad(`b-${id}`, [[0, dk(c.base, 0.25)], [1, lt(c.base, 0.15)]]) + rgrad(`l-${id}`, '#e8ffff', '#5ff0e0', 0) + `<clipPath id="c-${id}"><path d="M20,26 C20,8 44,4 60,10 C76,14 84,22 82,30 C80,40 60,46 42,44 C28,42 20,36 20,26 Z"/></clipPath>`;
  const rng = mulberry32(hashString(id));
  let warts = '';
  for (let i = 0; i < 26; i++) warts += `<circle cx="${r1(24 + rng() * 52)}" cy="${r1(10 + rng() * 32)}" r="${r1(0.5 + rng() * 1.2)}" fill="${rng() < 0.5 ? c.light : '#1c1428'}" opacity=".5"/>`;
  let teeth = '';
  for (let i = 0; i < 11; i++) teeth += `<path d="M${84 - i * 3.3},${r1(26 + Math.sin(i) * 0.4 + i * 0.05)} l0.9,${r1(5.4 - Math.abs(i - 5) * 0.28)} l0.9,-5.4 Z" fill="#f4efe0" ${ink(0.5)}/><path d="M${83 - i * 3.3},${r1(37 - i * 0.3)} l0.9,-5.6 l0.9,5.4 Z" fill="#f4efe0" ${ink(0.5)}/>`;
  return svg(defs,
    `<path d="M22,26 L8,16 Q12,26 8,36 Z" fill="${c.base}" ${ink(1.2)}/>` +
    `<path d="M64,10 C66,2 74,-2 80,4 C84,8 86,14 84,18" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/><path d="M64,10 C66,2 74,-2 80,4 C84,8 86,14 84,18" fill="none" stroke="${c.light}" stroke-width="1.2" stroke-linecap="round"/>` +
    `<circle cx="84" cy="20" r="9" fill="url(#l-${id})"/><circle cx="84" cy="20" r="3.2" fill="#eaffff" ${ink(0.8)}/><circle cx="83" cy="19" r="1" fill="#fff"/>` +
    `<path d="M20,26 C20,8 44,4 60,10 C76,14 84,22 82,30 C80,40 60,46 42,44 C28,42 20,36 20,26 Z" fill="url(#b-${id})" ${ink(1.5)}/>` +
    `<g clip-path="url(#c-${id})">${warts}</g>` +
    `<path d="M84,27 C70,32 60,31 50,29 C58,38 76,38 84,30 Z" fill="#3a0f24" ${ink(1.2)}/>` + teeth +
    `<path d="M52,20 C58,22 62,22 66,20" fill="none" stroke="${c.light}" stroke-width="1" opacity=".5"/>` +
    `<path d="M48,32 q-8,4 -10,10 q8,-1 14,-6 Z" fill="${c.base}" ${ink(1)}/>` +
    eye(62, 21, 3.6, '#5ff0e0') + `<ellipse cx="46" cy="14" rx="12" ry="2" fill="#fff" opacity=".12"/>`);
}

function sunfish(id: string, c: { base: string; light: string }): string {
  const rng = mulberry32(hashString(id));
  const defs = vgrad(`b-${id}`, [[0, dk(c.base, 0.1)], [0.6, c.base], [1, lt(c.base, 0.35)]]) + `<clipPath id="c-${id}"><ellipse cx="46" cy="25" rx="24" ry="19"/></clipPath>`;
  let wrinkle = '';
  for (let i = 0; i < 34; i++) wrinkle += `<circle cx="${r1(24 + rng() * 44)}" cy="${r1(8 + rng() * 34)}" r="${r1(0.4 + rng() * 0.8)}" fill="${rng() < 0.5 ? c.light : dk(c.base, 0.4)}" opacity=".45"/>`;
  return svg(defs, `<g transform="translate(6,3.6) scale(0.88)">` +
    `<path d="M40,10 C44,3 52,-2 58,-3 L62,1 C64,10 60,16 54,18 Z" fill="${dk(c.base, 0.08)}" ${ink(1.3)}/><path d="M56,4 L50,14 M59,4 L56,15" stroke="${dk(c.base, 0.5)}" stroke-width=".6" opacity=".5"/>` +
    `<path d="M40,40 C44,47 52,51 58,52 L62,48 C64,39 60,33 54,31 Z" fill="${dk(c.base, 0.08)}" ${ink(1.3)}/><path d="M56,44 L50,34 M59,44 L56,33" stroke="${dk(c.base, 0.5)}" stroke-width=".6" opacity=".5"/>` +
    `<path d="M26,12 C18,16 14,22 14,25 C14,28 18,34 26,38 C22,30 22,20 26,12 Z" fill="${dk(c.base, 0.05)}" ${ink(1.3)}/>` +
    `<path d="M14,25 q-3,-3 -1,-7 q3,4 3,7 q0,3 -3,7 q-2,-4 1,-7 Z" fill="${c.base}" ${ink(0.8)}/>` +
    `<ellipse cx="46" cy="25" rx="24" ry="19" fill="url(#b-${id})" ${ink(1.5)}/><g clip-path="url(#c-${id})">${wrinkle}<path d="M28,16 Q46,8 64,16" fill="none" stroke="#fff" stroke-width="2" opacity=".2"/></g>` +
    `<path d="M66,22 q6,-1 9,1.6 q1,3 -1,5 q-5,1.2 -8,-1 Z" fill="${c.base}" ${ink(1.3)}/><path d="M75,25.4 q-2,1.6 -5,1.2" fill="none" ${ink(0.9)}/>` +
    `<path d="M60,30 C68,34 72,40 66,44 C62,40 60,35 58,31 Z" fill="${dk(c.base, 0.05)}" ${ink(1)}/>` +
    eye(64, 18, 3.8, '#3a3024') + `</g>`);
}

function oarfish(id: string, c: { base: string; crest: string }): string {
  const path = 'M2,30 C10,44 20,44 30,34 S48,22 58,28 S74,32 80,22';
  const defs = vgrad(`b-${id}`, [[0, c.base], [1, lt(c.base, 0.35)]]);
  let crest = '';
  for (let i = 0; i < 9; i++) crest += `<path d="M${72 + i * 1.2},${18} C${70 + i * 2},${9 - i * 0.4} ${68 + i * 3},${4 + i} ${64 + i * 4.2},${2 + i * 1.6}" stroke="${c.crest}" stroke-width="1.7" fill="none" stroke-linecap="round"/><circle cx="${64 + i * 4.2}" cy="${2 + i * 1.6}" r="1.3" fill="${c.crest}" ${ink(0.5)}/>`;
  return svg(defs, `<g transform="translate(3,3.4) scale(0.92)">` +
    crest +
    `<path d="${path}" fill="none" stroke="${c.crest}" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="0.1 2.4" transform="translate(0,-5.2)"/>` +
    `<path d="${path}" fill="none" stroke="${INK}" stroke-width="9.2" stroke-linecap="round"/><path d="${path}" fill="none" stroke="url(#b-${id})" stroke-width="7.2" stroke-linecap="round"/>` +
    `<path d="${path}" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".35" transform="translate(0,-2)"/>` +
    `<path d="${path}" fill="none" stroke="#3a4656" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="0.1 6.4" opacity=".65" transform="translate(0,0.6)"/>` +
    `<path d="M76,24 C84,18 90,20 92,25 C90,30 84,31 78,29 Z" fill="${lt(c.base, 0.15)}" ${ink(1.3)}/><path d="M92,25 q-3,2.4 -7,1.6" fill="none" ${ink(1)}/>` +
    `<path d="M20,38 L16,46 M26,36 L24,45" stroke="${c.crest}" stroke-width="1.4" stroke-linecap="round"/>` +
    eye(83, 23, 3, '#e8d848') + `</g>`);
}

// ================================================================== ocean legends
function whale(id: string, c: { base: string; belly: string; tusk?: boolean; scars?: boolean; spots?: boolean; spout?: boolean; stars?: string }): string {
  const rng = mulberry32(hashString(id));
  const body = 'M84,24 C86,14 76,9 60,10 C44,11 32,16 20,22 C16,24 13,25 11,25 L11,28 C16,29 22,30 30,32 C44,37 62,38 74,36 C82,34 84,30 84,24 Z';
  const defs = vgrad(`b-${id}`, [[0, dk(c.base, 0.15)], [0.55, c.base], [0.64, c.belly], [1, lt(c.belly, 0.2)]]) + `<clipPath id="c-${id}"><path d="${body}"/></clipPath>`;
  let marks = '';
  if (c.scars) for (let i = 0; i < 9; i++) marks += `<path d="M${r1(30 + rng() * 46)},${r1(14 + rng() * 14)} l${r1(2 + rng() * 6)},${r1(-1 + rng() * 2.4)}" stroke="${dk(c.base, 0.25)}" stroke-width=".9" opacity=".55" stroke-linecap="round"/>`;
  if (c.spots) for (let i = 0; i < 30; i++) marks += `<ellipse cx="${r1(20 + rng() * 60)}" cy="${r1(11 + rng() * 15)}" rx="${r1(0.8 + rng() * 1.6)}" ry="${r1(0.6 + rng() * 1)}" fill="${dk(c.base, 0.45)}" opacity=".55"/>`;
  // a whale full of stars: glints and little four-point sparkles in its own light
  if (c.stars) for (let i = 0; i < 26; i++) {
    const x = r1(20 + rng() * 62), y = r1(11 + rng() * 22), r = r1(0.4 + rng() * 0.8);
    marks += i % 5 ? `<circle cx="${x}" cy="${y}" r="${r}" fill="${c.stars}" opacity=".9"/>` : `<path d="M${x},${r1(y - 2.6)} L${r1(x + 0.6)},${r1(y - 0.6)} L${r1(x + 2.6)},${y} L${r1(x + 0.6)},${r1(y + 0.6)} L${x},${r1(y + 2.6)} L${r1(x - 0.6)},${r1(y + 0.6)} L${r1(x - 2.6)},${y} L${r1(x - 0.6)},${r1(y - 0.6)} Z" fill="#fff"/>`;
  }
  const tusk = c.tusk
    ? `<path d="M82,21 L106,7" stroke="${INK}" stroke-width="3.4" stroke-linecap="round"/><path d="M82,21 L106,7" stroke="#f4efe0" stroke-width="2" stroke-linecap="round"/><path d="M82,21 L106,7" stroke="#b8ac88" stroke-width="2" stroke-dasharray="0.8 1.6"/>`
    : '';
  const spout = c.spout ? `<path d="M62,9 q-3,-4 -8,-6 M62,9 q0,-5 1,-8 M62,9 q3,-4 8,-5" fill="none" stroke="#7fc8ef" stroke-width="1.4" stroke-linecap="round"/>` : '';
  return svg(defs, `<g transform="${c.tusk ? 'translate(2,6) scale(0.86)' : 'translate(0,2)'}">` + spout + tusk +
    `<path d="M13,26 C9,22 6,15 1,12 C3,19 5,23 7,26 C5,29 3,34 1,40 C6,37 9,31 13,27 Z" fill="${dk(c.base, 0.1)}" ${ink(1.2)}/>` +
    `<path d="${body}" fill="url(#b-${id})" ${ink(1.5)}/><g clip-path="url(#c-${id})">${marks}<path d="M24,22 Q50,12 78,16" fill="none" stroke="#fff" stroke-width="1.8" opacity=".2"/></g>` +
    (c.tusk ? '' : `<path d="M36,17.6 q4,-4.4 9,-3.6 q-2.4,1.8 -2,3.8 Z" fill="${dk(c.base, 0.08)}" ${ink(1)}/>`) +
    `<path d="M54,33 C52,39 46,44 40,45 C43,40 47,36 50,32 Z" fill="${dk(c.base, 0.08)}" ${ink(1.1)}/>` +
    `<path d="M83,29 C77,31 69,31 62,30" fill="none" ${ink(1.1)}/>` +
    eye(70, 26, 2, '#3a3024') + `</g>`);
}

function turtle(id: string, c: { shell: string; skin: string }): string {
  const defs = vgrad(`b-${id}`, [[0, lt(c.shell, 0.15)], [1, dk(c.shell, 0.25)]]) + `<clipPath id="c-${id}"><path d="M20,30 C20,15 34,8 48,8 C62,8 76,15 76,30 Z"/></clipPath>`;
  const leaf = (d: string) => `<path d="${d}" fill="#5e9f4c" ${ink(0.8)}/>`;
  return svg(defs, `<g transform="translate(2,9) scale(0.85)">` +
    `<path d="M30,31 C25,37 18,41 12,41 C17,37 22,34 26,30 Z" fill="${c.skin}" ${ink(1.1)}/>` +
    `<path d="M70,27 C76,25 80,24 84,25 L84,29 C80,29 76,30 70,31 Z" fill="${c.skin}" ${ink(1.1)}/>` +
    `<ellipse cx="88" cy="26" rx="7" ry="5" fill="${c.skin}" ${ink(1.3)}/><path d="M95,27.6 q-3,1.6 -6,0.8" fill="none" ${ink(0.9)}/>` +
    `<path d="M20,30 C30,35 64,35 76,30 C68,37 30,37 20,30 Z" fill="${lt(c.skin, 0.4)}" ${ink(1.1)}/>` +
    `<path d="M20,30 C20,15 34,8 48,8 C62,8 76,15 76,30 Z" fill="url(#b-${id})" ${ink(1.5)}/>` +
    `<g clip-path="url(#c-${id})"><path d="M34,30 C33,22 36,14 42,10 M62,30 C63,22 60,14 54,10 M26,22 C40,19 56,19 70,22 M48,20 L48,30" fill="none" stroke="${dk(c.shell, 0.4)}" stroke-width="1.1" opacity=".75"/></g>` +
    `<path d="M62,31 C68,38 76,44 84,44 C78,39 72,35 66,30 Z" fill="${c.skin}" ${ink(1.1)}/>` +
    `<path d="M34,11 C38,3 58,2 64,10 Z" fill="#ecd9a5" ${ink(1.1)}/>` +
    `<path d="M50,6 C51,0 53,-4 56,-8" fill="none" stroke="${INK}" stroke-width="3"/><path d="M50,6 C51,0 53,-4 56,-8" fill="none" stroke="#9c7a55" stroke-width="1.8"/>` +
    leaf('M56,-8 C50,-12 44,-10 42,-6 C47,-8 52,-8 56,-8 Z') + leaf('M56,-8 C62,-12 68,-9 70,-4 C65,-7 60,-8 56,-8 Z') + leaf('M56,-8 C54,-4 52,0 48,1 C51,-3 53,-6 56,-8 Z') + leaf('M56,-8 C60,-5 63,-1 63,3 C60,-1 58,-5 56,-8 Z') +
    `<circle cx="90" cy="24.4" r="1.4" fill="${INK}"/><circle cx="89.6" cy="24" r=".4" fill="#fff"/>` + `</g>`);
}

// ================================================================== dragons
function dragon(id: string, L: DragonLook): string {
  const pts: Pt[] = [[2, 42], [10, 38], [17, 26], [23, 12], [32, 6], [40, 13], [44, 26], [50, 38], [59, 42], [67, 38], [72, 30], [78, 26]];
  const sp = spline(pts, 12);
  const n = sp.length;
  const defs =
    rgrad(`gl-${id}`, L.glow ?? L.eye, L.glow ?? L.eye, 0) +
    vgrad(`m-${id}`, [[0, L.mane[0]], [1, L.mane[1]]]);
  const R = (i: number) => {
    const u = i / (n - 1);
    return 0.7 + 3.9 * Math.min(1, u / 0.5) * (1 - 0.2 * Math.max(0, (u - 0.85) / 0.15));
  };
  const nb = (q: (typeof sp)[number]) => ({ x: q.ty, y: -q.tx }); // the "up" side of the body, turning with it
  let mane = '', ring = '', fill = '', light = '', belly = '', marks = '', legs = '';
  for (let i = 0; i < n; i += 2) {
    const q = sp[i], r = R(i), b = nb(q), u = i / (n - 1);
    const h = (i % 4 === 0 ? 6.2 : 3.6) * (0.35 + 0.65 * Math.min(1, u * 1.6)) * (u > 0.9 ? 1.25 : 1);
    const bx = q.x + b.x * r * 0.8, by = q.y + b.y * r * 0.8;
    const c = i % 4 === 0 ? L.mane[1] : L.mane[0];
    mane += `<path d="M${r1(bx - q.tx * 1.7)},${r1(by - q.ty * 1.7)} Q${r1(bx + b.x * h * 0.9)},${r1(by + b.y * h * 0.9)} ${r1(bx + b.x * h * 0.4 - q.tx * h * 1.1)},${r1(by + b.y * h * 0.4 - q.ty * h * 1.1)} Q${r1(bx + b.x * h * 0.1)},${r1(by + b.y * h * 0.1)} ${r1(bx + q.tx * 1.7)},${r1(by + q.ty * 1.7)} Z" fill="${c}" ${ink(0.6)}/>`;
  }
  for (let i = 0; i < n; i++) {
    const q = sp[i], r = R(i), b = nb(q);
    ring += `<circle cx="${r1(q.x)}" cy="${r1(q.y)}" r="${r1(r + 0.9)}" fill="${INK}"/>`;
    fill += `<circle cx="${r1(q.x)}" cy="${r1(q.y)}" r="${r1(r)}" fill="${dk(L.body, 0.06)}"/>`;
    light += `<circle cx="${r1(q.x + b.x * r * 0.3)}" cy="${r1(q.y + b.y * r * 0.3)}" r="${r1(r * 0.62)}" fill="${lt(L.body, 0.3)}" opacity=".65"/>`;
    belly += `<circle cx="${r1(q.x - b.x * r * 0.52)}" cy="${r1(q.y - b.y * r * 0.52)}" r="${r1(r * 0.48)}" fill="${L.belly}"/>`;
    if (i % 3 === 1 && i > 6 && i < n - 10) marks += `<path d="M${r1(q.x + b.x * r * 0.85)},${r1(q.y + b.y * r * 0.85)} q${r1(-q.tx * 1.4 - b.x * r * 0.85)},${r1(-q.ty * 1.4 - b.y * r * 0.85)} ${r1(-b.x * r * 1.7)},${r1(-b.y * r * 1.7)}" fill="none" stroke="${L.scale}" stroke-width=".8" opacity=".6"/>`;
    if (L.glow && i % 8 === 3 && i > 8 && i < n - 12) marks += `<circle cx="${r1(q.x + b.x * r * 0.1)}" cy="${r1(q.y + b.y * r * 0.1)}" r="3.4" fill="url(#gl-${id})" opacity=".85"/><circle cx="${r1(q.x + b.x * r * 0.1)}" cy="${r1(q.y + b.y * r * 0.1)}" r="1.1" fill="${L.glow}"/>`;
    if (id === 'stormdragon' && i % 13 === 5 && i > 8 && i < n - 10) marks += `<path d="M${r1(q.x + b.x * r * 0.7)},${r1(q.y + b.y * r * 0.7)} l${r1(-b.x * 2 + q.tx * 1.4)},${r1(-b.y * 2 + q.ty * 1.4)} l${r1(b.x * 1.5 + q.tx * 1.2)},${r1(b.y * 1.5 + q.ty * 1.2)} l${r1(-b.x * 2.2 + q.tx)},${r1(-b.y * 2.2 + q.ty)}" fill="none" stroke="#fff6a8" stroke-width="1.1" stroke-linejoin="round" opacity=".95"/>`;
    if (id === 'tidedragon' && i % 9 === 3 && i > 8 && i < n - 8) marks += `<path d="M${r1(q.x + b.x * r)},${r1(q.y + b.y * r)} L${r1(q.x - b.x * r)},${r1(q.y - b.y * r)}" stroke="#e8b84a" stroke-width="1.6" opacity=".85"/>`;
    if (id === 'reefdragon' && i % 6 === 2 && i > 8) marks += `<circle cx="${r1(q.x + b.x * r * 0.35)}" cy="${r1(q.y + b.y * r * 0.35)}" r="${r1(r * 0.26)}" fill="${L.mane[1]}" opacity=".85"/>`;
  }
  // two pairs of small clawed legs on the belly side, like Haku's
  for (const frac of [0.83, 0.52]) {
    const i = Math.round((n - 1) * frac), q = sp[i], r = R(i), b = nb(q);
    const bx = q.x - b.x * r * 0.7, by = q.y - b.y * r * 0.7;
    const kx = bx - b.x * 4.6 - q.tx * 1.4, ky = by - b.y * 4.6 - q.ty * 1.4;
    const fx = kx - b.x * 2.2 - q.tx * 3.6, fy = ky - b.y * 2.2 - q.ty * 3.6;
    const d = `M${r1(bx)},${r1(by)} L${r1(kx)},${r1(ky)} L${r1(fx)},${r1(fy)}`;
    legs += `<path d="${d}" fill="none" stroke="${INK}" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="${L.body}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>` +
      [-1, 0, 1].map((k) => `<path d="M${r1(fx)},${r1(fy)} l${r1(-b.x * 1.8 - q.tx * (1.6 + k * 0.4) + q.ty * k * 1.3)},${r1(-b.y * 1.8 - q.ty * (1.6 + k * 0.4) - q.tx * k * 1.3)}" stroke="${INK}" stroke-width="1.5" stroke-linecap="round"/><path d="M${r1(fx)},${r1(fy)} l${r1(-b.x * 1.8 - q.tx * (1.6 + k * 0.4) + q.ty * k * 1.3)},${r1(-b.y * 1.8 - q.ty * (1.6 + k * 0.4) - q.tx * k * 1.3)}" stroke="${L.horn}" stroke-width=".7" stroke-linecap="round"/>`).join('');
  }
  // head: drawn in its own frame, +x is forward, then scaled up so it dominates like a real dragon's
  const h = sp[n - 1], ang = (Math.atan2(h.ty, h.tx) * 180) / Math.PI;
  const antler = (sgn: number) =>
    `<path d="M-1,${sgn * 3.6} C-4,${sgn * 8.4} -9,${sgn * 11} -15,${sgn * 9.4}" fill="none" stroke="${INK}" stroke-width="4.6" stroke-linecap="round"/><path d="M-1,${sgn * 3.6} C-4,${sgn * 8.4} -9,${sgn * 11} -15,${sgn * 9.4}" fill="none" stroke="${L.horn}" stroke-width="2.8" stroke-linecap="round"/>` +
    [[-5, 8.2, -1.6, 5.4], [-9.4, 10.2, -2.2, 4.6], [-13, 9.6, -3, 3.8]].map(([x, y, dx, dy]) => `<path d="M${x},${sgn * y} l${dx},${sgn * dy}" stroke="${INK}" stroke-width="3.6" stroke-linecap="round"/><path d="M${x},${sgn * y} l${dx},${sgn * dy}" stroke="${L.horn}" stroke-width="2" stroke-linecap="round"/>`).join('');
  const whisk = (d: string) =>
    `<path d="${d}" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${L.whisker}" stroke-width=".95" stroke-linecap="round"/>`;
  const head = `<g transform="translate(${r1(h.x)},${r1(h.y)}) rotate(${r1(ang)}) scale(1.12)">` +
    antler(-1) + whisk('M11,-2 C8,-10 -1,-14 -13,-12.6') + whisk('M11,-1 C9,-7 3,-11 -6,-11.6') + whisk('M10,3.4 C9,10 5,14 -2,15.6') +
    Array.from({ length: 4 }, (_, i) => `<path d="M${-1 - i * 2.4},-4.6 Q${-3 - i * 2.4},${-9 - (i % 2) * 1.6} ${-7 - i * 2.4},${-7 - (i % 2) * 1.4} Q${-4 - i * 2.4},-6 ${-4 - i * 2.4},-3.6 Z" fill="${i % 2 ? L.mane[1] : L.mane[0]}" ${ink(0.6)}/>`).join('') +
    `<path d="M-6,0 C-6,-6.4 2,-7.4 7,-5.4 C11,-4.2 15,-2.6 16,0 C15,3.8 9,5.2 4,5.2 C-2,5.2 -6,4.2 -6,0 Z" fill="${L.body}" ${ink(1.4)}/>` +
    `<path d="M-2,-5 C2,-6.8 7,-5.8 12,-3.4" fill="none" stroke="${lt(L.body, 0.55)}" stroke-width="1.6" opacity=".75" stroke-linecap="round"/>` +
    `<path d="M2,1.6 C7,4 12,3.8 16,0.8 C14,5 8,7 3,5.6 Z" fill="${L.belly}" ${ink(0.9)}/>` +
    `<path d="M16,0.4 C12,3 6,3 2,1.2" fill="none" stroke="${INK}" stroke-width="1.1"/>` +
    Array.from({ length: 5 }, (_, i) => `<path d="M${13.4 - i * 2.4},${1.3 + i * 0.1} l0.7,1.9 l0.8,-1.9 Z" fill="#fbf7ea" ${ink(0.4)}/>`).join('') +
    `<circle cx="14.8" cy="-1.4" r=".85" fill="${INK}"/>` +
    `<path d="M0.6,-3.6 C2.6,-5.4 6,-5.4 8.2,-3.8" fill="none" stroke="${dk(L.body, 0.55)}" stroke-width="1.3" stroke-linecap="round"/>` +
    `<circle cx="4.2" cy="-1.6" r="2.7" fill="${L.eye}" ${ink(1)}/><rect x="3.7" y="-3.3" width="1" height="3.4" rx=".4" fill="${INK}"/><circle cx="3.1" cy="-2.6" r=".7" fill="#fff"/>` +
    `</g>`;
  return svg(defs, `<g transform="translate(-1,-3.4) scale(0.98)">` + mane + ring + fill + light + belly + marks + legs + head + `</g>`);
}

// ================================================================== dispatch
const SHELLS = {
  shrimp: () => shrimp('shrimp', { base: '#e29a86', band: '#c9705c' }),
  crab: () => crab('crab', { base: '#cf6a4a', light: '#f0a880' }),
  lobster: () => lobster('lobster', { base: '#c0442f', band: '#f0cfa8' }),
  kingcrab: () => crab('kingcrab', { base: '#a33c2c', light: '#e0a078', king: true }),
};

const CACHE = new Map<string, string>();

/** The night shift glows: a soft halo of its own light behind the drawing. */
function glowing(svgText: string, id: string, color: string) {
  const at = svgText.indexOf('>') + 1;
  return svgText.slice(0, at) + `<defs>${rgrad(`gw-${id}`, color, color, 0)}</defs><ellipse cx="48" cy="25" rx="46" ry="23" fill="url(#gw-${id})" opacity=".55"/>` + svgText.slice(at);
}

/** The journal illustration for a species (cached: the same drawing is reused all over the UI). */
export function speciesArt(s: Species): string {
  const hit = CACHE.get(s.id);
  if (hit) return hit;
  const id = s.id;
  let out: string;
  if (FISH[id]) out = fishSvg(id, FISH[id]);
  else if (DRAGON_LOOKS[id]) out = dragon(id, DRAGON_LOOKS[id]);
  else if (id in SHELLS) out = SHELLS[id as keyof typeof SHELLS]();
  else switch (id) {
    case 'flounder': out = flounder(id, { base: '#8d7f63', belly: '#e8dcc0' }); break;
    case 'moray': out = moray(id, { base: '#6b8a4a', belly: '#c8c07a', spot: '#e6d24a' }); break;
    case 'squid': out = squid(id, { base: '#e6a8b2', back: '#a8607a', dot: '#7a3a52', eye: '#f2c14e' }); break;
    case 'cuttle': out = cuttlefish(id, { base: '#b7a8cf', stripe: '#4f3f78' }); break;
    case 'octopus': out = octopus(id, { base: '#c26b86', back: '#8a3f5e', spot: '#e6a0b6' }); break;
    case 'kraken': out = squid(id, { base: '#8a4c78', back: '#3d1f45', dot: '#f2c8e6', giant: true, eye: '#ffc23a' }); break;
    case 'hammerhead': out = shark(id, { back: '#7d8c93', belly: '#eef1f0', hammer: true }); break;
    case 'whiteshark': out = shark(id, { back: '#8d9aa0', belly: '#fbfbf8', teeth: true, scars: true }); break;
    case 'megalodon': out = shark(id, { back: '#56636a', belly: '#c9cfcb', teeth: true, scars: true, big: true }); break;
    case 'ray': out = stingray(id, { base: '#7a8a8f', spot: '#3f4f55', light: '#c3cfcf' }); break;
    case 'manta': out = manta(id, { base: '#3f4d58', light: '#f2f4ef' }); break;
    case 'jelly': out = jelly(id, { base: '#cdb0e2', ring: '#a85fb8' }); break;
    case 'puffer': out = puffer(id, { base: '#d9c56b', belly: '#f4ecc8', spot: '#7a5a2a' }); break;
    case 'lionfish': out = lionfish(id, { base: '#d9683a', stripe: '#6b2a1c', fan: '#f4c69a' }); break;
    case 'angler': out = angler(id, { base: '#52456b', light: '#a89ac8' }); break;
    case 'sunfish': out = sunfish(id, { base: '#9aa7ad', light: '#dfe6e6' }); break;
    case 'oarfish': out = oarfish(id, { base: '#b8c2cf', crest: '#e04b4b' }); break;
    case 'sirenray': out = manta(id, { base: '#2f6f8f', light: '#9ff5ff' }); break;
    case 'narwhal': out = whale(id, { base: '#8a9aa6', belly: '#e6ecee', tusk: true, spots: true }); break;
    case 'whitewhale': out = whale(id, { base: '#e8ece6', belly: '#fbfbf6', scars: true, spout: true }); break;
    case 'seakraken': out = octopus(id, { base: '#9a2f45', back: '#4a1424', spot: '#ffb0a0' }); break;
    case 'islandturtle': out = turtle(id, { shell: '#5f7a4a', skin: '#8fae6a' }); break;
    case 'combjelly': out = jelly(id, { base: '#bfe9ff', ring: '#5fd8ff' }); break;
    case 'crystaljelly': out = jelly(id, { base: '#c8ffe8', ring: '#3fdf9a' }); break;
    case 'lionsmane': out = jelly(id, { base: '#f0b070', ring: '#c8603a' }); break;
    case 'crownjelly': out = jelly(id, { base: '#c0507a', ring: '#ff4f8a' }); break;
    case 'phantommedusa': out = jelly(id, { base: '#b48ae8', ring: '#e8c0ff' }); break;
    case 'fireflysquid': out = squid(id, { base: '#7a96e0', back: '#3a4f9a', dot: '#3fa8ff', eye: '#bfe6ff' }); break;
    case 'auroraray': out = manta(id, { base: '#2f4f86', light: '#6dffc4' }); break;
    case 'starwhale': out = whale(id, { base: '#1f3a6a', belly: '#6f8fc8', stars: '#9fe8ff', spout: true }); break;
    default: out = fishSvg(id, { base: s.color, belly: lt(s.color, 0.6), hh: 9, hb: 8, pw: 3, tw: 10 });
  }
  if (s.glow) out = glowing(out, id, s.glow);
  CACHE.set(id, out);
  return out;
}
