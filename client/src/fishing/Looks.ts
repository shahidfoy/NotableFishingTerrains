// How each species looks and moves in the water. A species with a Blender model (crabs, squid, rays,
// sharks, the odd fish...) wears it; every other fish gets one of a few outline profiles, so a
// shadow's shape hints at what it is: slim and fork-tailed (mackerel, tuna), deep and round-tailed
// (bream, grouper), a flat oval on the bottom (flounder), a ribbon (moray) or a billfish's spear.
// The gait says where it swims (near the surface, mid-water, deep, or on the seabed), how fast, and
// which body motion it uses (see creatureMotion's styles). Glowing night species wear the shape of
// a kin (a comb jelly the moon jelly's bell, a firefly squid the squid's) lit up in their own colour.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SPECIES_BY_ID, Species } from '../data/content';
import { STYLE, creatureGeometry } from './Creatures';

export type Profile = 'std' | 'slender' | 'deep' | 'flat' | 'eel' | 'bill';

const PROFILE: Record<string, Profile> = {
  anchovy: 'slender', sardine: 'slender', mackerel: 'slender', mullet: 'slender', tuna: 'slender', amberjack: 'slender',
  bream: 'deep', snapper: 'deep', grouper: 'deep', koi: 'deep', parrot: 'deep', sunkoi: 'deep',
  flounder: 'flat', moray: 'eel', swordfish: 'bill', marlin: 'bill', ghostmarlin: 'bill',
  lanternfish: 'slender', viperfish: 'slender', hatchetfish: 'deep', moonkoi: 'deep',
};

/** Species without a model of their own that borrow a kin's (and its way of moving). */
const KIN: Record<string, string> = {
  combjelly: 'jelly', crystaljelly: 'jelly', lionsmane: 'jelly', crownjelly: 'jelly', phantommedusa: 'jelly',
  fireflysquid: 'squid', auroraray: 'sirenray', starwhale: 'whitewhale',
};

/** How big a fish is drawn, shadow and catch alike: true to size, but huge ones top out to fit. */
export const catchScale = (size: number) => THREE.MathUtils.clamp(size / 60, 0.5, 4.2);

/** Little fish that travel in tight shoals. */
export const SHOALING = new Set(['anchovy', 'sardine', 'lanternfish']);

export type Zone = 'shallow' | 'mid' | 'deep' | 'bottom';
export interface Gait {
  zone: Zone;
  /** For bottom dwellers: how far above the seabed it keeps. */
  lift?: number;
  speed: [number, number];
  /** Body-wave beat rate and amplitude (both rise with effort). */
  beat: number;
  amp: number;
  style: number;
  /** Kicks and glides (fish) rather than a steady pace. */
  kicks?: boolean;
  /** Moves in bursts timed to its body motion: a jelly's pulse, a squid's jet. */
  thrust?: 'pulse' | 'jet';
  /** Walks sideways (crabs). */
  sideways?: boolean;
  /** How quickly it can turn, radians per second. */
  turn?: number;
  color?: string;
  opacity?: number;
  /** Lit from within: drawn bright and additive rather than as a dark shadow. */
  glow?: boolean;
}

const FISH_GAIT: Record<Profile, Gait> = {
  std: { zone: 'mid', speed: [0.6, 1.2], beat: 12, amp: 0.1, style: STYLE.swim, kicks: true },
  slender: { zone: 'mid', speed: [0.7, 1.3], beat: 13, amp: 0.09, style: STYLE.swim, kicks: true, turn: 1.8 },
  deep: { zone: 'mid', speed: [0.45, 0.85], beat: 10, amp: 0.09, style: STYLE.swim, kicks: true, turn: 1.6 },
  flat: { zone: 'bottom', lift: 0.08, speed: [0.18, 0.32], beat: 5, amp: 0.09, style: STYLE.undulate, turn: 0.9 },
  eel: { zone: 'bottom', lift: 0.25, speed: [0.3, 0.5], beat: 6, amp: 0.12, style: STYLE.eel, turn: 1.2 },
  bill: { zone: 'deep', speed: [0.8, 1.3], beat: 9, amp: 0.08, style: STYLE.swim, kicks: true, turn: 1.1 },
};

