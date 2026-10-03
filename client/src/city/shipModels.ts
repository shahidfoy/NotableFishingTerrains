// Your ship, built from its hull tier, modules and looks. Local +x is the bow, the deck you walk on
// is at y = DECK, and the hull hangs below it. Besides the model this returns the deck layout the
// player walks on (hull outline, cabins and masts to walk around, the wheel, spots along the rail
// to fish from), the parts that move (sonar dish, flags) and where funnel smoke comes out.
//
// Sails and flags are painted onto canvas textures (stripes, a rising sun, a jolly roger, the
// legends' emblems...), so a new design is a few lines of 2D drawing rather than new geometry.

import * as THREE from 'three';
import { HULLS, STYLE_BY_ID } from '../data/ships';
import { smoothstep } from '../util/math';
import { Kit, shade } from '../world/Kit';
import { C, crate, lifeRing } from './props';

/** Height of the walkable deck above the hull's top edge (local y). */
export const DECK = 0.12;

export interface ShipLook {
  hull: number; engine: number; sonar: number; hold: number;
  paint: string; trim: string; sail: string; flag: string; figure: string;
}
export interface DeckBox { x0: number; x1: number; z0: number; z1: number }
export interface ShipLayout {
  L: number; W: number; H: number;
  /** How far the deck sits above the waterline. */
  freeboard: number;
  /** Where the skipper stands to take the wheel (facing the bow). */
  helm: { x: number; z: number };
  obstacles: DeckBox[];
  /** Spots along the rail to fish from, with the outward direction. */
  rails: { x: number; z: number; nx: number; nz: number }[];
}
export interface ShipModel {
  group: THREE.Group;
  layout: ShipLayout;
  /** Things that turn (the sonar dish). */
  spin: THREE.Object3D[];
  /** Flags, with their rest positions so they can ripple. */
  flags: { mesh: THREE.Mesh; rest: Float32Array }[];
  /** Funnel tops (local), for smoke. */
  smoke: THREE.Vector3[];
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const WOOD = '#8a6a48';
const MAST = '#9c7a55';
const ROPE = '#5a4a3a';

// ------------------------------------------------------------------ hull shape
/** Half the hull's width at `x` along the keel: a slightly narrower transom, full midships, a fine bow. */
export function hullHalf(L: number, W: number, x: number) {
  const u = (x + L / 2) / L;
  if (u < 0 || u > 1) return 0;
  if (u < 0.55) return (W / 2) * (0.82 + 0.18 * smoothstep(0, 0.55, u));
  const v = (u - 0.55) / 0.45;
  return (W / 2) * Math.pow(Math.max(0, 1 - Math.pow(v, 1.8)), 0.62);
}

function outline(L: number, W: number, n = 32) {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= n; i++) {
    const x = -L / 2 + (L * i) / n;
    pts.push(new THREE.Vector2(x, -hullHalf(L, W, x)));
  }
  for (let i = n - 1; i >= 0; i--) {
    const x = -L / 2 + (L * i) / n;
    pts.push(new THREE.Vector2(x, hullHalf(L, W, x)));
  }
  return pts;
}

/** A flat ring following the hull outline (bulwark walls, rails, stripes), `h` tall, top at `top`. */
function ring(k: Kit, L: number, W: number, inset: number, h: number, top: number, color: string) {
  const shape = new THREE.Shape(outline(L, W));
  shape.holes.push(new THREE.Path(outline(L - inset * 2, W - inset * 2).reverse()));
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 4 });
  g.rotateX(Math.PI / 2);
  k.add(g, color, { y: top });
}

function buildHull(k: Kit, L: number, W: number, H: number, paint: string, trim: string, freeboard: number) {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(outline(L, W)), { depth: H, steps: 4, bevelEnabled: false, curveSegments: 4 });
  g.rotateX(Math.PI / 2); // top at y = 0, keel at y = -H
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const f = Math.min(1, Math.max(0, -y / H)); // 0 at the deck edge, 1 at the keel (clamped: pow() of a tiny negative is NaN)
    const bow = Math.max(0, (x - L * 0.1) / (L * 0.4));
    pos.setXYZ(i, x * (1 - 0.06 * f), y + bow * H * 0.55 * f, z * (1 - 0.6 * Math.pow(f, 1.3)));
  }
  g.computeVertexNormals();
  k.add(g, paint);
  // a sheer stripe just under the rail and a dark boot stripe at the waterline, each sized to the
  // hull where it sits (the hull tapers toward the keel, so a deck-sized ring would stick out)
  const at = (y: number, w: number) => {
    const f = -y / H;
    return [L * (1 - 0.06 * f) + 0.02, W * (1 - 0.6 * Math.pow(f, 1.3)) + 0.03 + w] as const;
  };
  const [l1, w1] = at(-0.2, 0);
  ring(k, l1, w1, 0.2, 0.08, -0.16, trim);
  const [l2, w2] = at(-freeboard + 0.1, 0);
  ring(k, l2, w2, 0.2, 0.12, -freeboard + 0.16, shade(paint, 0.5));
  // bulwark wall and its cap rail
  ring(k, L, W, 0.16, 0.5, 0.58, shade(paint, 1.06));
  ring(k, L + 0.08, W + 0.08, 0.26, 0.07, 0.65, trim);
  // planked deck
  const inner = new THREE.Shape(outline(L - 0.3, W - 0.3));
  const dg = new THREE.ShapeGeometry(inner, 6);
  dg.rotateX(-Math.PI / 2);
  k.add(dg, '#c89f70', { y: DECK });
  const Li = L - 0.3, Wi = W - 0.3;
  for (let z = -Wi / 2 + 0.3; z < Wi / 2; z += 0.32) {
    let x0 = Infinity, x1 = -Infinity;
    for (let x = -Li / 2; x <= Li / 2; x += 0.1) if (hullHalf(Li, Wi, x) > Math.abs(z) + 0.03) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x));
    if (x1 > x0) k.box(x1 - x0, 0.008, 0.025, '#9c7a55', { x: (x0 + x1) / 2, y: DECK + 0.004, z });
  }
}

