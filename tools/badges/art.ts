// Badge art for the catch badges (one per species), built from the journal illustrations in
// client/src/ui/fishArt.ts so a badge shows the same animal the player saw on their catch card.
//
// A round medal, the way Tamamo draws badges: a rim in the species' rarity colour, a water face
// (deep blue for the night shift, gold-shot for the dragons and ocean legends), the animal across
// the middle, and a row of pips at the bottom for its rarity (one for common, six for mythic).
// Drawn on a 96x96 canvas; render.mjs rasterises it to a 384x384 PNG, Tamamo's largest badge size.

import { RARITY_COLOR, Rarity, SPECIES, Species } from '../../client/src/data/content';
import { speciesArt } from '../../client/src/ui/fishArt';

const RANK: Record<Rarity, number> = { common: 1, uncommon: 2, rare: 3, epic: 4, legendary: 5, mythic: 6 };

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c: number[]) => '#' + c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
const mix = (a: string, b: string, t: number) => {
  const A = rgb(a), B = rgb(b);
  return hex(A.map((v, i) => v + (B[i] - v) * t));
};

/** The face behind the animal: day water, night water, or the legend's gold-lit deep. */
function face(s: Species) {
  if (s.night) return { top: '#1d3b6b', bottom: '#0b1a33', line: '#3f6aa8' };
  if (s.kind === 'dragon' || s.kind === 'myth') return { top: '#2a5f86', bottom: '#14304d', line: '#f2d27a' };
  if (s.minOff || s.rarity === 'epic' || s.rarity === 'legendary') return { top: '#4aa3c4', bottom: '#1f5f86', line: '#bfe9f2' };
  return { top: '#8fd6d6', bottom: '#3f9fb5', line: '#e6fbf6' };
}

/** A pip: a dot for common to rare, a little star from epic up. */
function pip(x: number, y: number, rank: number, color: string) {
  if (rank < 4) return `<circle cx="${x}" cy="${y}" r="1.7" fill="${color}" stroke="#3a3024" stroke-width=".6"/>`;
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? 1.1 : 2.6;
    pts.push(`${(x + Math.cos(a) * r).toFixed(2)},${(y + Math.sin(a) * r).toFixed(2)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="${color}" stroke="#3a3024" stroke-width=".5" stroke-linejoin="round"/>`;
}

/** The species drawing, with its gradient ids made unique so nothing collides in one document. */
function animal(s: Species) {
  const art = speciesArt(s).replace(/id="([^"]+)"/g, 'id="a-$1"').replace(/url\(#([^)]+)\)/g, 'url(#a-$1)');
  // fishArt draws on 96x48 facing right; give it the face's width at the middle of the medal
  return art.replace('<svg ', '<svg x="7" y="27.5" width="82" height="41" ');
}

export function badgeSvg(s: Species): string {
  const rank = RANK[s.rarity];
  const rim = RARITY_COLOR[s.rarity];
  const f = face(s);
  const glow = s.glow ? `<circle cx="48" cy="48" r="30" fill="url(#glow)"/>` : '';
  const pips = Array.from({ length: rank }, (_, i) => pip(48 + (i - (rank - 1) / 2) * 6.4, 84.5, rank, rank >= 5 ? '#ffe08a' : '#fff6e0')).join('');
  // a few bubbles and two light lines on the water, placed from the id so each badge differs a little
  let seed = [...s.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const bubbles = Array.from({ length: 4 }, () => {
    const x = 22 + rnd() * 52, y = 18 + rnd() * 10, r = 0.9 + rnd() * 1.4;
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="none" stroke="${f.line}" stroke-opacity=".7" stroke-width=".7"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96">
<defs>
  <linearGradient id="face" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${f.top}"/><stop offset="1" stop-color="${f.bottom}"/></linearGradient>
  <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mix(rim, '#ffffff', 0.35)}"/><stop offset="1" stop-color="${mix(rim, '#1c140e', 0.25)}"/></linearGradient>
  ${s.glow ? `<radialGradient id="glow"><stop offset="0" stop-color="${s.glow}" stop-opacity=".55"/><stop offset="1" stop-color="${s.glow}" stop-opacity="0"/></radialGradient>` : ''}
  <clipPath id="inside"><circle cx="48" cy="48" r="37"/></clipPath>
</defs>
<circle cx="48" cy="48" r="46" fill="#3a3024"/>
<circle cx="48" cy="48" r="44.6" fill="url(#rim)"/>
<circle cx="48" cy="48" r="44.6" fill="none" stroke="${mix(rim, '#ffffff', 0.55)}" stroke-width="1" stroke-dasharray="2.2 3.2" opacity=".55"/>
<circle cx="48" cy="48" r="38.4" fill="#3a3024"/>
<g clip-path="url(#inside)">
  <circle cx="48" cy="48" r="37" fill="url(#face)"/>
  <path d="M8 34 Q20 30 32 34 T56 34 T80 34 T104 34" fill="none" stroke="${f.line}" stroke-opacity=".35" stroke-width="1.2"/>
  <path d="M0 74 Q14 70 28 74 T56 74 T84 74 T112 74 L112 100 L0 100 Z" fill="${mix(f.bottom, '#000000', 0.25)}" opacity=".45"/>
  ${bubbles}
  ${glow}
  ${animal(s)}
</g>
${pips}
</svg>`;
}

export const BADGE_SPECIES = SPECIES;
