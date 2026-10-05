// Anime-style procedural avatar: sculpted lathe profiles instead of boxes, a jinbei shell, a painted
// anime face, curved tapered hair clumps, soft cel shading and ink outlines. Every character on the
// base is built here from a Look (data/residents.ts): colours, how far the top opens, hair style,
// face and the prop they carry. (A hand-made VRM avatar can replace the player's at runtime.)

import * as THREE from 'three';
import { Kit } from '../world/Kit';
import { mulberry32, smoothstep } from '../util/math';
import { shade } from '../world/Kit';
import { Face, Look, WANDERER } from '../data/residents';
import { chestTexture, jinbeiTexture, shortsTexture } from './paint';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const PAL = {
  skin: '#d9a47c',
  skinShade: '#c28a64',
  red: '#b8322a',
  trim: '#efe3c8',
  navy: '#26324d',
  navyDark: '#1a2338',
  sash: '#3a6aa0',
  hair: '#1c1718',
  ink: '#1a1a22',
  wood: '#a77b4f',
  sheath: '#5e1c1c',
  gold: '#c9a24a',
};

// ---------------------------------------------------------------- materials
function toonRamp() {
  // four soft bands, linearly filtered so the terminator stays smooth (anime, not posterized)
  const d = new Uint8Array([100, 100, 100, 255, 158, 158, 158, 255, 222, 222, 222, 255, 255, 255, 255, 255]);
  const t = new THREE.DataTexture(d, 4, 1, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
const RAMP = toonRamp();
/** Warm fresnel rim light so the silhouette pops against the water on small screens. */
function withRim<T extends THREE.Material>(m: T): T {
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <opaque_fragment>',
      `{ float fr = 1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
         outgoingLight += vec3(1.0, 0.93, 0.82) * smoothstep(0.55, 0.95, fr) * 0.3; }
       #include <opaque_fragment>`,
    );
  };
  return m;
}
export const TOON = withRim(new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: RAMP, side: THREE.DoubleSide }));
const toonTex = (map: THREE.Texture) => withRim(new THREE.MeshToonMaterial({ map, gradientMap: RAMP, side: THREE.DoubleSide }));

// ---------------------------------------------------------------- geometry helpers
/** Flip a geometry so its normals point away from the vertical axis through `c` (lathe/shell winding varies). */
function orientOutward(g: THREE.BufferGeometry, c = V(0, 0, 0)) {
  g.computeVertexNormals();
  const p = g.attributes.position, n = g.attributes.normal;
  let s = 0;
  for (let i = 0; i < p.count; i += 7) s += (p.getX(i) - c.x) * n.getX(i) + (p.getZ(i) - c.z) * n.getZ(i);
  if (s < 0 && g.index) {
    const idx = g.index.array as Uint16Array | Uint32Array;
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    g.index.needsUpdate = true;
    g.computeVertexNormals();
  }
  return g;
}

/** Revolve a [radius, y] profile (listed bottom → top) into a smooth body part. */
function lathe(pts: [number, number][], seg = 18) {
  const curve = new THREE.SplineCurve(pts.map(([r, y]) => new THREE.Vector2(r, y)));
  return orientOutward(new THREE.LatheGeometry(curve.getSpacedPoints(Math.max(8, pts.length * 2 + 2)), seg));
}

/** Lathe with u = 0.5 at the front (+z) and v = normalized height, for painted textures. */
function latheUV(pts: [number, number][], seg = 28) {
  const curve = new THREE.SplineCurve(pts.map(([r, y]) => new THREE.Vector2(r, y)));
  const g = new THREE.LatheGeometry(curve.getSpacedPoints(18), seg, -Math.PI, Math.PI * 2);
  const p = g.attributes.position, uv = g.attributes.uv as THREE.BufferAttribute;
  const y0 = Math.min(...pts.map((q) => q[1])), y1 = Math.max(...pts.map((q) => q[1]));
  for (let i = 0; i < p.count; i++) uv.setY(i, (p.getY(i) - y0) / (y1 - y0));
  return orientOutward(g);
}

