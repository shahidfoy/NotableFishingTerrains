// Procedural boats. Local +x is the bow; deck sits at y = 0 and the hull hangs below it.

import * as THREE from 'three';
import { BOAT_COLORS } from '../data/content';
import { Kit, shade } from '../world/Kit';
import { C, antenna, crate, stringLights, tinyFisher } from './props';

function hullShape(L: number, W: number) {
  const s = new THREE.Shape();
  s.moveTo(-L / 2, -W / 2 * 0.86);
  s.lineTo(L * 0.12, -W / 2);
  s.quadraticCurveTo(L * 0.42, -W * 0.44, L / 2, 0);
  s.quadraticCurveTo(L * 0.42, W * 0.44, L * 0.12, W / 2);
  s.lineTo(-L / 2, W / 2 * 0.86);
  s.closePath();
  return s;
}

export function hull(k: Kit, L: number, W: number, H: number, color: string, deck = C.woodLight, rimColor = C.white) {
  const g = new THREE.ExtrudeGeometry(hullShape(L, W), { depth: H, bevelEnabled: false, curveSegments: 8 });
  g.rotateX(Math.PI / 2); // extrusion now points down: deck at y=0, keel at y=-H
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (y < -H * 0.5) {
      const bowLift = Math.max(0, (x - L * 0.1) / (L * 0.4));
      pos.setXYZ(i, x * 0.93, y + bowLift * H * 0.65, z * 0.5);
    }
  }
  g.computeVertexNormals();
  k.add(g, color);
  // gunwale rim + deck
  const rim = new THREE.ExtrudeGeometry(hullShape(L * 1.02, W * 1.04), { depth: 0.1, bevelEnabled: false, curveSegments: 8 });
  rim.rotateX(Math.PI / 2);
  k.add(rim, rimColor, { y: 0.1 });
  const dg = new THREE.ShapeGeometry(hullShape(L * 0.94, W * 0.9), 8);
  dg.rotateX(-Math.PI / 2);
  k.add(dg, deck, { y: 0.02 });
  // waterline stripe
  const stripe = new THREE.ExtrudeGeometry(hullShape(L * 1.005, W * 1.01), { depth: 0.08, bevelEnabled: false, curveSegments: 8 });
  stripe.rotateX(Math.PI / 2);
  k.add(stripe, shade(color, 0.6), { y: -H * 0.42 });
}

export interface BoatModel { group: THREE.Group; length: number }

