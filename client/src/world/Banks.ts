// The shallow banks out on the open ocean (laid out in Seafloor.ts): a mound of sand and rock
// rising to within a few metres of the surface, grown over with reef, each holding a landmark you
// can make out through the water as you sail over. Built when the camera comes near and dropped
// again when it leaves, like the islands.

import * as THREE from 'three';
import { hull } from '../city/boatModels';
import { barrel, crate } from '../city/props';
import { Rng, mulberry32, noise2, smoothstep } from '../util/math';
import { Kit, disposeGroup, shade } from './Kit';
import { createBankReef } from './Reef';
import { BankDef, Landmark, bankFloor, bankR, banksNear } from './Seafloor';
import { SLOPE } from './Terrain';
import { underwater } from './Underwater';

const LOAD_R = 240;
const DROP_R = 290;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const FLOOR_MAT = underwater(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), { ripples: true });
const LANDMARK_MAT = underwater(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));

const SAND = new THREE.Color('#e3d3a3');
const SILT = new THREE.Color('#8f8c74');
const ROCK = new THREE.Color('#9aa39a');
const WEED = new THREE.Color('#8fa56a');

/**
 * A radial floor mesh: `rings` rings of `S` vertices, ring j at distance `distAt(j, th)` from the
 * centre, heights from `height` (local x, z), coloured by `color`. Islands use it for the slope
 * below their shelf, banks for the whole mound.
 */