/** A textured toon mesh, positioned and optionally flattened in z. */
function inked(geo: THREE.BufferGeometry, mat: THREE.Material, t: { x?: number; y?: number; z?: number; sz?: number } = {}) {
  const g = new THREE.Group();
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = m.receiveShadow = true;
  g.add(m);
  g.position.set(t.x ?? 0, t.y ?? 0, t.z ?? 0);
  g.scale.z = t.sz ?? 1;
  return g;
}

/** Tapered, optionally flattened tube along a curve — hair clumps, sash tails, trims. */
function strand(points: THREE.Vector3[], r0: number, opts: { flat?: number; taper?: boolean; segs?: number; radial?: number } = {}) {
  const segs = opts.segs ?? 10, radial = opts.radial ?? 7, flat = opts.flat ?? 1, taper = opts.taper ?? true;
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(segs, false);
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const p = curve.getPointAt(t);
    const r = taper ? r0 * Math.pow(1 - t, 0.85) + 0.0015 : r0;
    for (let k = 0; k < radial; k++) {
      const a = (k / radial) * Math.PI * 2;
      const o = frames.normals[i].clone().multiplyScalar(Math.cos(a) * r).addScaledVector(frames.binormals[i], Math.sin(a) * r * flat);
      pos.push(p.x + o.x, p.y + o.y, p.z + o.z);
    }
  }
  for (let i = 0; i < segs; i++)
    for (let k = 0; k < radial; k++) {
      const a = i * radial + k, b = i * radial + ((k + 1) % radial), c = a + radial, d = b + radial;
      idx.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Open-front garment shell: radius profile rx(v), depth ratio, and a front gap (V-neck) per height. */
function shell(y0: number, y1: number, rx: (v: number) => number, depth: number, gap: (v: number) => number, slices = 36, stacks = 14) {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= stacks; j++) {
    const v = j / stacks, y = y0 + (y1 - y0) * v, g = gap(v), r = rx(v);
    for (let i = 0; i <= slices; i++) {
      const th = g / 2 + (i / slices) * (Math.PI * 2 - g);
      pos.push(Math.sin(th) * r, y, Math.cos(th) * r * depth);
    }
  }
  const w = slices + 1;
  for (let j = 0; j < stacks; j++)
    for (let i = 0; i < slices; i++) {
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  const uv: number[] = [];
  for (let j = 0; j <= stacks; j++) for (let i = 0; i <= slices; i++) uv.push(i / slices, j / stacks);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return orientOutward(g);
}

/** Anime head shape: narrower jaw, chin pulled down and forward, slightly tall cranium. */
function deformHead(g: THREE.BufferGeometry, r: number) {
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const ny = y / r;
    if (ny < 0) {
      const k = Math.pow(-ny, 1.3);
      x *= 1 - 0.3 * k;
      z *= 1 - 0.12 * k;
      if (z > 0) z += 0.012 * k;
      y *= 1 + 0.12 * k;
    } else y *= 1.06;
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

/** Hair cap: a head-shaped shell trimmed to a hairline — high on the forehead, down to the ears, lower at the nape. */
function hairShell(r: number) {
  const g = new THREE.SphereGeometry(r, 48, 32);
  const p = g.attributes.position as THREE.BufferAttribute, idx = g.index!;
  const keep: number[] = [];
  const d = new THREE.Vector3();
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2);
    d.set(p.getX(a) + p.getX(b) + p.getX(c), p.getY(a) + p.getY(b) + p.getY(c), p.getZ(a) + p.getZ(b) + p.getZ(c)).normalize();
    const hairline = d.z > 0 ? THREE.MathUtils.lerp(-0.02, 0.44, d.z) : THREE.MathUtils.lerp(-0.02, -0.62, -d.z);
    if (d.y > hairline) keep.push(a, b, c);
  }
  g.setIndex(keep);
  return deformHead(g, r);
}