// ------------------------------------------------------------------ painted cloth
const texCache = new Map<string, THREE.CanvasTexture>();
function canvasTex(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  let t = texCache.get(key);
  if (t) return t;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  texCache.set(key, t);
  return t;
}

function skull(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, fg: string, bg: string) {
  g.fillStyle = fg;
  g.strokeStyle = fg;
  g.lineWidth = r * 0.28;
  g.lineCap = 'round';
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(cx - r * 1.5, cy + r * (0.6 + s * 0.9));
    g.lineTo(cx + r * 1.5, cy + r * (0.6 - s * 0.9));
    g.stroke();
  }
  g.beginPath();
  g.arc(cx, cy - r * 0.15, r, 0, Math.PI * 2);
  g.fill();
  g.fillRect(cx - r * 0.55, cy + r * 0.5, r * 1.1, r * 0.55);
  g.fillStyle = bg;
  for (const s of [-1, 1]) {
    g.beginPath();
    g.arc(cx + s * r * 0.38, cy - r * 0.15, r * 0.25, 0, Math.PI * 2);
    g.fill();
  }
  g.beginPath();
  g.moveTo(cx, cy + r * 0.15);
  g.lineTo(cx - r * 0.12, cy + r * 0.38);
  g.lineTo(cx + r * 0.12, cy + r * 0.38);
  g.fill();
}