export function radialFloor(S: number, rings: number, distAt: (j: number, th: number) => number, height: (x: number, z: number) => number, color: (x: number, z: number, h: number, out: THREE.Color) => void, mat: THREE.Material) {
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  for (let j = 0; j <= rings; j++) {
    for (let k = 0; k < S; k++) {
      const th = (k / S) * Math.PI * 2;
      const d = distAt(j, th);
      const x = Math.cos(th) * d, z = Math.sin(th) * d;
      const h = height(x, z);
      pos.push(x, h, z);
      color(x, z, h, c);
      col.push(c.r, c.g, c.b);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < rings; j++) {
    for (let k = 0; k < S; k++) {
      const a = j * S + k, b = j * S + ((k + 1) % S), cc = a + S, d = b + S;
      idx.push(a, b, cc, b, d, cc);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/** Sand on the top, rock outcrops and weed in patches, darkening to silt down the slope. */
function bankColor(b: BankDef) {
  return (x: number, z: number, h: number, c: THREE.Color) => {
    const wx = b.x + x, wz = b.z + z;
    c.copy(SAND);
    c.lerp(WEED, smoothstep(0.15, 0.5, noise2(wx * 0.05, wz * 0.05, 21)) * 0.5);
    c.lerp(ROCK, smoothstep(0.25, 0.6, noise2(wx * 0.08, wz * 0.08, 7)) * 0.7);
    c.lerp(SILT, smoothstep(-b.top + 1.5, 18, -h));
    c.multiplyScalar(0.93 + 0.12 * noise2(wx * 0.7, wz * 0.7, 3));
  };
}

// ------------------------------------------------------------------ landmarks
// Each is built around the bank's centre in its local space; `g` is the floor height there.
type Ground = (x: number, z: number) => number;
const STONE = '#d6cfba', STONE_DK = '#a9a28f', MOSS = '#6f8f5a', BONE = '#ece4cc', IRON = '#3a3d40', OLD_WOOD = '#5f4a37';

/** A galleon on its side, half sunk in the sand, her masts down and her cargo spilled. */
function shipwreck(k: Kit, g: Ground, r: Rng) {
  const yaw = r() * Math.PI * 2;
  // settled into the sand to about her waterline, listing hard to one side
  k.with({ y: g(0, 0) + 1.9, ry: yaw }, () => {
    k.with({ rx: 0.12, rz: 0.42 }, () => {
      hull(k, 16, 5, 3, OLD_WOOD, shade(OLD_WOOD, 1.2), shade(OLD_WOOD, 0.8));
      // planking stove in along her side
      for (let i = 0; i < 4; i++) k.box(1.4, 0.9, 0.2, '#2a2420', { x: -4 + i * 2.6, y: -1.2, z: 2.05, ry: 0.05 });
      // the stump of the mainmast, snapped off, and the foremast still standing at a lean
      k.cyl(0.26, 0.3, 2.4, OLD_WOOD, { y: 1.2 });
      k.cyl(0.18, 0.24, 7.5, OLD_WOOD, { x: 4.5, y: 3.6, rz: 0.12 });
      k.box(0.18, 0.18, 4.4, OLD_WOOD, { x: 4.9, y: 6, rz: 0.12 });
      k.box(1.1, 1.2, 3.2, shade(OLD_WOOD, 0.9), { x: -5.5, y: 0.6 }); // the stern castle
    });
  });
  // the broken mainmast lying across the sand, a yard still lashed to it
  const ma = yaw + 1.2;
  const mx = Math.cos(ma) * 6, mz = Math.sin(ma) * 6;
  k.cyl(0.24, 0.3, 11, OLD_WOOD, { x: mx, y: g(mx, mz) + 0.2, z: mz, rz: Math.PI / 2, ry: -ma + 0.3 });
  k.box(0.16, 0.16, 5, OLD_WOOD, { x: mx + 1, y: g(mx, mz) + 0.3, z: mz, ry: -ma + 1.4 });
  // cannons, barrels and crates strewn about, and a treasure chest catching the light
  for (let i = 0; i < 9; i++) {
    const a = r() * Math.PI * 2, d = 4 + r() * 7;
    const x = Math.cos(a) * d, z = Math.sin(a) * d, y = g(x, z);
    const t = r();
    if (t < 0.35) cannon(k, x, y, z, r() * 6);
    else if (t < 0.65) barrel(k, x, y - 0.1, z, r() < 0.5 ? OLD_WOOD : '#6a5a3f');
    else crate(k, x, y - 0.05, z, 0.7, r() * 3, OLD_WOOD);
  }
  chest(k, g, Math.cos(yaw - 1) * 5, Math.sin(yaw - 1) * 5);
}

function cannon(k: Kit, x: number, y: number, z: number, ry: number) {
  k.with({ x, y: y + 0.25, z, ry }, () => {
    k.cyl(0.2, 0.27, 2, IRON, { rz: Math.PI / 2 + 0.08 }, 10);
    k.sphere(0.24, IRON, { x: -1 }, 8, 6);
  });
}

function chest(k: Kit, g: Ground, x: number, z: number) {
  const y = g(x, z);
  k.with({ x, y, z, ry: 0.6 }, () => {
    k.box(1.1, 0.6, 0.7, '#6f4b31', { y: 0.25 });
    k.box(1.14, 0.1, 0.74, '#c9a24a', { y: 0.4 });
    // the lid ajar and gold spilling out, glowing faintly in the gloom
    k.box(1.1, 0.12, 0.7, '#6f4b31', { y: 0.72, z: -0.3, rx: -0.9 });
    k.box(0.9, 0.12, 0.5, '#ffd75a', { y: 0.58 }, true);
    for (let i = 0; i < 6; i++) k.cyl(0.08, 0.08, 0.03, '#ffcf4a', { x: 0.7 + i * 0.12, y: 0.03, z: (i % 3) * 0.15 - 0.15 }, 8, true);
  });
}

/** A drowned city: a round plaza ringed with columns, a domed temple, and a light that never went out. */
function atlantis(k: Kit, g: Ground, r: Rng) {
  const y0 = g(0, 0) - 0.3;
  k.cyl(10, 10.6, 1, STONE_DK, { y: y0 }, 40);
  k.cyl(8.2, 8.6, 0.6, STONE, { y: y0 + 0.75 }, 40);
  k.cyl(4.2, 4.6, 0.6, STONE, { y: y0 + 1.3 }, 32);
  // an outer ring of columns, many broken, a few fallen
  const n = 14;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = Math.cos(a) * 9.2, z = Math.sin(a) * 9.2;
    const t = r();
    if (t < 0.15) continue;
    if (t < 0.32) {
      // toppled: lying in drums across the plaza edge
      const fa = a + (r() - 0.5);
      for (let s = 0; s < 3; s++) k.cyl(0.45, 0.45, 1.4, STONE, { x: x + Math.cos(fa) * (1 + s * 1.5), y: y0 + 1, z: z + Math.sin(fa) * (1 + s * 1.5), rz: Math.PI / 2, ry: -fa }, 12);
      continue;
    }
    const h = t < 0.6 ? 1 + r() * 2.5 : 6;
    k.cyl(0.55, 0.6, 0.4, STONE_DK, { x, y: y0 + 0.7, z }, 12);
    k.cyl(0.42, 0.48, h, STONE, { x, y: y0 + 0.9 + h / 2, z }, 12);
    if (h === 6) k.box(1.2, 0.4, 1.2, STONE_DK, { x, y: y0 + 7.1, z });
  }
  // the temple: a ring of columns under a dome, a glowing orb at its heart
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    k.cyl(0.32, 0.36, 4.2, STONE, { x: Math.cos(a) * 3.4, y: y0 + 3.7, z: Math.sin(a) * 3.4 }, 10);
  }
  k.cyl(4, 4, 0.5, STONE_DK, { y: y0 + 6 }, 32);
  k.add(new THREE.SphereGeometry(3.6, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2), STONE, { y: y0 + 6.2, sy: 0.75 });
  k.cyl(0.9, 1.2, 1.2, STONE_DK, { y: y0 + 2.2 }, 12);
  k.sphere(0.85, '#7ff3ff', { y: y0 + 3.4 }, 14, 10, true);
  // glowing runes set in the plaza ring, and a gate arch facing out
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    k.box(0.5, 0.05, 0.16, '#5fe0ff', { x: Math.cos(a) * 7.4, y: y0 + 1.07, z: Math.sin(a) * 7.4, ry: -a }, true);
  }
  const ga = r() * Math.PI * 2;
  k.with({ x: Math.cos(ga) * 12.5, y: g(Math.cos(ga) * 12.5, Math.sin(ga) * 12.5) - 0.2, z: Math.sin(ga) * 12.5, ry: -ga + Math.PI / 2 }, () => {
    for (const s of [-1, 1]) k.box(0.9, 5, 0.9, STONE, { x: s * 1.8, y: 2.5 });
    k.box(4.8, 0.8, 1.1, STONE_DK, { y: 5.3 });
  });
  // moss creeping over the stones
  for (let i = 0; i < 18; i++) {
    const a = r() * Math.PI * 2, d = r() * 9;
    k.sphere(0.5 + r() * 0.5, MOSS, { x: Math.cos(a) * d, y: y0 + 1.05, z: Math.sin(a) * d, sy: 0.25 }, 8, 4);
  }
}

/** A colossal statue, toppled: its head half buried, a hand reaching up out of the sand. */
function colossus(k: Kit, g: Ground, r: Rng) {
  const yaw = r() * Math.PI * 2;
  const hx = Math.cos(yaw) * 3, hz = Math.sin(yaw) * 3;
  k.with({ x: hx, y: g(hx, hz) + 1.2, z: hz, ry: -yaw, rz: 1.15 }, () => {
    k.sphere(3.4, STONE, { sx: 0.9, sy: 1.15, sz: 0.95 }, 18, 14);
    k.box(1, 1.6, 1.2, STONE, { z: 3.1, y: -0.2, rx: 0.15 }); // nose
    k.box(3.6, 0.5, 0.8, STONE_DK, { z: 2.9, y: 1 }); // brow
    for (const s of [-1, 1]) k.sphere(0.45, '#4f5652', { x: s * 1.1, z: 3, y: 0.55, sz: 0.4 }, 8, 6);
    k.box(2, 0.3, 0.6, STONE_DK, { z: 2.95, y: -1.5 }); // lips
    // a crown, cracked
    for (let i = 0; i < 7; i++) k.cone(0.45, 1.6, STONE_DK, { x: Math.cos((i / 7) * Math.PI - Math.PI) * 2.4, y: 3.6, z: Math.sin((i / 7) * Math.PI) * 1.2 }, 6);
  });
  // the hand, palm up, fingers curled toward the light
  const ha = yaw + 2.2;
  const px = Math.cos(ha) * 8, pz = Math.sin(ha) * 8;
  k.with({ x: px, y: g(px, pz) + 0.6, z: pz, ry: r() * 6 }, () => {
    k.box(2.6, 0.9, 2.4, STONE, {});
    for (let i = 0; i < 4; i++) k.capsule(0.32, 1.8 - Math.abs(i - 1.5) * 0.2, STONE, { x: -0.95 + i * 0.63, y: 1.2, z: 0.9, rx: -0.35 });
    k.capsule(0.36, 1.4, STONE, { x: 1.5, y: 0.7, z: 0, rz: -0.8 });
  });
  // the broken torso and the plinth with the feet still on it
  const ta = yaw - 2.1;
  k.box(6, 3.4, 3.6, STONE_DK, { x: Math.cos(ta) * 9, y: g(Math.cos(ta) * 9, Math.sin(ta) * 9) + 0.8, z: Math.sin(ta) * 9, ry: -ta, rz: 0.25 });
  const fa = yaw + Math.PI;
  const fx = Math.cos(fa) * 11, fz = Math.sin(fa) * 11;
  k.with({ x: fx, y: g(fx, fz), z: fz, ry: -fa }, () => {
    k.box(5, 1.4, 4, STONE_DK, { y: 0.3 });
    for (const s of [-1, 1]) {
      k.box(1.3, 0.8, 2.6, STONE, { x: s * 1.1, y: 1.4, z: 0.3 });
      k.cyl(0.6, 0.7, 2.2, STONE, { x: s * 1.1, y: 2.8, z: -0.2 }, 10); // shins, snapped
    }
  });
  for (let i = 0; i < 14; i++) {
    const a = r() * Math.PI * 2, d = 2 + r() * 10;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    k.box(0.4 + r() * 1.2, 0.3 + r() * 0.8, 0.4 + r() * 1.2, r() < 0.5 ? STONE : STONE_DK, { x, y: g(x, z) + 0.1, z, ry: r() * 3, rx: r() * 0.4 });
  }
}

/** The skeleton of something enormous: a long winding spine, arching ribs and a great skull. */
function bones(k: Kit, g: Ground, r: Rng) {
  const yaw = r() * Math.PI * 2;
  const L = 30;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 30; i++) {
    const t = i / 30;
    const lx = (t - 0.5) * L, lz = Math.sin(t * Math.PI * 1.6) * 4;
    const x = Math.cos(yaw) * lx - Math.sin(yaw) * lz, z = Math.sin(yaw) * lx + Math.cos(yaw) * lz;
    pts.push(V(x, g(x, z) + 0.5 + Math.sin(t * Math.PI) * 0.6, z));
  }
  pts.forEach((p, i) => {
    const t = i / 30;
    const s = 0.75 - Math.abs(t - 0.35) * 0.9;
    k.sphere(Math.max(0.18, s), BONE, { x: p.x, y: p.y, z: p.z, sx: 0.8 }, 8, 6);
    // ribs along the chest: arching up and over, then down into the sand
    if (t > 0.15 && t < 0.62 && i % 2 === 0) {
      const next = pts[Math.min(30, i + 1)];
      const fwd = next.clone().sub(p).setY(0).normalize();
      const side = V(-fwd.z, 0, fwd.x);
      const span = 3.2 + Math.sin(((t - 0.15) / 0.47) * Math.PI) * 2.2;
      for (const sd of [-1, 1]) {
        let a = p.clone();
        for (let q = 1; q <= 4; q++) {
          const u = q / 4;
          const b = p.clone().addScaledVector(side, sd * span * Math.sin(u * Math.PI * 0.6)).setY(p.y + Math.sin(u * Math.PI) * span * 0.8 - u * u * 1.4);
          if (q === 4) b.y = Math.min(b.y, g(b.x, b.z) + 0.1);
          k.beam(a, b, 0.16 - u * 0.05, BONE);
          a = b;
        }
      }
    }
  });
  // the skull at the head end, jaws agape
  const head = pts[0], dir = pts[0].clone().sub(pts[2]).setY(0).normalize();
  const hy = Math.atan2(-dir.z, dir.x);
  k.with({ x: head.x, y: head.y + 0.4, z: head.z, ry: hy }, () => {
    k.box(3.2, 1.8, 2.4, BONE, { x: 1 });
    k.box(3, 0.5, 1.8, BONE, { x: 3.4, y: 0.4, rz: 0.12 });
    k.box(3, 0.4, 1.6, BONE, { x: 3.2, y: -0.8, rz: -0.35 });
    for (const s of [-1, 1]) k.sphere(0.45, '#3d4242', { x: 1.6, y: 0.4, z: s * 1.15, sz: 0.4 }, 8, 6);
    for (let i = 0; i < 6; i++) k.cone(0.12, 0.5, BONE, { x: 2.4 + i * 0.4, y: 0.05, z: (i % 2 ? 0.7 : -0.7), rx: Math.PI }, 5);
  });
}