/** Painted anime face: sharp eyes, brows and mouth set by the expression (a scowl and a smirk, a
 *  smile, or calm). Cached per expression. */
const faceCache = new Map<Face, THREE.Texture>();
function faceTexture(face: Face = 'scowl') {
  const hit = faceCache.get(face);
  if (hit) return hit;
  const W = 256, H = 256;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const side of [-1, 1]) {
    const cx = W / 2 + side * 0.19 * W, cy = 0.4 * H;
    g.save();
    g.translate(cx, cy);
    g.rotate(side * 0.1);
    g.scale(1.65, 1.65);
    // eye white (almond, sharper at the outer corner)
    g.fillStyle = '#fbf6ee';
    g.beginPath();
    g.moveTo(-side * 0.075 * W, 2);
    g.quadraticCurveTo(0, -0.05 * H, side * 0.08 * W, -4);
    g.quadraticCurveTo(0, 0.045 * H, -side * 0.075 * W, 2);
    g.fill();
    // iris + pupil + highlight, clipped to the eye
    g.save();
    g.clip();
    g.fillStyle = '#5a3322';
    g.beginPath();
    g.ellipse(side * 0.008 * W, 0, 0.033 * W, 0.045 * H, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#1b0f0b';
    g.beginPath();
    g.ellipse(side * 0.008 * W, 0, 0.016 * W, 0.028 * H, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(side * 0.008 * W - 5, -6, 3.2, 0, Math.PI * 2);
    g.fill();
    g.restore();
    // heavy upper lash line with an outer flick, thin lower line
    g.strokeStyle = '#1a1210';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(-side * 0.078 * W, 3);
    g.quadraticCurveTo(0, -0.058 * H, side * 0.09 * W, -7);
    g.lineTo(side * 0.1 * W, -3);
    g.stroke();
    g.lineWidth = 1.8;
    g.beginPath();
    g.moveTo(-side * 0.05 * W, 0.035 * H);
    g.quadraticCurveTo(side * 0.02 * W, 0.05 * H, side * 0.075 * W, 0.01 * H);
    g.stroke();
    g.lineWidth = face === 'scowl' ? 6 : 5;
    g.beginPath();
    if (face === 'scowl') {
      // scowling brow: high at the outside, low toward the nose
      g.moveTo(-side * 0.07 * W, -0.075 * H);
      g.quadraticCurveTo(side * 0.02 * W, -0.11 * H, side * 0.1 * W, -0.12 * H);
    } else {
      // a soft arch, raised a little more for a smile
      const lift = face === 'smile' ? 0.012 * H : 0;
      g.moveTo(-side * 0.07 * W, -0.105 * H - lift);
      g.quadraticCurveTo(side * 0.01 * W, -0.135 * H - lift, side * 0.09 * W, -0.11 * H - lift);
    }
    g.stroke();
    g.restore();
  }
  g.strokeStyle = 'rgba(120,70,45,0.8)';
  g.lineWidth = 2.5;
  g.beginPath();
  g.moveTo(W / 2 + 2, 0.55 * H);
  g.lineTo(W / 2 - 4, 0.61 * H);
  g.lineTo(W / 2 + 3, 0.62 * H);
  g.stroke();
  g.strokeStyle = '#5b2a20';
  g.lineWidth = 3;
  g.beginPath();
  if (face === 'smile') {
    g.moveTo(W / 2 - 0.065 * W, 0.725 * H);
    g.quadraticCurveTo(W / 2, 0.79 * H, W / 2 + 0.065 * W, 0.725 * H);
  } else if (face === 'calm') {
    g.moveTo(W / 2 - 0.04 * W, 0.745 * H);
    g.quadraticCurveTo(W / 2, 0.752 * H, W / 2 + 0.04 * W, 0.745 * H);
  } else {
    g.moveTo(W / 2 - 0.05 * W, 0.745 * H);
    g.quadraticCurveTo(W / 2, 0.755 * H, W / 2 + 0.06 * W, 0.73 * H);
  }
  g.stroke();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  faceCache.set(face, t);
  return t;
}

// ---------------------------------------------------------------- the avatar
export interface Limb { root: THREE.Group; joint: THREE.Group }
export interface AvatarParts { body: THREE.Group; legs: Limb[]; arms: Limb[] }

function kit() {
  const k = new Kit();
  k.ao = 0;
  return k;
}
const built = (k: Kit) => k.build({ material: TOON });

/** The colours one character is built from. */
function palette(look: Look) {
  return {
    ...PAL,
    skin: look.skin,
    skinShade: shade(look.skin, 0.88),
    red: look.top,
    trim: look.trim,
    navy: look.bottoms,
    navyDark: shade(look.bottoms, 0.75),
    sash: look.sash,
    hair: look.hair,
  };
}

type Fabric = { chest: THREE.Material; jinbei: THREE.Material; shortsL: THREE.Material; shortsR: THREE.Material };
const fabricCache = new Map<string, Fabric>();
/** Painted fabric for a look, shared by everyone dressed the same. */
function fabric(look: Look): Fabric {
  const key = [look.skin, look.top, look.trim, look.bottoms].join();
  let f = fabricCache.get(key);
  if (!f) {
    f = {
      chest: toonTex(chestTexture(look.skin)),
      jinbei: toonTex(jinbeiTexture(look.top, look.trim)),
      shortsL: toonTex(shortsTexture(look.bottoms, false)),
      shortsR: toonTex(shortsTexture(look.bottoms, true)),
    };
    fabricCache.set(key, f);
  }
  return f;
}

export function buildAvatar(look: Look = WANDERER.look): AvatarParts {
  const PAL = palette(look);
  const body = new THREE.Group();
  const tex = fabric(look);
  const part = (parent: THREE.Object3D, x: number, y: number, z: number, fill: (k: Kit) => void) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const k = kit();
    fill(k);
    g.add(built(k));
    parent.add(g);
    return g;
  };

  // ---- legs: baggy knee-length shorts, lean calves with ink bands, geta sandals
  const legs: Limb[] = [];
  for (const s of [-1, 1]) {
    const root = part(body, s * 0.095, 0.93, 0, (k) => {
      k.add(new THREE.TorusGeometry(0.13, 0.012, 6, 24), PAL.navyDark, { y: -0.46, rx: Math.PI / 2 });
    });
    root.add(inked(latheUV([[0.128, -0.47], [0.14, -0.4], [0.135, -0.2], [0.118, -0.05], [0.1, 0.06]], 32), s > 0 ? tex.shortsR : tex.shortsL));
    const joint = part(root, 0, -0.45, 0, (k) => {
      k.add(lathe([[0.0, -0.42], [0.034, -0.41], [0.04, -0.33], [0.055, -0.18], [0.06, -0.1], [0.052, 0.0], [0.0, 0.03]]), PAL.skin);
      k.add(new THREE.SphereGeometry(0.036, 14, 10), PAL.skin, { y: -0.02, z: 0.03, sy: 1.2, sz: 0.75 }); // kneecap
      k.add(new THREE.SphereGeometry(0.03, 12, 8), PAL.skinShade, { y: -0.14, z: -0.025, sy: 1.8 }); // calf bulge
      if (look.ink) for (const y of [-0.33, -0.355]) k.add(new THREE.TorusGeometry(0.041, 0.007, 5, 20), PAL.ink, { y, rx: Math.PI / 2 });
      k.add(new THREE.SphereGeometry(1, 16, 10), PAL.skin, { y: -0.445, z: 0.045, sx: 0.045, sy: 0.032, sz: 0.105 });
      k.box(0.11, 0.03, 0.25, PAL.wood, { y: -0.485, z: 0.04 });
      for (const z of [-0.03, 0.11]) k.box(0.1, 0.045, 0.03, '#8a6440', { y: -0.52, z });
      k.add(new THREE.TorusGeometry(0.04, 0.008, 5, 12, Math.PI), PAL.red, { y: -0.47, z: 0.1, rx: 0.3 });
    });
    legs.push({ root, joint });
  }

  // ---- torso, head, hair, sword (static relative to the body)
  const k = kit();
  k.add(lathe([[0.155, 0.86], [0.165, 0.92], [0.162, 1.0]]), PAL.navy);
  k.add(lathe([[0.158, 0.99], [0.168, 1.02], [0.168, 1.09], [0.156, 1.11]]), PAL.sash);
  k.add(new THREE.SphereGeometry(0.035, 12, 8), PAL.sash, { x: 0.13, y: 1.05, z: 0.1 });
  for (const s of [-1, 1]) k.add(strand([V(0.13, 1.05, 0.11), V(0.14 + s * 0.02, 0.98, 0.14), V(0.15 + s * 0.04, 0.9, 0.13)], 0.022, { flat: 0.3, taper: false }), PAL.sash);
  // leather tackle pouch on the left hip
  k.with({ x: -0.16, y: 0.98, z: 0.06, ry: -0.9 }, () => {
    k.add(new THREE.CapsuleGeometry(0.045, 0.04, 6, 12), '#7a5234', { sx: 1.1, sz: 0.55 });
    k.add(new THREE.SphereGeometry(0.05, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), '#6a452a', { y: 0.03, sz: 0.62 });
    k.add(new THREE.SphereGeometry(0.009, 8, 6), PAL.gold, { y: 0.03, z: 0.03 });
    k.add(new THREE.TorusGeometry(0.05, 0.006, 5, 16), '#5a3a22', { y: 0.06, rx: Math.PI / 2, sz: 0.6 });
  });
  const torso: [number, number][] = [[0.0, 1.0], [0.14, 1.02], [0.145, 1.12], [0.162, 1.26], [0.168, 1.36], [0.15, 1.44], [0.08, 1.5], [0.0, 1.51]];
  body.add(inked(latheUV(torso), tex.chest, { sz: 0.72 }));
  const profile = (v: number) => {
    const y = 1.02 + v * 0.45;
    for (let i = 1; i < torso.length; i++) if (y <= torso[i][1]) {
      const [r0, y0] = torso[i - 1], [r1, y1] = torso[i];
      return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0) + 0.016;
    }
    return 0.1;
  };
  const gap = (v: number) => 0.06 + 1.45 * look.open * smoothstep(0.12, 1, v);
  body.add(inked(shell(1.02, 1.47, profile, 0.74, gap, 44, 18), tex.jinbei));
  // cream trim running down both edges of the open collar
  for (const side of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    for (let n = 0; n <= 8; n++) {
      const v = 1 - n / 8, th = gap(v) / 2, r = profile(v);
      pts.push(V(side * Math.sin(th) * r, 1.02 + v * 0.45, Math.cos(th) * r * 0.74 + 0.004));
    }
    k.add(strand(pts, 0.013, { flat: 0.5, taper: false, segs: 16 }), PAL.trim);
  }
  for (const s of [-1, 1]) k.add(new THREE.SphereGeometry(0.075, 16, 12), PAL.red, { x: s * 0.165, y: 1.41, sy: 0.85 });
  k.add(lathe([[0.052, 1.44], [0.047, 1.52], [0.05, 1.57]]), PAL.skin);
  // head + ears
  const HR = 0.122, HY = 1.66;
  k.add(deformHead(new THREE.SphereGeometry(HR, 28, 20), HR), PAL.skin, { y: HY, z: 0.005 });
  for (const s of [-1, 1]) k.add(new THREE.SphereGeometry(0.024, 10, 8), PAL.skinShade, { x: s * 0.106, y: HY - 0.005, z: -0.005, sz: 0.6 });
  // hair: the head shape scaled up and trimmed to a hairline (so no scalp pokes through), then soft
  // clumps lying along it — a side-swept fringe in front, flowing down the sides and back
  const HS = HR * 1.09;
  const style = look.hairStyle;
  if (style !== 'none') k.add(hairShell(HS), PAL.hair, { y: HY, z: 0.005 });
  const onHead = (yaw: number, el: number, lift = 0.012) => {
    // same squash as deformHead so clumps hug the jaw/nape instead of flaring out
    const r = HS + lift, k = el < 0 ? Math.pow(-Math.sin(el), 1.3) : 0;
    const x = Math.sin(yaw) * Math.cos(el) * r * (1 - 0.3 * k), z = Math.cos(yaw) * Math.cos(el) * r * (1 - 0.12 * k);
    return V(x, HY + Math.sin(el) * r * (el > 0 ? 1.06 : 1 + 0.12 * k), 0.005 + z);
  };
  const rng = mulberry32(1987);
  if (style === 'wild') for (let n = 0; n < 5; n++) {
    const yaw = -0.62 + n * 0.28, sweep = 0.22 + rng() * 0.08;
    // roots start inside the cap so the thick end of each clump doesn't poke up at the crown
    const pts = [onHead(yaw - 0.1, 1.15, -0.02), onHead(yaw, 0.8), onHead(yaw + sweep * 0.6, 0.55, 0.014), onHead(yaw + sweep, 0.4, 0.016)];
    k.add(strand(pts, 0.03 + rng() * 0.008, { flat: 0.55, segs: 8, radial: 6 }), PAL.hair);
  }
  if (style === 'wild' || style === 'long') for (let n = 0; n < 16; n++) {
    const yaw = Math.PI * 0.56 + (n / 15) * Math.PI * 0.88 + (rng() - 0.5) * 0.1; // sides and back
    const endEl = -0.05 - 0.5 * Math.max(0, -Math.cos(yaw)) - rng() * 0.06;
    const pts = [onHead(yaw, 1.05, -0.02), onHead(yaw, 0.7), onHead(yaw, 0.25), onHead(yaw, endEl, 0.008)];
    if (style === 'long') {
      // carried on past the nape, down to the shoulders
      const end = pts[3];
      pts.push(V(end.x * 1.12, end.y - 0.16, end.z * 1.12 - 0.015));
    }
    k.add(strand(pts, 0.03 + rng() * 0.008, { flat: 0.55, segs: 8, radial: 6 }), PAL.hair);
  }
  if (style === 'long' || style === 'bun' || style === 'short') {
    // a neat fringe swept to one side
    for (let n = 0; n < 4; n++) {
      const yaw = -0.45 + n * 0.3;
      const pts = [onHead(yaw - 0.05, 1.1, -0.02), onHead(yaw, 0.85), onHead(yaw + 0.18, 0.62, 0.012)];
      k.add(strand(pts, 0.026, { flat: 0.5, segs: 6, radial: 6 }), PAL.hair);
    }
  }
  if (style === 'bun') k.add(new THREE.SphereGeometry(0.06, 14, 10), PAL.hair, { y: HY + 0.07, z: -0.12, sz: 0.85 });
  // sideburns just in front of the ears
  if (style !== 'none') for (const s of [-1, 1]) k.add(strand([onHead(s * 1.2, 0.3), onHead(s * 1.22, 0.05), onHead(s * 1.25, -0.2, 0.004)], 0.016, { flat: 0.5 }), PAL.hair);
  carry(k, look, PAL);
  // sword across the back
  if (look.prop === 'sword') k.with({ y: 1.22, z: -0.19, rz: 0.85 }, () => {
    k.cyl(0.028, 0.026, 0.78, PAL.sheath, { y: -0.18 }, 14);
    k.cyl(0.03, 0.03, 0.04, PAL.gold, { y: -0.56 }, 14);
    k.cyl(0.058, 0.058, 0.018, PAL.gold, { y: 0.22 }, 18);
    k.cyl(0.021, 0.021, 0.24, PAL.ink, { y: 0.35 }, 10);
    for (let i = 0; i < 4; i++) k.add(new THREE.TorusGeometry(0.022, 0.006, 4, 10), PAL.trim, { y: 0.26 + i * 0.05, rx: Math.PI / 2 + 0.4 });
  });
  body.add(built(k));

  // painted face, conformed to the same head shape
  const face = deformHead(new THREE.SphereGeometry(HR * 1.012, 32, 20, Math.PI / 2 - 0.78, 1.56, 1.12, 1.08), HR * 1.012);
  const faceMesh = new THREE.Mesh(face, new THREE.MeshBasicMaterial({ map: faceTexture(look.face), transparent: true, alphaTest: 0.4, depthWrite: false }));
  faceMesh.position.set(0, HY, 0.005);
  faceMesh.renderOrder = 1;
  body.add(faceMesh);

  // ---- arms: flared red sleeves with cream trim, lean arms, ink bands, hands
  const arms: Limb[] = [];
  for (const s of [-1, 1]) {
    const root = part(body, s * 0.205, 1.42, 0, (k) => {
      k.add(lathe([[0.098, -0.21], [0.1, -0.19], [0.09, -0.08], [0.075, 0.0], [0.05, 0.04]]), PAL.red);
      k.add(new THREE.TorusGeometry(0.097, 0.012, 6, 22), PAL.trim, { y: -0.2, rx: Math.PI / 2 });
      k.add(lathe([[0.0, -0.3], [0.036, -0.29], [0.042, -0.22], [0.05, -0.12], [0.05, -0.04], [0.0, 0.0]]), PAL.skin);
    });
    root.rotation.z = s * 0.12;
    const joint = part(root, 0, -0.29, 0, (k) => {
      k.add(lathe([[0.0, -0.25], [0.028, -0.24], [0.032, -0.2], [0.044, -0.08], [0.04, 0.0], [0.0, 0.02]]), PAL.skin);
      k.add(new THREE.SphereGeometry(0.034, 12, 8), PAL.skinShade, { y: 0.0, z: -0.02 }); // elbow
      if (look.ink) for (const y of [-0.19, -0.215]) k.add(new THREE.TorusGeometry(0.034, 0.006, 5, 18), PAL.ink, { y, rx: Math.PI / 2 });
      // gripping fist: palm, a row of knuckles, thumb wrapped over
      k.add(new THREE.SphereGeometry(1, 16, 12), PAL.skin, { y: -0.285, sx: 0.036, sy: 0.046, sz: 0.034 });
      for (let f = 0; f < 4; f++) k.add(new THREE.SphereGeometry(0.0125, 8, 6), PAL.skin, { x: -0.018 + f * 0.012, y: -0.31 + Math.abs(f - 1.5) * 0.003, z: 0.022 });
      k.add(new THREE.CapsuleGeometry(0.011, 0.03, 4, 8), PAL.skin, { x: -s * 0.022, y: -0.29, z: 0.028, rz: -s * 1.2 });
    });
    arms.push({ root, joint });
  }
  body.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) (m.castShadow = true), (m.receiveShadow = true);
  });
  return { body, legs, arms };
}