const CREATURE_GAIT: Record<string, Gait> = {
  shrimp: { zone: 'bottom', lift: 0.3, speed: [0.25, 0.4], beat: 6, amp: 0.1, style: STYLE.fluke, kicks: true },
  crab: { zone: 'bottom', lift: 0.05, speed: [0.12, 0.22], beat: 8, amp: 0.12, style: STYLE.scuttle, sideways: true, turn: 1.5 },
  kingcrab: { zone: 'bottom', lift: 0.05, speed: [0.12, 0.2], beat: 7, amp: 0.12, style: STYLE.scuttle, sideways: true, turn: 1.3 },
  lobster: { zone: 'bottom', lift: 0.05, speed: [0.12, 0.25], beat: 7, amp: 0.1, style: STYLE.scuttle, turn: 1.2 },
  jelly: { zone: 'shallow', speed: [0.1, 0.18], beat: 3.5, amp: 0.12, style: STYLE.pulse, thrust: 'pulse', turn: 0.4, color: '#2f6a78', opacity: 0.42 },
  squid: { zone: 'mid', speed: [0.45, 0.85], beat: 5, amp: 0.12, style: STYLE.jet, thrust: 'jet', turn: 1.4 },
  cuttle: { zone: 'mid', speed: [0.3, 0.55], beat: 5, amp: 0.1, style: STYLE.jet, thrust: 'jet', turn: 1.2 },
  octopus: { zone: 'bottom', lift: 0.2, speed: [0.2, 0.35], beat: 4, amp: 0.12, style: STYLE.jet, thrust: 'jet', turn: 1.0 },
  kraken: { zone: 'deep', speed: [0.4, 0.7], beat: 4, amp: 0.12, style: STYLE.jet, thrust: 'jet', turn: 0.8 },
  seakraken: { zone: 'deep', speed: [0.35, 0.6], beat: 3.5, amp: 0.12, style: STYLE.jet, thrust: 'jet', turn: 0.6 },
  ray: { zone: 'bottom', lift: 0.3, speed: [0.25, 0.4], beat: 4, amp: 0.1, style: STYLE.undulate, turn: 0.9 },
  manta: { zone: 'deep', speed: [0.35, 0.5], beat: 1.8, amp: 0.12, style: STYLE.flap, turn: 0.6 },
  sirenray: { zone: 'deep', speed: [0.4, 0.55], beat: 1.8, amp: 0.12, style: STYLE.flap, turn: 0.6 },
  hammerhead: { zone: 'deep', speed: [0.45, 0.65], beat: 4, amp: 0.08, style: STYLE.swim, turn: 0.8 },
  whiteshark: { zone: 'deep', speed: [0.5, 0.7], beat: 3.5, amp: 0.08, style: STYLE.swim, turn: 0.7 },
  megalodon: { zone: 'deep', speed: [0.5, 0.7], beat: 3, amp: 0.08, style: STYLE.swim, turn: 0.5 },
  puffer: { zone: 'mid', speed: [0.18, 0.32], beat: 9, amp: 0.05, style: STYLE.swim, turn: 1.4 },
  lionfish: { zone: 'mid', speed: [0.12, 0.25], beat: 6, amp: 0.05, style: STYLE.swim, turn: 1.2 },
  angler: { zone: 'deep', speed: [0.15, 0.28], beat: 5, amp: 0.06, style: STYLE.swim, turn: 0.9 },
  sunfish: { zone: 'shallow', speed: [0.15, 0.28], beat: 2.5, amp: 0.12, style: STYLE.flap, turn: 0.5 },
  oarfish: { zone: 'deep', speed: [0.25, 0.4], beat: 3.5, amp: 0.12, style: STYLE.eel, turn: 0.6 },
  islandturtle: { zone: 'mid', speed: [0.3, 0.45], beat: 2.5, amp: 0.1, style: STYLE.paddle, turn: 0.6 },
  whitewhale: { zone: 'deep', speed: [0.4, 0.6], beat: 2.2, amp: 0.1, style: STYLE.fluke, turn: 0.4 },
  narwhal: { zone: 'deep', speed: [0.5, 0.7], beat: 2.8, amp: 0.1, style: STYLE.fluke, turn: 0.5 },
};