/** Where ships lost their anchors: a giant anchor driven into the sand, its chain snaking off, cannons all around. */
function anchors(k: Kit, g: Ground, r: Rng) {
  const anchor = (x: number, z: number, s: number, tilt: number, ry: number) => {
    k.with({ x, y: g(x, z) - 0.6 * s, z, ry, rz: tilt }, () => {
      k.cyl(0.3 * s, 0.3 * s, 6 * s, IRON, { y: 3 * s }, 10);
      k.box(4 * s, 0.4 * s, 0.4 * s, OLD_WOOD, { y: 5.5 * s });
      k.add(new THREE.TorusGeometry(0.6 * s, 0.14 * s, 8, 16), IRON, { y: 6.5 * s });
      k.add(new THREE.TorusGeometry(2 * s, 0.25 * s, 8, 20, Math.PI), IRON, { y: 1.6 * s, rz: Math.PI });
      for (const sd of [-1, 1]) k.cone(0.6 * s, 1.2 * s, IRON, { x: sd * 2 * s, y: 1.9 * s, rz: sd * 0.5 }, 4);
    });
  };
  const yaw = r() * Math.PI * 2;
  anchor(0, 0, 1.4, 0.3, -yaw);
  // the chain: links alternating, winding off across the floor
  let a = yaw;
  let x = Math.cos(yaw) * 1.5, z = Math.sin(yaw) * 1.5;
  for (let i = 0; i < 36; i++) {
    a += (r() - 0.5) * 0.35;
    x += Math.cos(a) * 0.55;
    z += Math.sin(a) * 0.55;
    k.add(new THREE.TorusGeometry(0.3, 0.08, 6, 10), IRON, { x, y: g(x, z) + 0.12, z, ry: -a, rx: i % 2 ? Math.PI / 2 : 0, sx: 1.4 });
  }
  for (let i = 0; i < 3; i++) {
    const aa = r() * Math.PI * 2, d = 7 + r() * 6;
    anchor(Math.cos(aa) * d, Math.sin(aa) * d, 0.55 + r() * 0.3, (r() - 0.5) * 1.6, r() * 6);
  }
  for (let i = 0; i < 10; i++) {
    const aa = r() * Math.PI * 2, d = 3 + r() * 10;
    const cx = Math.cos(aa) * d, cz = Math.sin(aa) * d;
    cannon(k, cx, g(cx, cz), cz, r() * 6);
  }
  // cannonball piles
  for (let i = 0; i < 4; i++) {
    const aa = r() * Math.PI * 2, d = 4 + r() * 8;
    const cx = Math.cos(aa) * d, cz = Math.sin(aa) * d, cy = g(cx, cz);
    for (const [ox, oy, oz] of [[-0.25, 0.2, -0.15], [0.25, 0.2, -0.15], [0, 0.2, 0.28], [0, 0.55, 0]]) k.sphere(0.22, IRON, { x: cx + ox, y: cy + oy, z: cz + oz }, 8, 6);
  }
  chest(k, g, Math.cos(yaw + 2) * 6, Math.sin(yaw + 2) * 6);
}