/** What each resident carries: an apron, a satchel, a fish basket, a radio pack, an air tank, a rake,
 *  an oar or a paper lantern (the Wanderer's sword is built with the body). */
function carry(k: Kit, look: Look, P: ReturnType<typeof palette>) {
  switch (look.prop) {
    case 'apron':
      // a bib apron over the front, tied at the neck and waist
      k.add(new THREE.CylinderGeometry(0.17, 0.2, 0.62, 18, 1, true, -0.95, 1.9), '#f2efe6', { y: 1.09, sz: 0.78 });
      k.add(new THREE.CylinderGeometry(0.165, 0.17, 0.2, 18, 1, true, -0.55, 1.1), '#f2efe6', { y: 1.36, sz: 0.8 });
      for (const s of [-1, 1]) k.add(strand([V(s * 0.06, 1.46, 0.12), V(s * 0.05, 1.55, 0.04), V(0, 1.56, -0.04)], 0.008, { taper: false }), '#d8d2c4');
      break;
    case 'satchel':
      k.add(strand([V(0.15, 1.42, 0.09), V(0.0, 1.22, 0.15), V(-0.16, 1.0, 0.1)], 0.014, { taper: false, flat: 0.4 }), '#6a452a');
      k.box(0.2, 0.16, 0.07, '#7a5234', { x: -0.19, y: 0.95, z: 0.06, ry: -0.6 });
      break;
    case 'basket':
      // a wicker creel on the back, its strap across the chest
      k.cyl(0.13, 0.1, 0.26, '#c49a5a', { y: 1.14, z: -0.22 }, 12);
      k.cyl(0.135, 0.135, 0.03, '#8a6a3a', { y: 1.27, z: -0.22 }, 12);
      k.add(strand([V(0.13, 1.42, 0.08), V(-0.02, 1.25, 0.14), V(-0.15, 1.08, 0.04)], 0.012, { taper: false }), '#8a6a3a');
      break;
    case 'radio':
      k.box(0.26, 0.32, 0.14, '#5a6467', { y: 1.22, z: -0.24 });
      k.box(0.18, 0.06, 0.02, '#ffd27a', { y: 1.28, z: -0.315 }, true);
      k.cyl(0.006, 0.008, 0.55, '#2b3033', { x: 0.08, y: 1.62, z: -0.25 }, 5);
      k.add(new THREE.SphereGeometry(0.018, 8, 6), '#ff5a4a', { x: 0.08, y: 1.9, z: -0.25 }, true);
      break;
    case 'tank':
      k.capsule(0.07, 0.32, '#f2c14e', { y: 1.18, z: -0.23 });
      k.cyl(0.02, 0.02, 0.06, '#5a6467', { y: 1.44, z: -0.23 }, 8);
      break;
    case 'rake':
      k.with({ y: 1.15, z: -0.2, rz: -0.5 }, () => {
        k.cyl(0.014, 0.014, 1.0, '#a77b4f', {}, 6);
        k.box(0.22, 0.03, 0.03, '#5a6467', { y: 0.5 });
        for (let i = 0; i < 5; i++) k.box(0.012, 0.06, 0.012, '#5a6467', { x: -0.09 + i * 0.045, y: 0.54 });
      });
      break;
    case 'oar':
      k.with({ y: 1.18, z: -0.21, rz: 0.55 }, () => {
        k.cyl(0.016, 0.016, 1.1, '#c49a5a', {}, 6);
        k.box(0.1, 0.3, 0.02, P.trim, { y: -0.62 });
      });
      break;
    case 'lantern':
      k.cyl(0.006, 0.006, 0.1, P.ink, { x: -0.2, y: 0.96, z: 0.06 }, 4);
      k.add(new THREE.SphereGeometry(0.06, 12, 10), '#e8483a', { x: -0.2, y: 0.86, z: 0.06, sy: 1.15 }, true);
      break;
  }
}

/** Toon hat: woven bamboo texture, green rim, knot. */
export function buildHat(map: THREE.Texture) {
  const hat = new THREE.Group();
  const matOf = (o: THREE.MeshToonMaterialParameters) => new THREE.MeshToonMaterial({ gradientMap: RAMP, ...o });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.46, 64, 1, true), matOf({ map, side: THREE.DoubleSide }));
  cone.position.y = 2.06;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.022, 10, 72), matOf({ color: '#b5b85a' }));
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 1.83;
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 10), matOf({ color: '#b39a5f' }));
  knot.position.y = 2.3;
  hat.add(cone, rim, knot);
  cone.castShadow = rim.castShadow = true;
  return hat;
}