function fishShape(g: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string, eye = '#1c140e') {
  g.fillStyle = color;
  g.beginPath();
  g.ellipse(cx, cy, s, s * 0.48, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.moveTo(cx - s * 0.85, cy);
  g.lineTo(cx - s * 1.5, cy - s * 0.55);
  g.lineTo(cx - s * 1.5, cy + s * 0.55);
  g.fill();
  g.fillStyle = eye;
  g.beginPath();
  g.arc(cx + s * 0.55, cy - s * 0.1, s * 0.1, 0, Math.PI * 2);
  g.fill();
}

/** The painted sail for a style: cloth colour, seams, and the design. */
function sailTexture(id: string) {
  return canvasTex(id, 256, 256, (g) => {
    const S = 256;
    const bg: Record<string, string> = {
      'sail:skull': '#2a2a33', 'sail:whale': '#1f3550', 'sail:kraken': '#5a1f35', 'sail:dragon': '#a8302a', 'sail:serpent': '#1d4a3d', 'sail:wave': '#eef3f4',
    };
    g.fillStyle = bg[id] ?? '#f1e9d4';
    g.fillRect(0, 0, S, S);
    if (id === 'sail:stripes') {
      for (let i = 0; i < 8; i++) {
        g.fillStyle = i % 2 ? '#f4efe2' : '#e4574b';
        g.fillRect(0, (i * S) / 8, S, S / 8);
      }
    } else if (id === 'sail:sun') {
      g.fillStyle = '#f2994a';
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        g.beginPath();
        g.moveTo(128 + Math.cos(a - 0.08) * 58, 120 + Math.sin(a - 0.08) * 58);
        g.lineTo(128 + Math.cos(a) * 104, 120 + Math.sin(a) * 104);
        g.lineTo(128 + Math.cos(a + 0.08) * 58, 120 + Math.sin(a + 0.08) * 58);
        g.fill();
      }
      g.fillStyle = '#e4574b';
      g.beginPath();
      g.arc(128, 120, 54, 0, Math.PI * 2);
      g.fill();
    } else if (id === 'sail:fish') {
      fishShape(g, 140, 128, 62, '#2f9e8f');
      g.fillStyle = '#f2c14e';
      for (let i = 0; i < 3; i++) {
        g.beginPath();
        g.arc(70 + i * 24, 60 - i * 6, 7 - i, 0, Math.PI * 2);
        g.fill();
      }
    } else if (id === 'sail:wave') {
      g.lineCap = 'round';
      for (let row = 0; row < 3; row++) {
        const y = 210 - row * 64;
        g.fillStyle = ['#2f5f9e', '#3f7fbf', '#7fb3d9'][row];
        g.beginPath();
        g.moveTo(0, S);
        for (let x = 0; x <= S; x += 8) g.lineTo(x, y + Math.sin(x / 26 + row) * 14);
        g.lineTo(S, S);
        g.fill();
        g.strokeStyle = '#ffffff';
        g.lineWidth = 6;
        g.beginPath();
        g.arc(60 + row * 70, y - 6, 22, Math.PI * 0.9, Math.PI * 2.1);
        g.stroke();
      }
    } else if (id === 'sail:skull') {
      skull(g, 128, 120, 46, '#f4efe2', '#2a2a33');
    } else if (id === 'sail:whale') {
      g.fillStyle = '#f4f2ec';
      g.beginPath();
      g.ellipse(132, 140, 84, 40, 0, 0, Math.PI * 2);
      g.fill();
      g.beginPath();
      g.moveTo(56, 140);
      g.lineTo(22, 108);
      g.lineTo(30, 140);
      g.lineTo(22, 172);
      g.fill();
      g.strokeStyle = '#9fd8ff';
      g.lineWidth = 6;
      g.lineCap = 'round';
      for (const d of [-14, 0, 14]) {
        g.beginPath();
        g.moveTo(170, 98);
        g.quadraticCurveTo(170 + d, 70, 170 + d * 2, 52);
        g.stroke();
      }
      g.fillStyle = '#1f3550';
      g.beginPath();
      g.arc(190, 136, 6, 0, Math.PI * 2);
      g.fill();
    } else if (id === 'sail:kraken') {
      g.strokeStyle = '#f0a0b8';
      g.lineWidth = 16;
      g.lineCap = 'round';
      for (let i = 0; i < 6; i++) {
        const a = Math.PI * (0.15 + (i / 5) * 0.7);
        g.beginPath();
        g.moveTo(128, 120);
        g.bezierCurveTo(128 + Math.cos(a) * 60, 150 + Math.sin(a) * 30, 128 + Math.cos(a) * 110, 200, 128 + Math.cos(a) * 80 + 20, 236);
        g.stroke();
      }
      g.fillStyle = '#f0a0b8';
      g.beginPath();
      g.ellipse(128, 96, 54, 62, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#ffd04a';
      for (const s of [-1, 1]) {
        g.beginPath();
        g.arc(128 + s * 22, 110, 11, 0, Math.PI * 2);
        g.fill();
      }
    } else if (id === 'sail:dragon' || id === 'sail:serpent') {
      const col = id === 'sail:dragon' ? '#f2c14e' : '#c8f07a';
      g.strokeStyle = col;
      g.lineCap = 'round';
      g.lineWidth = 22;
      g.beginPath();
      if (id === 'sail:dragon') {
        g.moveTo(40, 220);
        g.bezierCurveTo(10, 140, 150, 170, 140, 110);
        g.bezierCurveTo(130, 60, 200, 50, 196, 70);
      } else {
        for (let a = 0; a < Math.PI * 4.2; a += 0.1) {
          const r = 20 + a * 7.5;
          const x = 128 + Math.cos(a) * r, y = 132 + Math.sin(a) * r * 0.9;
          if (a === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
      }
      g.stroke();
      g.fillStyle = col;
      const hx = id === 'sail:dragon' ? 200 : 128 + Math.cos(Math.PI * 4.2) * 51.5, hy = id === 'sail:dragon' ? 66 : 132 + Math.sin(Math.PI * 4.2) * 46;
      g.beginPath();
      g.ellipse(hx, hy, 24, 16, -0.3, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#e4574b';
      g.beginPath();
      g.arc(hx + 6, hy - 4, 5, 0, Math.PI * 2);
      g.fill();
      if (id === 'sail:dragon') {
        g.fillStyle = col;
        for (const [x, y] of [[188, 46], [206, 48]]) {
          g.beginPath();
          g.moveTo(x - 6, y + 10);
          g.lineTo(x, y - 14);
          g.lineTo(x + 6, y + 10);
          g.fill();
        }
      }
    }
    // seams and a darker hem, so it reads as stitched cloth
    g.strokeStyle = 'rgba(60,40,20,0.16)';
    g.lineWidth = 2;
    for (let x = 32; x < S; x += 32) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, S);
      g.stroke();
    }
    g.strokeStyle = 'rgba(60,40,20,0.35)';
    g.lineWidth = 8;
    g.strokeRect(0, 0, S, S);
  });
}

function flagTexture(id: string) {
  return canvasTex(id, 128, 80, (g) => {
    const s = STYLE_BY_ID[id];
    g.fillStyle = s?.color ?? '#e4574b';
    g.fillRect(0, 0, 128, 80);
    g.fillStyle = '#f4efe2';
    g.strokeStyle = '#f4efe2';
    if (id === 'flag:pennant') g.fillRect(0, 34, 128, 12);
    else if (id === 'flag:anchor') {
      g.lineWidth = 6;
      g.lineCap = 'round';
      g.beginPath();
      g.arc(64, 18, 7, 0, Math.PI * 2);
      g.moveTo(64, 25);
      g.lineTo(64, 64);
      g.moveTo(50, 34);
      g.lineTo(78, 34);
      g.moveTo(40, 52);
      g.quadraticCurveTo(64, 78, 88, 52);
      g.stroke();
    } else if (id === 'flag:fish') fishShape(g, 70, 40, 26, '#f4efe2', '#3fb6c9');
    else if (id === 'flag:rainbow') {
      ['#e4574b', '#f2994a', '#f2c14e', '#7cc36e', '#4aa3c7', '#9b59c9'].forEach((c, i) => {
        g.fillStyle = c;
        g.fillRect(0, (i * 80) / 6, 128, 80 / 6 + 1);
      });
    } else if (id === 'flag:jolly') skull(g, 64, 36, 16, '#f4efe2', '#2a2a33');
    else if (id === 'flag:crown') {
      g.fillStyle = '#f2c14e';
      g.beginPath();
      g.moveTo(34, 58);
      g.lineTo(30, 24);
      g.lineTo(48, 40);
      g.lineTo(64, 18);
      g.lineTo(80, 40);
      g.lineTo(98, 24);
      g.lineTo(94, 58);
      g.fill();
    } else if (id === 'flag:pearl') {
      g.fillStyle = '#e7dfcd';
      g.beginPath();
      g.ellipse(64, 50, 34, 16, 0, 0, Math.PI);
      g.fill();
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.arc(64, 42, 13, 0, Math.PI * 2);
      g.fill();
    }
  });
}

const sailMats = new Map<string, THREE.Material>();
function sailMat(id: string) {
  let m = sailMats.get(id);
  // cloth glows a little with its own colours, so a sail in shadow still shows its design
  if (!m) sailMats.set(id, (m = new THREE.MeshStandardMaterial({ map: sailTexture(id), emissiveMap: sailTexture(id), emissive: '#6a6a6a', side: THREE.DoubleSide, roughness: 0.9 })));
  return m;
}

/** A cloth panel between four corners (bottom-luff, bottom-leech, top-leech, top-luff), bellied
 *  out along `belly`. A triangular sail repeats its head corner. */
function sail(corners: THREE.Vector3[], belly: THREE.Vector3, style: string) {
  const [A, B, Cc, D] = corners;
  const N = 10;
  const pos: number[] = [];
  const uv: number[] = [];
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const u = i / N, v = j / N;
      p.lerpVectors(A, B, u);
      q.lerpVectors(D, Cc, u);
      p.lerp(q, v).addScaledVector(belly, Math.sin(Math.PI * u) * Math.sin(Math.PI * Math.min(1, v * 1.1 + 0.05)));
      pos.push(p.x, p.y, p.z);
      uv.push(u, v);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, sailMat(style));
  m.castShadow = true;
  return m;
}

function flag(id: string, at: THREE.Vector3, size = 1) {
  const g = new THREE.PlaneGeometry(1.2 * size, 0.75 * size, 10, 2);
  g.translate(-0.6 * size, 0, 0); // hangs aft of the pole
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: flagTexture(id), side: THREE.DoubleSide, roughness: 0.8 }));
  m.position.copy(at);
  return { mesh: m, rest: Float32Array.from(g.attributes.position.array) };
}

