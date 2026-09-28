// Hand-painted (canvas) textures that give the avatar definition without extra geometry:
// muscle/collarbone shading on the chest, fabric folds + seams + stitching on the clothes.
// All ≤ 512 px so they stay cheap on phones.

import * as THREE from 'three';
import { mulberry32 } from '../util/math';

function canvas(w: number, h: number) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return { cv, g: cv.getContext('2d')! };
}

function toTexture(cv: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Fine fabric grain: tiny light/dark flecks. */
function grain(g: CanvasRenderingContext2D, w: number, h: number, seed: number, amt = 0.06) {
  const rng = mulberry32(seed);
  for (let i = 0; i < (w * h) / 6; i++) {
    g.fillStyle = rng() < 0.5 ? `rgba(0,0,0,${amt * rng()})` : `rgba(255,255,255,${amt * rng()})`;
    g.fillRect(rng() * w, rng() * h, 1.5, 1.5);
  }
}

/** Soft shadow stroke (folds, muscle contours). */
function softLine(g: CanvasRenderingContext2D, pts: [number, number][], width: number, color: string, blur = 3) {
  g.save();
  g.filter = `blur(${blur}px)`;
  g.strokeStyle = color;
  g.lineWidth = width;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    g.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const last = pts[pts.length - 1];
  g.lineTo(last[0], last[1]);
  g.stroke();
  g.restore();
}

/**
 * Bare chest seen through the open jinbei. Lathe UVs: u = 0.5 is the front centre,
 * v runs from the waist (y ≈ 1.0, bottom of canvas) to the neck (y ≈ 1.51, top).
 */
export function chestTexture(skin: string) {
  const S = 512;
  const { cv, g } = canvas(S, S);
  g.fillStyle = skin;
  g.fillRect(0, 0, S, S);
  const Y = (y: number) => (1 - (y - 1.0) / 0.51) * S; // body height → canvas row
  const cx = S / 2;
  const shade = 'rgba(120,62,38,0.55)';
  const light = 'rgba(255,225,200,0.35)';
  // pectorals: lower contours + a light plane above them
  for (const s of [-1, 1]) {
    softLine(g, [[cx + s * 6, Y(1.345)], [cx + s * 30, Y(1.305)], [cx + s * 58, Y(1.3)], [cx + s * 78, Y(1.33)]], 7, shade, 3);
    softLine(g, [[cx + s * 16, Y(1.39)], [cx + s * 50, Y(1.4)]], 12, light, 6);
    // collarbones
    softLine(g, [[cx + s * 10, Y(1.455)], [cx + s * 45, Y(1.47)], [cx + s * 80, Y(1.465)]], 4, shade, 2);
    softLine(g, [[cx + s * 12, Y(1.445)], [cx + s * 70, Y(1.455)]], 5, light, 3);
    // serratus hints along the ribs
    for (let k = 0; k < 3; k++) softLine(g, [[cx + s * (62 + k * 4), Y(1.27 - k * 0.035)], [cx + s * (76 + k * 4), Y(1.25 - k * 0.035)]], 4, shade, 2);
  }
  // sternum + abs
  softLine(g, [[cx, Y(1.44)], [cx, Y(1.33)]], 5, shade, 3);
  softLine(g, [[cx, Y(1.29)], [cx, Y(1.05)]], 4, shade, 2);
  for (const y of [1.25, 1.19, 1.13]) {
    softLine(g, [[cx - 26, Y(y + 0.006)], [cx - 6, Y(y)]], 4, shade, 2);
    softLine(g, [[cx + 6, Y(y)], [cx + 26, Y(y + 0.006)]], 4, shade, 2);
  }
  for (const s of [-1, 1]) softLine(g, [[cx + s * 32, Y(1.27)], [cx + s * 30, Y(1.08)]], 5, shade, 3); // obliques
  grain(g, S, S, 11, 0.025);
  return toTexture(cv);
}

/**
 * Jinbei fabric. Shell UVs: u = 0 / 1 are the two edges of the open front, u = 0.5 the back;
 * v = 0 the hem at the sash, v = 1 the shoulders.
 */
export function jinbeiTexture(base: string, trim: string) {
  const W = 512, H = 256;
  const { cv, g } = canvas(W, H);
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  grain(g, W, H, 3, 0.07);
  const rng = mulberry32(7);
  // vertical drape folds, deeper toward the hem where the sash gathers the cloth
  for (let i = 0; i < 16; i++) {
    const x = rng() * W, len = 60 + rng() * 120;
    softLine(g, [[x, H], [x + (rng() - 0.5) * 12, H - len * 0.5], [x + (rng() - 0.5) * 20, H - len]], 5 + rng() * 6, 'rgba(60,8,6,0.35)', 5);
    softLine(g, [[x + 7, H], [x + 9, H - len * 0.7]], 3, 'rgba(255,170,150,0.18)', 3);
  }
  // horizontal pull creases above the sash
  for (let i = 0; i < 6; i++) {
    const x = rng() * W, y = H - 18 - rng() * 30;
    softLine(g, [[x, y], [x + 30 + rng() * 40, y - 4 + rng() * 8]], 4, 'rgba(60,8,6,0.3)', 3);
  }
  // side seams with stitching, darker hem band, lighter shoulder wear
  g.setLineDash([5, 5]);
  g.strokeStyle = 'rgba(255,220,190,0.45)';
  g.lineWidth = 1.5;
  for (const u of [0.25, 0.75]) {
    softLine(g, [[u * W, 0], [u * W, H]], 3, 'rgba(60,8,6,0.4)', 1);
    g.beginPath();
    g.moveTo(u * W + 4, 0);
    g.lineTo(u * W + 4, H);
    g.stroke();
  }
  g.beginPath();
  g.moveTo(0, H - 8);
  g.lineTo(W, H - 8);
  g.stroke();
  g.setLineDash([]);
  const hem = g.createLinearGradient(0, H - 16, 0, H);
  hem.addColorStop(0, 'rgba(0,0,0,0)');
  hem.addColorStop(1, 'rgba(40,0,0,0.35)');
  g.fillStyle = hem;
  g.fillRect(0, H - 16, W, 16);
  const top = g.createLinearGradient(0, 0, 0, 40);
  top.addColorStop(0, 'rgba(255,200,170,0.18)');
  top.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = top;
  g.fillRect(0, 0, W, 40);
  // a small embroidered mark on the back
  g.strokeStyle = trim;
  g.lineWidth = 3;
  g.beginPath();
  g.arc(W / 2, H * 0.42, 14, 0, Math.PI * 2);
  g.moveTo(W / 2 - 8, H * 0.42);
  g.lineTo(W / 2 + 8, H * 0.42);
  g.stroke();
  return toTexture(cv);
}

/** Baggy shorts: folds, a stitched patch on one leg, frayed hem. */
export function shortsTexture(base: string, patch: boolean) {
  const W = 256, H = 256;
  const { cv, g } = canvas(W, H);
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  grain(g, W, H, patch ? 5 : 9, 0.08);
  const rng = mulberry32(patch ? 21 : 22);
  for (let i = 0; i < 10; i++) {
    const x = rng() * W;
    softLine(g, [[x, 0], [x + (rng() - 0.5) * 30, H * 0.5], [x + (rng() - 0.5) * 40, H]], 5 + rng() * 5, 'rgba(0,0,15,0.35)', 5);
    softLine(g, [[x + 6, H * 0.1], [x + 10, H * 0.7]], 3, 'rgba(160,180,230,0.15)', 3);
  }
  // knee-area creases (bottom of canvas = hem)
  for (let i = 0; i < 5; i++) softLine(g, [[rng() * W, H - 30 - rng() * 30], [rng() * W, H - 25 - rng() * 30]], 3, 'rgba(0,0,15,0.3)', 3);
  if (patch) {
    g.fillStyle = '#34466b';
    g.fillRect(W * 0.42, H * 0.35, 44, 38);
    g.setLineDash([4, 3]);
    g.strokeStyle = 'rgba(230,220,190,0.7)';
    g.lineWidth = 1.5;
    g.strokeRect(W * 0.42 + 3, H * 0.35 + 3, 38, 32);
    g.setLineDash([]);
  }
  g.setLineDash([4, 4]);
  g.strokeStyle = 'rgba(230,220,190,0.4)';
  g.beginPath();
  g.moveTo(0, H - 10);
  g.lineTo(W, H - 10);
  g.stroke();
  g.setLineDash([]);
  return toTexture(cv);
}