const BUILD: Record<Landmark, (k: Kit, g: Ground, r: Rng) => void> = { shipwreck, atlantis, colossus, bones, anchors };
/** Roughly how tall each landmark stands above the floor. */
const HEIGHT: Record<Landmark, number> = { shipwreck: 8.6, atlantis: 8.6, colossus: 5.2, bones: 4.6, anchors: 8.2 };
/** How much ground each landmark covers, kept clear of reef. */
export const CLEAR: Record<Landmark, number> = { shipwreck: 9, atlantis: 12, colossus: 8, bones: 10, anchors: 6 };

// ------------------------------------------------------------------ the scene
export class Banks {
  group = new THREE.Group();
  /** Banks nearest the camera, for the water shader. */
  nearest: BankDef[] = [];
  private loaded = new Map<string, THREE.Group>();

  private load(b: BankDef) {
    const group = new THREE.Group();
    group.position.set(b.x, 0, b.z);
    const g: Ground = (x, z) => bankFloor(b, b.x + x, b.z + z);
    const TOP = 12, DOWN = 8;
    const floor = radialFloor(72, TOP + DOWN, (j, th) => (j <= TOP ? Math.max(0.002, j / TOP) * bankR(b, th) : bankR(b, th) + ((j - TOP) / DOWN) * (SLOPE + 4)), g, bankColor(b), FLOOR_MAT);
    const k = new Kit();
    k.ao = 0.15;
    // keep the tallest part a metre under the surface, shrinking the landmark if it has to
    const fit = Math.min(1, (-g(0, 0) - 1) / HEIGHT[b.landmark]);
    if (fit < 1) {
      const gs: Ground = (x, z) => (g(x * fit, z * fit) - g(0, 0)) / fit;
      k.with({ y: g(0, 0), s: fit }, () => BUILD[b.landmark](k, gs, mulberry32(b.seed)));
    } else BUILD[b.landmark](k, g, mulberry32(b.seed));
    const landmark = k.build({ material: LANDMARK_MAT, castShadow: false });
    group.add(floor, landmark, createBankReef(b, g, CLEAR[b.landmark]));
    this.group.add(group);
    this.loaded.set(b.key, group);
  }

  update(center: THREE.Vector3) {
    const near = banksNear(center.x, center.z, DROP_R);
    for (const b of near) if (!this.loaded.has(b.key) && Math.hypot(b.x - center.x, b.z - center.z) < LOAD_R) this.load(b);
    for (const [key, group] of [...this.loaded]) {
      const b = near.find((x) => x.key === key);
      if (!b) {
        this.group.remove(group);
        disposeGroup(group);
        this.loaded.delete(key);
      }
    }
    this.nearest = near.slice(0, 6);
  }
}