// ------------------------------------------------------------------ fittings
function mast(k: Kit, x: number, h: number, r = 0.15) {
  k.cyl(r * 0.7, r, h, MAST, { x, y: DECK + h / 2 }, 10);
  k.cyl(r * 1.4, r * 1.4, 0.12, WOOD, { x, y: DECK + 0.06 }, 10);
  k.sphere(r * 0.9, C.woodDark, { x, y: DECK + h + 0.05 }, 8, 6);
}

function rig(k: Kit, a: THREE.Vector3, b: THREE.Vector3) {
  k.beam(a, b, 0.025, ROPE);
}

function wheel(k: Kit, x: number, trim: string) {
  k.box(0.18, 0.95, 0.18, WOOD, { x, y: DECK + 0.47 });
  k.with({ x: x - 0.12, y: DECK + 1.05, ry: Math.PI / 2 }, () => {
    k.add(new THREE.TorusGeometry(0.42, 0.04, 6, 18), C.woodDark);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      k.beam(V(0, 0, 0), V(Math.cos(a) * 0.55, Math.sin(a) * 0.55, 0), 0.04, WOOD);
    }
    k.cyl(0.08, 0.08, 0.1, trim, { rx: Math.PI / 2 }, 8);
  });
}

function lantern(k: Kit, x: number, y: number, z: number) {
  k.box(0.05, 0.5, 0.05, C.dark, { x, y: y + 0.25, z });
  k.box(0.2, 0.26, 0.2, C.dark, { x, y: y + 0.6, z });
  k.box(0.14, 0.18, 0.14, '#ffd98a', { x, y: y + 0.6, z }, true);
}

function cabin(k: Kit, x0: number, x1: number, hw: number, h: number, wall: string, roof: string, y0 = DECK) {
  const cx = (x0 + x1) / 2, w = x1 - x0;
  k.box(w, h, hw * 2, wall, { x: cx, y: y0 + h / 2 });
  k.box(w + 0.2, 0.1, hw * 2 + 0.2, roof, { x: cx, y: y0 + h + 0.05 });
  // windows down both sides and across the front
  const n = Math.max(1, Math.floor(w / 0.9));
  for (let i = 0; i < n; i++) {
    const wx = x0 + (w * (i + 0.5)) / n;
    for (const s of [-1, 1]) k.box(0.5, 0.42, 0.03, C.glass, { x: wx, y: y0 + h * 0.62, z: s * (hw + 0.01) });
  }
  k.box(0.03, 0.42, hw * 1.3, C.glass, { x: x1 + 0.01, y: y0 + h * 0.62 });
  k.box(0.03, h * 0.75, 0.6, C.woodDark, { x: x0 - 0.01, y: y0 + h * 0.38 }); // the door, aft
}

function dish(x: number, y: number, z: number) {
  const k = new Kit();
  k.cyl(0.05, 0.05, 0.4, C.metal, { y: 0.2 }, 6);
  k.box(0.9, 0.06, 0.14, C.metalDark, { y: 0.42 });
  k.box(0.12, 0.2, 0.12, C.metal, { y: 0.42, x: 0.38 });
  k.sphere(0.06, '#ff5a4a', { y: 0.62 }, 6, 5, true);
  const g = k.build();
  g.position.set(x, y, z);
  return g;
}

function funnel(k: Kit, x: number, y0: number, z: number, h: number, trim: string, paint: string) {
  k.cyl(0.32, 0.36, h, paint, { x, y: y0 + h / 2, z }, 14);
  k.cyl(0.34, 0.34, 0.22, trim, { x, y: y0 + h * 0.78, z }, 14);
  k.cyl(0.28, 0.3, 0.12, C.dark, { x, y: y0 + h + 0.04, z }, 14);
  return V(x, y0 + h + 0.15, z);
}