/** The look key for a species: its creature id (or a kin's) when there is a model, else its fish
 *  profile. A glowing species gets its own key, `glow:<id>:<base look>`, for its own colour. */
export function lookKey(s: Species): string {
  const kin = KIN[s.id];
  const base = CREATURE_GAIT[s.id] && creatureGeometry(s.id) ? s.id : kin && creatureGeometry(kin) ? kin : `fish:${PROFILE[s.id] ?? 'std'}`;
  return s.glow ? `glow:${s.id}:${base}` : base;
}

/** The plain look under a glowing one. */
const baseOf = (key: string) => (key.startsWith('glow:') ? key.slice(key.indexOf(':', 5) + 1) : key);

export const isCreatureLook = (key: string) => !baseOf(key).startsWith('fish:');

export function gaitOf(key: string): Gait {
  const base = baseOf(key);
  const g = isCreatureLook(base) ? CREATURE_GAIT[base] ?? FISH_GAIT.std : FISH_GAIT[base.slice(5) as Profile] ?? FISH_GAIT.std;
  if (base === key) return g;
  const sp = SPECIES_BY_ID[key.slice(5, key.indexOf(':', 5))];
  return { ...g, color: sp?.glow ?? '#7ffcff', opacity: 0.85, glow: true };
}

const profileCache = new Map<Profile, THREE.BufferGeometry>();

/** Geometry for a look (shared: never dispose it), or null if its model hasn't loaded yet. */
export function lookGeometry(key: string): THREE.BufferGeometry | null {
  key = baseOf(key);
  if (isCreatureLook(key)) return creatureGeometry(key);
  const p = key.slice(5) as Profile;
  let g = profileCache.get(p);
  if (!g) profileCache.set(p, (g = fishGeometry(p)));
  return g;
}

interface Shape {
  w: number; h: number; z0: number; z1: number;
  /** Where along the body it is widest (0 nose .. 1 tail) and how slim the tail stalk gets. */
  peak: number; stalk: number;
  tail: 'fork' | 'round' | 'none'; tailSpan: number; tailLen: number;
  pec: number; dorsal: number; bill?: number; fringe?: boolean;
}

const SHAPES: Record<Profile, Shape> = {
  std: { w: 0.12, h: 0.1, z0: 0.5, z1: -0.36, peak: 0.3, stalk: 0.82, tail: 'fork', tailSpan: 0.2, tailLen: 0.24, pec: 1, dorsal: 1 },
  slender: { w: 0.085, h: 0.085, z0: 0.52, z1: -0.38, peak: 0.32, stalk: 0.88, tail: 'fork', tailSpan: 0.19, tailLen: 0.26, pec: 0.8, dorsal: 0.8 },
  deep: { w: 0.15, h: 0.16, z0: 0.46, z1: -0.3, peak: 0.36, stalk: 0.75, tail: 'round', tailSpan: 0.16, tailLen: 0.2, pec: 1.3, dorsal: 1.4 },
  flat: { w: 0.2, h: 0.04, z0: 0.44, z1: -0.3, peak: 0.42, stalk: 0.72, tail: 'round', tailSpan: 0.15, tailLen: 0.2, pec: 0, dorsal: 0, fringe: true },
  eel: { w: 0.045, h: 0.05, z0: 0.5, z1: -0.5, peak: 0.25, stalk: 0.9, tail: 'none', tailSpan: 0, tailLen: 0, pec: 0.4, dorsal: 0 },
  bill: { w: 0.1, h: 0.1, z0: 0.42, z1: -0.4, peak: 0.3, stalk: 0.88, tail: 'fork', tailSpan: 0.3, tailLen: 0.28, pec: 1.1, dorsal: 1.8, bill: 0.32 },
};