export function buildBoat(level: number, pal: number): BoatModel {
  const k = new Kit();
  const color = BOAT_COLORS[pal % BOAT_COLORS.length];
  const accent = color === '#f2f2ea' ? '#3f7fbf' : C.white;
  let L = 2.6;
  if (level <= 2) {
    L = level === 1 ? 2.6 : 3.2;
    const W = level === 1 ? 1.1 : 1.3;
    hull(k, L, W, 0.5, color);
    k.box(0.1, 0.12, W * 0.8, C.wood, { x: 0.1, y: 0.1 }); // bench
    k.box(0.32, 0.45, 0.28, C.dark, { x: -L / 2 - 0.12, y: 0.1 }); // outboard
    k.box(0.08, 0.5, 0.08, C.metalDark, { x: -L / 2 - 0.12, y: -0.3 });
    tinyFisher(k, -L / 2 + 0.45, 0.02, 0);
    if (level === 2) {
      crate(k, 0.7, 0.02, 0, 0.38, 0, '#4aa3c7');
      k.cyl(0.02, 0.02, 1.4, C.dark, { x: -0.3, y: 0.7, z: 0.4, rz: 0.5 }, 4);
    }
  } else if (level <= 4) {
    L = level === 3 ? 4.2 : 5.2;
    const W = level === 3 ? 1.7 : 2.0;
    hull(k, L, W, 0.7, color);
    const cw = L * 0.32, cx = -L * 0.12;
    k.box(cw, 1.0, W * 0.72, accent, { x: cx, y: 0.52 });
    k.box(cw + 0.1, 0.08, W * 0.8, shade(color, 0.8), { x: cx, y: 1.06 });
    for (const s of [-1, 1]) k.box(cw * 0.7, 0.34, 0.03, C.glass, { x: cx, y: 0.7, z: (s * W * 0.72) / 2 + s * 0.01 });
    k.box(0.03, 0.34, W * 0.5, C.glass, { x: cx + cw / 2 + 0.01, y: 0.7 });
    antenna(k, cx - 0.2, 1.1, 0, 0.9);
    tinyFisher(k, L * 0.25, 0.02, 0.2, '#3d6fa3');
    crate(k, -L * 0.38, 0.02, 0.3, 0.4, 0.3, '#4aa3c7');
    if (level === 4) {
      for (const s of [-1, 1]) k.cyl(0.025, 0.03, 3.4, C.metal, { x: cx, y: 1.6, z: s * 0.9, rx: s * 0.9 }, 4); // outriggers
      k.cyl(0.35, 0.35, 0.5, '#e0503f', { x: -L * 0.36, y: 0.35, z: -0.3, rx: Math.PI / 2 }, 10); // line drum
    }
  } else {
    L = 6.6 + (level - 5) * 0.9;
    const W = 2.5 + (level - 5) * 0.2;
    hull(k, L, W, 0.9, color);
    const cx = L * 0.08;
    k.box(1.9, 1.1, W * 0.74, accent, { x: cx, y: 0.57 });
    k.box(1.4, 0.8, W * 0.6, accent, { x: cx + 0.15, y: 1.5 });
    k.box(1.55, 0.08, W * 0.66, shade(color, 0.8), { x: cx + 0.15, y: 1.94 });
    k.box(0.03, 0.34, W * 0.5, C.glass, { x: cx + 0.86, y: 1.55 });
    for (const s of [-1, 1]) k.box(1.2, 0.3, 0.03, C.glass, { x: cx + 0.15, y: 1.55, z: (s * W * 0.6) / 2 + s * 0.01 });
    antenna(k, cx, 1.98, 0, 1.2);
    // A-frame and net drum at the stern
    for (const s of [-1, 1]) k.beam(new THREE.Vector3(-L * 0.42, 0.05, s * 0.9), new THREE.Vector3(-L * 0.5, 2.4, s * 0.5), 0.1, '#e8b84a');
    k.beam(new THREE.Vector3(-L * 0.5, 2.4, -0.55), new THREE.Vector3(-L * 0.5, 2.4, 0.55), 0.1, '#e8b84a');
    k.cyl(0.45, 0.45, 1.3, '#3b6b4a', { x: -L * 0.25, y: 0.5, rx: Math.PI / 2 }, 12);
    stringLights(k, new THREE.Vector3(cx, 3.1, 0), new THREE.Vector3(L * 0.46, 0.3, 0), 0.25);
    stringLights(k, new THREE.Vector3(cx, 3.1, 0), new THREE.Vector3(-L * 0.5, 2.4, 0), 0.2);
    tinyFisher(k, -L * 0.1, 0.02, 0.6, '#e8b84a');
    tinyFisher(k, L * 0.36, 0.02, -0.3, '#3d6fa3');
    // the big hulls are salvage haulers: deck cargo, a swinging crane, then a full gantry
    if (level >= 6) {
      for (const [dx, dz, col] of [[-1.5, 0.6, '#4aa3c7'], [-1.5, -0.6, '#6e8f5a'], [-2.3, 0, '#e0503f']] as const) {
        crate(k, dx, 0.04, dz, 0.6, 0.2, col);
      }
      k.cyl(0.1, 0.12, 2.2, C.metal, { x: L * 0.02, y: 1.2, z: -1.0 }, 8);
      k.beam(new THREE.Vector3(L * 0.02, 2.3, -1.0), new THREE.Vector3(L * 0.02 - 1.6, 2.0, -1.4), 0.1, C.metal);
    }
    if (level >= 7) {
      k.box(1.1, 0.7, W * 0.5, accent, { x: cx + 0.15, y: 2.32 });
      k.box(1.25, 0.08, W * 0.56, shade(color, 0.8), { x: cx + 0.15, y: 2.7 });
      antenna(k, cx + 0.15, 2.74, 0, 1.4);
      for (let i = 0; i < 3; i++) k.cyl(0.4, 0.4, 0.8, '#3b6b4a', { x: -L * 0.34, y: 0.45, z: -0.8 + i * 0.8, rx: Math.PI / 2 }, 12);
    }
    if (level >= 8) {
      for (const s of [-1, 1]) k.beam(new THREE.Vector3(L * 0.1, 0.05, s * W * 0.42), new THREE.Vector3(L * 0.1, 3.6, s * 0.3), 0.12, '#e8b84a');
      k.beam(new THREE.Vector3(L * 0.1, 3.6, -0.35), new THREE.Vector3(L * 0.1, 3.6, 0.35), 0.12, '#e8b84a');
      stringLights(k, new THREE.Vector3(L * 0.1, 3.7, 0), new THREE.Vector3(-L * 0.5, 2.4, 0), 0.3);
      k.cyl(0.03, 0.03, 1.2, C.metal, { x: L * 0.44, y: 0.6 }, 5);
      k.box(0.5, 0.34, 0.03, '#e4574b', { x: L * 0.44 + 0.26, y: 1.05 });
    }
  }
  const group = k.build();
  return { group, length: L };
}