/** The carving under the bowsprit. `s` scales it to the hull. */
function figurehead(k: Kit, id: string, x: number, y: number, s: number) {
  k.with({ x, y, s }, () => {
    switch (id) {
      case 'figure:gull':
        k.sphere(0.3, '#f4f2ec', { sx: 1.6 }, 10, 8);
        k.sphere(0.2, '#f4f2ec', { x: 0.42, y: 0.18 }, 10, 8);
        k.cone(0.07, 0.25, '#e8b84a', { x: 0.68, y: 0.16, rz: -Math.PI / 2 }, 6);
        for (const sd of [-1, 1]) k.box(0.7, 0.05, 0.3, '#f4f2ec', { y: 0.15, z: sd * 0.4, rx: sd * 0.5 });
        break;
      case 'figure:swan':
        k.sphere(0.3, '#f6f3ea', { sx: 1.5, sy: 0.8 }, 10, 8);
        k.beam(V(0.2, 0.1, 0), V(0.45, 0.6, 0), 0.14, '#f6f3ea');
        k.beam(V(0.45, 0.6, 0), V(0.4, 0.95, 0), 0.12, '#f6f3ea');
        k.sphere(0.13, '#f6f3ea', { x: 0.45, y: 1.02 }, 8, 6);
        k.cone(0.06, 0.24, '#e2742f', { x: 0.63, y: 0.98, rz: -Math.PI / 2 }, 6);
        break;
      case 'figure:mermaid':
        k.cone(0.22, 0.9, '#3fb6a9', { x: -0.1, y: -0.2, rz: 2.4 }, 8);
        k.box(0.5, 0.06, 0.4, '#3fb6a9', { x: -0.45, y: -0.6, rz: 0.4 });
        k.capsule(0.16, 0.35, '#e8b58f', { x: 0.25, y: 0.25, rz: -0.7 });
        k.sphere(0.15, '#e8b58f', { x: 0.48, y: 0.55 }, 8, 6);
        k.sphere(0.17, '#c0442f', { x: 0.38, y: 0.6, sx: 1.2 }, 8, 6);
        break;
      case 'figure:narwhal':
        k.sphere(0.4, '#8a9aa6', { sx: 1.4, sy: 0.9 }, 12, 8);
        k.cone(0.06, 2.0, '#f4efe0', { x: 1.4, y: 0.1, rz: -Math.PI / 2 + 0.05 }, 8);
        k.sphere(0.05, '#1c140e', { x: 0.35, y: 0.12, z: 0.3 }, 6, 5);
        k.sphere(0.05, '#1c140e', { x: 0.35, y: 0.12, z: -0.3 }, 6, 5);
        break;
      case 'figure:turtle':
        k.add(new THREE.SphereGeometry(0.45, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), '#5f7a4a', { x: -0.2, sx: 1.2, sy: 0.7 });
        k.sphere(0.2, '#8fae6a', { x: 0.45, y: 0.05 }, 8, 6);
        for (const sd of [-1, 1]) k.box(0.4, 0.06, 0.2, '#8fae6a', { x: 0.1, y: -0.05, z: sd * 0.45, ry: sd * 0.5 });
        break;
      case 'figure:kraken':
        k.sphere(0.36, '#9a2f45', { y: 0.2, sy: 1.25 }, 10, 8);
        for (let i = 0; i < 5; i++) {
          const a = (i / 4 - 0.5) * 1.8;
          k.beam(V(0.1, -0.1, 0), V(0.45, -0.45, Math.sin(a) * 0.5), 0.1, '#9a2f45');
          k.beam(V(0.45, -0.45, Math.sin(a) * 0.5), V(0.75, -0.25, Math.sin(a) * 0.7), 0.07, '#b8455f');
        }
        for (const sd of [-1, 1]) k.sphere(0.07, '#ffd04a', { x: 0.3, y: 0.25, z: sd * 0.16 }, 6, 5, true);
        break;
      case 'figure:dragon':
      case 'figure:serpent': {
        const dragon = id === 'figure:dragon';
        const col = dragon ? '#c0442f' : '#2f6b5a';
        k.beam(V(-0.3, -0.3, 0), V(0.25, 0.25, 0), 0.32, col);
        k.box(0.6, 0.3, 0.34, col, { x: 0.45, y: 0.35 });
        k.box(0.42, 0.1, 0.3, shade(col, 0.8), { x: 0.52, y: 0.15, rz: -0.2 });
        for (const sd of [-1, 1]) {
          k.sphere(0.06, dragon ? '#ffe86a' : '#ff5a3a', { x: 0.55, y: 0.45, z: sd * 0.16 }, 6, 5, true);
          k.cone(0.06, 0.4, dragon ? '#f2c14e' : '#e8e2c8', { x: 0.2, y: 0.62, z: sd * 0.12, rz: 0.6 }, 6);
        }
        for (let i = 0; i < 4; i++) k.cone(0.07, 0.22, dragon ? '#f2c14e' : '#e0f27a', { x: 0.1 - i * 0.18, y: 0.42 - i * 0.18, rz: 0.5 }, 5);
        break;
      }
      default:
        k.cyl(0.12, 0.12, 0.5, C.woodDark, { x: 0.15, rz: -0.6 }, 8);
        k.sphere(0.14, '#c9a227', { x: 0.32, y: 0.22 }, 8, 6);
    }
  });
}