/** A fish body (nose at +z, about 1 long) in one of the outline profiles. */
export function fishGeometry(profile: Profile = 'std') {
  const S = SHAPES[profile];
  const rings = 18, sides = 12;
  const pos: number[] = [];
  const idx: number[] = [];
  const width = (t: number) => {
    const s = t < S.peak ? Math.sin((t / S.peak) * Math.PI * 0.5) : 1 - S.stalk * Math.pow((t - S.peak) / (1 - S.peak), 1.4);
    return Math.max(0, s);
  };
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, z = S.z0 + (S.z1 - S.z0) * t;
    const s = width(t);
    const w = S.w * s + 0.004, h = S.h * s + 0.004;
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      pos.push(Math.cos(a) * w, Math.sin(a) * h + 0.012 * s, z);
    }
  }
  for (let i = 0; i < rings; i++)
    for (let k = 0; k < sides; k++) {
      const a = i * sides + k, b = i * sides + ((k + 1) % sides), c = a + sides, d = b + sides;
      idx.push(a, b, c, b, d, c);
    }
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  body.setIndex(idx);
  body.computeVertexNormals();

  const flat = (pts: [number, number][], depth = 0.012) => {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))), { depth, bevelEnabled: false });
    g.translate(0, 0, -depth / 2);
    return g;
  };
  const parts: THREE.BufferGeometry[] = [body];
  const tz = S.z1 + 0.06, sp = S.tailSpan, tl = S.tailLen;
  // tail fin laid flat so it reads from above (drawn in x/y, then laid into x/z)
  if (S.tail === 'fork') parts.push(flat([[0, tz], [0.035, tz - 0.06], [sp, tz - tl], [sp * 0.45, tz - tl * 0.6], [0, tz - tl * 0.48], [-sp * 0.45, tz - tl * 0.6], [-sp, tz - tl], [-0.035, tz - 0.06]]));
  else if (S.tail === 'round') parts.push(flat([[0, tz + 0.02], [sp * 0.6, tz - tl * 0.4], [sp, tz - tl * 0.8], [sp * 0.5, tz - tl], [0, tz - tl * 1.04], [-sp * 0.5, tz - tl], [-sp, tz - tl * 0.8], [-sp * 0.6, tz - tl * 0.4]]));
  for (const g of parts.slice(1)) g.rotateX(Math.PI / 2);
  if (S.pec > 0) {
    const k = S.pec;
    const finR = flat([[0.08 * k, 0.2], [0.14 * k, 0.15], [0.22 * k, 0.02], [0.17 * k, 0.03], [0.09 * k, 0.1]].map(([x, y]) => [x * (S.w / 0.12) ** 0.5, y] as [number, number]));
    finR.rotateX(Math.PI / 2);
    finR.rotateZ(-0.25);
    parts.push(finR, finR.clone().scale(-1, 1, 1));
  }
  if (S.dorsal > 0) {
    const d = S.dorsal;
    const dorsal = flat([[0.18, S.h * 0.9], [0.0, S.h * 0.9 + 0.1 * d], [-0.2, S.h * 0.9]], 0.01);
    dorsal.rotateY(Math.PI / 2);
    parts.push(dorsal);
  }
  if (S.fringe) {
    // a flounder's fins run all the way round its body
    const ring: [number, number][] = [];
    for (let i = 0; i <= 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      ring.push([Math.cos(a) * (S.w + 0.045), (S.z0 + S.z1) / 2 + Math.sin(a) * ((S.z0 - S.z1) / 2 + 0.03)]);
    }
    const f = flat(ring, 0.008);
    f.rotateX(Math.PI / 2);
    parts.push(f);
  }
  if (S.bill) {
    const bill = new THREE.ConeGeometry(0.02, S.bill, 6);
    bill.rotateX(Math.PI / 2);
    bill.translate(0, 0.005, S.z0 + S.bill / 2 - 0.02);
    parts.push(bill);
  }
  const clean = parts.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const name of Object.keys(n.attributes)) if (name !== 'position' && name !== 'normal') n.deleteAttribute(name);
    if (!n.attributes.normal) n.computeVertexNormals();
    return n;
  });
  return mergeGeometries(clean)!;
}