// ------------------------------------------------------------------ the ship
export function buildShip(look: ShipLook): ShipModel {
  const tier = Math.max(1, Math.min(HULLS.length, look.hull));
  const { length: L, width: W, depth: H } = HULLS[tier - 1];
  const paint = STYLE_BY_ID[look.paint]?.color ?? '#3f7fbf';
  const trim = STYLE_BY_ID[look.trim]?.color ?? '#f2efe6';
  const freeboard = H * 0.45;
  const k = new Kit();
  const group = new THREE.Group();
  const spin: THREE.Object3D[] = [];
  const flags: ShipModel['flags'] = [];
  const smoke: THREE.Vector3[] = [];
  const obstacles: DeckBox[] = [];
  const block = (x0: number, x1: number, z0: number, z1: number) => obstacles.push({ x0, x1, z0, z1 });
  const post = (x: number, r = 0.2) => block(x - r, x + r, -r, r);
  const addSail = (c: THREE.Vector3[], belly: THREE.Vector3) => group.add(sail(c, belly, look.sail));
  let flagAt = V(0, 0, 0);
  let helmX = -L * 0.3;
  let sonarAt = V(-L * 0.4, DECK, 0);
  // where funnels go (on a cabin roof when there is one) and where the hold hatch sits
  let funnelAt = { x: 0, y: DECK, onDeck: true };
  let hatchX = 0;

  buildHull(k, L, W, H, paint, trim, freeboard);
  const hw = (x: number) => hullHalf(L, W, x);
  const bow = V(L / 2 - 0.15, DECK + 0.5, 0);

  if (tier === 1) {
    // Sloop: one mast, a boomed mainsail and a jib, an open cockpit aft
    const mx = L * 0.12, h = 7.2;
    mast(k, mx, h);
    post(mx);
    const boomEnd = -L * 0.34;
    k.cyl(0.06, 0.06, mx - boomEnd, WOOD, { x: (mx + boomEnd) / 2, y: DECK + 1.3, rz: Math.PI / 2 }, 6);
    addSail([V(mx - 0.12, DECK + 1.38, 0), V(boomEnd, DECK + 1.38, 0), V(mx - 0.12, DECK + h - 0.3, 0), V(mx - 0.12, DECK + h - 0.3, 0)], V(0, 0, -0.45));
    addSail([V(bow.x - 0.3, DECK + 0.8, 0), V(mx + 0.35, DECK + 1.1, 0), V(mx + 0.08, DECK + h - 0.6, 0), V(mx + 0.08, DECK + h - 0.6, 0)], V(0, 0, -0.3));
    rig(k, V(mx, DECK + h, 0), V(bow.x, DECK + 0.6, 0));
    for (const s of [-1, 1]) rig(k, V(mx, DECK + h * 0.85, 0), V(mx - 0.4, DECK + 0.6, s * (hw(mx) - 0.1)));
    helmX = -L * 0.24;
    k.box(0.6, 0.45, 0.5, '#4aa3c7', { x: L * 0.28, y: DECK + 0.22, z: 0.35 }); // the cooler
    block(L * 0.28 - 0.3, L * 0.28 + 0.3, 0.1, 0.6);
    flagAt = V(mx, DECK + h + 0.45, 0);
    sonarAt = V(-L * 0.42, DECK + 0.62, 0);
    hatchX = -L * 0.05;
  } else if (tier === 2) {
    // Fishing cutter: wheelhouse amidships, a foremast with a gaff sail, a working stern
    const x0 = -L * 0.16, x1 = L * 0.1, cw = W * 0.2;
    cabin(k, x0, x1, cw, 2.0, shade(paint, 1.3), trim);
    block(x0, x1, -cw, cw);
    const mx = L * 0.3, h = 6.4;
    mast(k, mx, h);
    post(mx);
    addSail([V(mx - 0.12, DECK + 1.3, 0), V(mx - 2.3, DECK + 1.3, 0), V(mx - 2.0, DECK + h * 0.78, 0), V(mx - 0.12, DECK + h - 0.3, 0)], V(0, 0, -0.35));
    addSail([V(bow.x - 0.2, DECK + 0.8, 0), V(mx + 0.4, DECK + 1.1, 0), V(mx + 0.08, DECK + h - 0.5, 0), V(mx + 0.08, DECK + h - 0.5, 0)], V(0, 0, -0.25));
    rig(k, V(mx, DECK + h, 0), V(bow.x, DECK + 0.6, 0));
    rig(k, V(mx, DECK + h, 0), V(x1, DECK + 2.1, 0));
    helmX = -L * 0.24;
    // nets and rod holders aft
    k.add(new THREE.SphereGeometry(0.5, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), '#6e8f5a', { x: -L * 0.4, y: DECK, z: -0.6, sy: 0.5 });
    block(-L * 0.4 - 0.5, -L * 0.4 + 0.5, -1.1, -0.1);
    for (const s of [-1, 1]) for (const dx of [0, 0.6]) k.beam(V(-L * 0.36 + dx, DECK + 0.6, s * (hw(-L * 0.36) - 0.2)), V(-L * 0.42 + dx, DECK + 2.4, s * (hw(-L * 0.36) + 0.3)), 0.04, '#caa36a');
    flagAt = V(mx, DECK + h + 0.45, 0);
    sonarAt = V((x0 + x1) / 2 + 0.3, DECK + 2.1, 0);
    funnelAt = { x: x0 + 0.4, y: DECK + 2.1, onDeck: false };
    hatchX = L * 0.17;
    lantern(k, -L / 2 + 0.45, DECK, 0.6);
  } else if (tier === 3) {
    // Schooner: two gaff-rigged masts, a bowsprit, a low cabin trunk aft
    const fx = L * 0.22, mx = -L * 0.06, hf = 8.5, hm = 9.8;
    for (const [x, h] of [[fx, hf], [mx, hm]] as const) {
      mast(k, x, h, 0.17);
      post(x);
      addSail([V(x - 0.14, DECK + 1.4, 0), V(x - 2.9, DECK + 1.4, 0), V(x - 2.5, DECK + h * 0.74, 0), V(x - 0.14, DECK + h * 0.9, 0)], V(0, 0, -0.5));
      k.cyl(0.06, 0.06, 2.8, WOOD, { x: x - 1.5, y: DECK + 1.35, rz: Math.PI / 2 }, 6);
      for (const s of [-1, 1]) rig(k, V(x, DECK + h * 0.88, 0), V(x - 0.3, DECK + 0.62, s * (hw(x) - 0.1)));
    }
    k.beam(V(L / 2 - 0.3, DECK + 0.5, 0), V(L / 2 + 1.7, DECK + 0.9, 0), 0.14, WOOD); // bowsprit
    addSail([V(L / 2 + 1.5, DECK + 0.95, 0), V(fx + 0.5, DECK + 1.2, 0), V(fx + 0.1, DECK + hf - 0.6, 0), V(fx + 0.1, DECK + hf - 0.6, 0)], V(0, 0, -0.4));
    rig(k, V(fx, DECK + hf, 0), V(L / 2 + 1.7, DECK + 0.9, 0));
    rig(k, V(fx, DECK + hf, 0), V(mx, DECK + hm * 0.85, 0));
    const c0 = -L * 0.42, c1 = -L * 0.25, cw = W * 0.24;
    k.box(c1 - c0, 0.55, cw * 2, shade(paint, 1.3), { x: (c0 + c1) / 2, y: DECK + 0.27 });
    k.box(c1 - c0 + 0.12, 0.08, cw * 2 + 0.12, trim, { x: (c0 + c1) / 2, y: DECK + 0.58 });
    k.box(0.6, 0.2, 0.6, C.glass, { x: (c0 + c1) / 2, y: DECK + 0.7 });
    block(c0, c1, -cw, cw);
    helmX = -L * 0.16;
    flagAt = V(mx, DECK + hm + 0.45, 0);
    sonarAt = V(c0 + 0.35, DECK + 0.62, 0);
    funnelAt = { x: (c0 + c1) / 2 + 0.3, y: DECK + 0.62, onDeck: false };
    hatchX = L * 0.07;
    lantern(k, -L / 2 + 0.45, DECK, 0.7);
    lantern(k, -L / 2 + 0.45, DECK, -0.7);
  } else if (tier === 4) {
    // Expedition trawler: a two-storey bridge, crow's nest mast and a crane aft
    const x0 = -L * 0.12, x1 = L * 0.16, cw = W * 0.19;
    cabin(k, x0, x1, cw, 2.1, shade(paint, 1.35), trim);
    cabin(k, x0 + 0.4, x1 - 0.5, cw * 0.85, 1.4, '#f2efe6', trim, DECK + 2.2);
    block(x0, x1, -cw, cw);
    k.cyl(0.04, 0.04, 1.6, C.metal, { x: x0 + 1, y: DECK + 4.4 }, 5);
    k.sphere(0.25, '#f2efe6', { x: x1 - 0.8, y: DECK + 3.85 }, 8, 6);
    k.box(0.22, 0.22, 0.3, '#ffe9a8', { x: x1 - 0.5, y: DECK + 3.8 }, true); // searchlight
    const mx = -L * 0.3, h = 8.2;
    mast(k, mx, h, 0.16);
    post(mx);
    k.cyl(0.55, 0.45, 0.6, WOOD, { x: mx, y: DECK + h * 0.78 }, 12); // crow's nest
    addSail([V(mx - 0.12, DECK + 1.4, 0), V(-L * 0.47, DECK + 1.4, 0), V(-L * 0.45, DECK + h * 0.62, 0), V(mx - 0.12, DECK + h * 0.72, 0)], V(0, 0, -0.35));
    rig(k, V(mx, DECK + h, 0), V(x0, DECK + 3.6, 0));
    for (const s of [-1, 1]) rig(k, V(mx, DECK + h * 0.9, 0), V(mx + 0.3, DECK + 0.62, s * (hw(mx) - 0.1)));
    // deck crane on the port quarter
    k.cyl(0.18, 0.22, 1.6, '#e8b84a', { x: -L * 0.4, y: DECK + 0.8, z: -1.1 }, 10);
    k.beam(V(-L * 0.4, DECK + 1.6, -1.1), V(-L * 0.4 - 0.4, DECK + 3.2, 0.6), 0.14, '#e8b84a');
    k.beam(V(-L * 0.4 - 0.4, DECK + 3.2, 0.6), V(-L * 0.4 - 0.4, DECK + 1.6, 0.6), 0.02, C.dark);
    block(-L * 0.4 - 0.3, -L * 0.4 + 0.3, -1.4, -0.8);
    helmX = x0 - 0.4;
    flagAt = V(mx, DECK + h + 0.45, 0);
    sonarAt = V((x0 + x1) / 2 - 0.4, DECK + 3.7, 0);
    funnelAt = { x: x0 + 0.3, y: DECK + 2.2, onDeck: false };
    hatchX = L * 0.3;
    for (const s of [-1, 1]) lantern(k, -L / 2 + 0.45, DECK, s * 0.9);
  } else {
    // Leviathan galleon: square-rigged fore and main masts, a lateen mizzen, a raised sterncastle
    const masts: [number, number][] = [[L * 0.26, 11], [L * 0.01, 12.5], [-L * 0.19, 9]];
    masts.forEach(([x, h], i) => {
      mast(k, x, h, 0.2);
      post(x, 0.24);
      for (const s of [-1, 1]) {
        rig(k, V(x, DECK + h * 0.9, 0), V(x - 0.4, DECK + 0.62, s * (hw(x) - 0.1)));
        rig(k, V(x, DECK + h * 0.6, 0), V(x - 0.4, DECK + 0.62, s * (hw(x) - 0.1)));
      }
      if (i < 2) {
        // two square sails on yards, bellied forward
        for (const [y0, y1, w] of [[0.3, 0.58, W * 1.05], [0.62, 0.86, W * 0.78]] as const) {
          const a = DECK + h * y0, b = DECK + h * y1;
          k.cyl(0.07, 0.07, w + 0.3, WOOD, { x: x + 0.15, y: b, rx: Math.PI / 2 }, 6);
          addSail([V(x + 0.18, a, -w / 2), V(x + 0.18, a, w / 2), V(x + 0.18, b, w / 2 - 0.1), V(x + 0.18, b, -w / 2 + 0.1)], V(0.55, 0, 0));
        }
      } else {
        addSail([V(x - 0.14, DECK + 1.6, 0), V(x - 3.2, DECK + 1.6, 0), V(x - 0.14, DECK + h * 0.95, 0), V(x - 0.14, DECK + h * 0.95, 0)], V(0, 0, -0.5));
      }
    });
    k.beam(V(L / 2 - 0.3, DECK + 0.5, 0), V(L / 2 + 2.6, DECK + 1.3, 0), 0.18, WOOD);
    addSail([V(L / 2 + 2.4, DECK + 1.3, 0), V(masts[0][0] + 0.8, DECK + 1.4, 0), V(masts[0][0] + 0.2, DECK + masts[0][1] * 0.8, 0), V(masts[0][0] + 0.2, DECK + masts[0][1] * 0.8, 0)], V(0, 0, -0.5));
    rig(k, V(masts[0][0], DECK + masts[0][1], 0), V(L / 2 + 2.6, DECK + 1.3, 0));
    rig(k, V(masts[0][0], DECK + masts[0][1], 0), V(masts[1][0], DECK + masts[1][1] * 0.9, 0));
    // sterncastle: a raised deck with gallery windows and lanterns
    const s1 = -L * 0.33, s0 = -L / 2 + 0.05;
    const sw = hw(s1) - 0.2;
    k.box(s1 - s0, 1.3, sw * 2, shade(paint, 0.85), { x: (s0 + s1) / 2, y: DECK + 0.65 });
    k.box(s1 - s0 + 0.15, 0.08, sw * 2 + 0.15, trim, { x: (s0 + s1) / 2, y: DECK + 1.32 });
    k.box(s1 - s0 - 0.1, 0.06, sw * 2 - 0.1, '#c89f70', { x: (s0 + s1) / 2, y: DECK + 1.38 });
    for (let i = 0; i < 4; i++) k.box(0.03, 0.4, 0.4, '#ffd98a', { x: s0 - 0.02, y: DECK + 0.75, z: -sw + 0.5 + i * ((sw * 2 - 1) / 3) }, true);
    for (const z of [-sw + 0.15, sw - 0.15]) lantern(k, s0 + 0.2, DECK + 1.4, z);
    block(s0 - 1, s1, -W, W);
    // a row of ceremonial cannons each side
    for (const x of [-L * 0.1, L * 0.08, L * 0.18]) {
      for (const s of [-1, 1]) {
        const z = s * (hw(x) - 0.45);
        k.box(0.5, 0.25, 0.4, C.woodDark, { x, y: DECK + 0.15, z });
        k.cyl(0.11, 0.13, 0.9, C.dark, { x, y: DECK + 0.38, z: z + s * 0.4, rx: Math.PI / 2 }, 10);
        block(x - 0.3, x + 0.3, Math.min(z, z + s * 0.6) - 0.25, Math.max(z, z + s * 0.6) + 0.25);
      }
    }
    helmX = s1 + 0.9;
    flagAt = V(masts[1][0], DECK + masts[1][1] + 0.5, 0);
    sonarAt = V(s0 + 0.9, DECK + 1.45, 0);
    funnelAt = { x: -L * 0.09, y: DECK, onDeck: true };
    hatchX = L * 0.13;
    flags.push(flag(look.flag, V(s0 + 0.3, DECK + 3.2, 0), 1.3));
    k.cyl(0.04, 0.04, 2.2, WOOD, { x: s0 + 0.3, y: DECK + 2.4 }, 5);
  }

  // the wheel, and a life ring on the rail
  wheel(k, helmX, trim);
  post(helmX, 0.22);
  lifeRing(k, L * 0.05, 0.4, hw(L * 0.05) + 0.03, 0);
  figurehead(k, look.figure, L / 2 - 0.1, DECK - 0.15, W * 0.32);
  flags.push(flag(look.flag, flagAt, tier >= 4 ? 1.3 : 1));

  // engine: an outboard on the transom, then funnels amidships
  if (look.engine === 1) {
    k.box(0.4, 0.6, 0.45, C.dark, { x: -L / 2 - 0.18, y: 0.1 });
    k.box(0.1, 0.8, 0.1, C.metalDark, { x: -L / 2 - 0.18, y: -0.5 });
    smoke.push(V(-L / 2 - 0.2, 0.5, 0));
  } else if (look.engine >= 2) {
    for (const z of look.engine >= 4 ? [-0.45, 0.45] : [0]) {
      smoke.push(funnel(k, funnelAt.x, funnelAt.y, z, 1.7, trim, shade(paint, 0.7)));
      if (funnelAt.onDeck) block(funnelAt.x - 0.4, funnelAt.x + 0.4, z - 0.4, z + 0.4);
    }
  }
  // hold: a hatch with the cargo it has room for stacked on top
  if (look.hold > 0) {
    k.box(0.8, 0.25, 0.7, C.woodDark, { x: hatchX, y: DECK + 0.12 });
    k.box(0.68, 0.06, 0.58, WOOD, { x: hatchX, y: DECK + 0.27 });
    block(hatchX - 0.4, hatchX + 0.4, -0.35, 0.35);
    const spots: [number, number, number][] = [[-0.16, 0.3, -0.14], [0.16, 0.3, 0.12], [0, 0.66, 0]];
    for (let i = 0; i < Math.min(look.hold, 3); i++) {
      const [dx, y, dz] = spots[i];
      crate(k, hatchX + dx, DECK + y, dz, 0.32, i * 0.4, ['#4aa3c7', '#6e8f5a', '#e0503f'][i]);
    }
  }

  const built = k.build();
  group.add(built);
  for (const f of flags) group.add(f.mesh);
  // sonar: a turning radar arm (and the fish finder's mast)
  if (look.sonar > 0) {
    const d = dish(sonarAt.x, sonarAt.y, sonarAt.z);
    d.scale.setScalar(0.8 + 0.25 * look.sonar);
    group.add(d);
    spin.push(d);
  }
  group.traverse((o) => ((o as THREE.Mesh).isMesh ? ((o.castShadow = true), (o.receiveShadow = true)) : 0));

  // rail spots to fish from, both sides plus the stern, wherever the deck is clear
  const layout: ShipLayout = { L, W, H, freeboard, helm: { x: helmX - 0.6, z: 0 }, obstacles, rails: [] };
  for (let x = -L / 2 + 0.7; x < L / 2 - 1.2; x += 0.8) {
    for (const s of [-1, 1]) {
      const z = s * (shipHalf(layout, x) - 0.12);
      if (deckClear(layout, x, z)) layout.rails.push({ x, z, nx: 0, nz: s });
    }
  }
  if (deckClear(layout, -L / 2 + 0.6, 0)) layout.rails.push({ x: -L / 2 + 0.6, z: 0, nx: -1, nz: 0 });
  return { group, layout, spin, flags, smoke };
}

/** How far out from the centreline you can stand at `x` (inside the bulwark, body width allowed). */
export function shipHalf(l: ShipLayout, x: number) {
  return hullHalf(l.L - 0.3, l.W - 0.3, x) - 0.2;
}

/** Can the player stand at deck point (x, z)? Inside the bulwark and clear of cabins and masts. */
export function deckClear(l: ShipLayout, x: number, z: number) {
  if (Math.abs(z) > shipHalf(l, x)) return false;
  const r = 0.16;
  return !l.obstacles.some((b) => x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r);
}
