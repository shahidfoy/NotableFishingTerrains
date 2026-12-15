// Day and night that follow the player's own clock: noon where they are is noon on the sea, and
// when it is dark outside it is dark in the game. The sun's height comes from the local time, the
// date and a rough latitude (the time zone says which hemisphere), so sunrise, sunset and the
// length of the day shift with the seasons too. Everything that sets the mood reads from here:
// sky, fog, the sun (or moon) light and its shadows, the water's tint and glitter, plus stars and
// a moon at night and a warm lantern glow around the player so the deck stays readable. After
// dark the night-shift creatures come out and the water glows around them (Glow.ts).
//
// Testing: add ?hour=21.5 to the URL to pin the clock to that local time.

import * as THREE from 'three';
import { NIGHT } from './Glow';
import { setSeaDeep } from './Underwater';
import type { Water } from './Water';

const DEG = Math.PI / 180;

/** Local time in hours (0-24). A `?hour=` URL parameter overrides the real clock. */
function localHours(d: Date) {
  const pinned = Number(new URLSearchParams(location.search).get('hour'));
  if (Number.isFinite(pinned) && new URLSearchParams(location.search).has('hour')) return ((pinned % 24) + 24) % 24;
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
}

/** A plausible latitude for the player's time zone: just the hemisphere matters for the seasons. */
function guessLatitude() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  const south = /^(Australia|Antarctica)\/|^Pacific\/(Auckland|Chatham|Fiji|Tongatapu|Noumea)|^America\/(Argentina|Sao_Paulo|Santiago|Montevideo|Asuncion|La_Paz|Lima)|^Africa\/(Johannesburg|Maputo|Harare|Lusaka|Windhoek|Gaborone)|^Indian\/(Mauritius|Reunion)/.test(tz);
  const tropics = /^Asia\/(Singapore|Jakarta|Kuala_Lumpur|Manila|Bangkok)|^America\/(Bogota|Caracas|Guayaquil)|^Africa\/(Nairobi|Lagos|Accra|Kampala)/.test(tz);
  return tropics ? 5 : south ? -34 : 38;
}

/** The sun's elevation and its direction in the world (north is -z, east is +x). */
export function sunAt(d: Date, lat = guessLatitude()) {
  const start = new Date(d.getFullYear(), 0, 0);
  const day = (d.getTime() - start.getTime()) / 864e5;
  const decl = -23.44 * DEG * Math.cos(((2 * Math.PI) / 365) * (day + 10));
  // solar noon sits near 12:00 local standard time; daylight saving pushes the clock an hour ahead
  const jan = new Date(d.getFullYear(), 0, 1).getTimezoneOffset(), jul = new Date(d.getFullYear(), 6, 1).getTimezoneOffset();
  const dst = d.getTimezoneOffset() < Math.max(jan, jul) ? 1 : 0;
  const H = (localHours(d) - dst - 12) * 15 * DEG;
  const phi = lat * DEG;
  const el = Math.asin(Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(decl) * Math.cos(phi)) + Math.PI;
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  return { el: el / DEG, dir };
}

/** The look of the world at one sun elevation (degrees); the frame blends between neighbours. */
interface Key { e: number; top: string; mid: string; hor: string; hemiSky: string; hemiGnd: string; hemiI: number; key: string; keyI: number; tint: string; spec: number; stars: number; lamp: number }
const KEYS: Key[] = [
  { e: -18, top: '#060c1d', mid: '#0c1831', hor: '#1a2a48', hemiSky: '#5a6fa3', hemiGnd: '#1a2636', hemiI: 0.9, key: '#a9c0ff', keyI: 0.55, tint: '#33507e', spec: 0.55, stars: 1, lamp: 1 },
  { e: -7, top: '#16234a', mid: '#3d3d6e', hor: '#c87d6b', hemiSky: '#8a86b8', hemiGnd: '#373c50', hemiI: 1.0, key: '#ffb48a', keyI: 0.2, tint: '#6d6d93', spec: 0.3, stars: 0.6, lamp: 0.85 },
  { e: 1, top: '#4a7fb3', mid: '#c4979e', hor: '#ffb27f', hemiSky: '#e3cfc6', hemiGnd: '#8a9b98', hemiI: 1.25, key: '#ffa865', keyI: 1.5, tint: '#d8b9a8', spec: 0.9, stars: 0, lamp: 0.35 },
  { e: 12, top: '#78b4c8', mid: '#b5d5d2', hor: '#ead9c0', hemiSky: '#e6f4f2', hemiGnd: '#9fc2b8', hemiI: 1.45, key: '#ffe0b5', keyI: 2.2, tint: '#f4ece2', spec: 1, stars: 0, lamp: 0 },
  { e: 30, top: '#86c3c8', mid: '#b9dcd8', hor: '#cde6e0', hemiSky: '#e6fbff', hemiGnd: '#9fc9c0', hemiI: 1.6, key: '#fff3dc', keyI: 2.5, tint: '#ffffff', spec: 1, stars: 0, lamp: 0 },
];

const _a = new THREE.Color(), _b = new THREE.Color();
const mixHex = (a: string, b: string, t: number, out = new THREE.Color()) => out.copy(_a.set(a)).lerp(_b.set(b), t);

function discTexture(inner: string, outer: string, glow: number) {
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, inner);
  grad.addColorStop(glow, inner);
  grad.addColorStop(Math.min(1, glow + 0.06), outer);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class DayNight {
  /** Direction toward whatever lights the scene now: the sun by day, the moon by night. */
  lightDir = new THREE.Vector3(-0.6, 1, -0.25).normalize();
  /** How strongly the key light casts shadows (0 at dusk, when the sun is on the horizon). */
  shadowStrength = 1;
  /** 0 by day, 1 at full night. */
  night = 0;
  /** Sky, stars and the moon/sun discs; follows the camera. */
  sky = new THREE.Group();

  private skyCanvas = document.createElement('canvas');
  private skyTex: THREE.CanvasTexture;
  private skyKey = '';
  private stars: THREE.Points;
  private moon: THREE.Sprite;
  private sunDisc: THREE.Sprite;
  private lamp = new THREE.PointLight('#ffb36b', 0, 14, 1.6);
  private clock = 99;
  private state: Key = KEYS[KEYS.length - 1];
  private sunDir = new THREE.Vector3(0, 1, 0);
  private moonDir = new THREE.Vector3(0, 1, 0);
  private tint = new THREE.Color('#ffffff');

  constructor(private scene: THREE.Scene, private hemi: THREE.HemisphereLight, private key: THREE.DirectionalLight, private water: Water) {
    this.skyCanvas.width = 2;
    this.skyCanvas.height = 256;
    this.skyTex = new THREE.CanvasTexture(this.skyCanvas);
    this.skyTex.colorSpace = THREE.SRGBColorSpace;
    scene.background = this.skyTex;

    // stars: a fixed dome of points, fog-free, drawn behind everything
    const n = 900;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const u = Math.random(), v = Math.random() * 0.95 + 0.05;
      const th = u * Math.PI * 2, y = v;
      const r = Math.sqrt(1 - y * y);
      pos.set([Math.cos(th) * r * 700, y * 700, Math.sin(th) * r * 700], i * 3);
      const b = 0.55 + Math.random() * 0.45;
      col.set([b, b, b * (0.9 + Math.random() * 0.2)], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    this.stars.renderOrder = -10;
    this.stars.frustumCulled = false;

    const sprite = (tex: THREE.Texture, size: number) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, fog: false, depthWrite: false, opacity: 0 }));
      s.scale.setScalar(size);
      s.renderOrder = -9;
      return s;
    };
    this.moon = sprite(discTexture('#fbf6e4', 'rgba(200,215,255,0.25)', 0.34), 70);
    this.sunDisc = sprite(discTexture('#fff8e6', 'rgba(255,190,120,0.35)', 0.22), 90);
    this.sky.add(this.stars, this.moon, this.sunDisc);
    scene.add(this.sky);
    // a warm lantern glow that keeps the deck around you readable at night
    this.lamp.castShadow = false;
    scene.add(this.lamp);
    this.refresh();
  }

  /** Recompute the time of day (cheap; done about once a second). */
  private refresh() {
    const now = new Date();
    const { el, dir } = sunAt(now);
    this.sunDir.copy(dir);
    // the moon rides roughly opposite the sun, a little off to the side
    this.moonDir.set(-dir.x * 0.8 + 0.25, Math.max(0.35, -dir.y), -dir.z * 0.8 - 0.2).normalize();
    let i = 0;
    while (i < KEYS.length - 2 && el > KEYS[i + 1].e) i++;
    const a = KEYS[i], b = KEYS[i + 1];
    const t = THREE.MathUtils.clamp((el - a.e) / (b.e - a.e), 0, 1);
    const n = (x: number, y: number) => x + (y - x) * t;
    const h = (x: string, y: string) => '#' + mixHex(x, y, t).getHexString();
    this.state = { e: el, top: h(a.top, b.top), mid: h(a.mid, b.mid), hor: h(a.hor, b.hor), hemiSky: h(a.hemiSky, b.hemiSky), hemiGnd: h(a.hemiGnd, b.hemiGnd), hemiI: n(a.hemiI, b.hemiI), key: h(a.key, b.key), keyI: n(a.keyI, b.keyI), tint: h(a.tint, b.tint), spec: n(a.spec, b.spec), stars: n(a.stars, b.stars), lamp: n(a.lamp, b.lamp) };
    const s = this.state;
    this.night = NIGHT.value = s.lamp;

    // the key light follows the sun while it is up and the moon once it has set; clamp how low it
    // gets so shadows don't stretch across the whole sea at dawn and dusk
    const up = el > -3;
    this.lightDir.copy(up ? this.sunDir : this.moonDir);
    this.lightDir.y = Math.max(this.lightDir.y, 0.32);
    this.lightDir.normalize();
    this.shadowStrength = up ? THREE.MathUtils.smoothstep(el, -3, 8) : THREE.MathUtils.smoothstep(-el, 3, 12) * 0.5;

    this.hemi.color.set(s.hemiSky);
    this.hemi.groundColor.set(s.hemiGnd);
    this.hemi.intensity = s.hemiI;
    this.key.color.set(s.key);
    this.key.intensity = s.keyI * (up ? THREE.MathUtils.smoothstep(el, -3, 4) * 0.85 + 0.15 : THREE.MathUtils.smoothstep(-el, 3, 10));
    (this.scene.fog as THREE.Fog).color.set(s.hor);
    this.tint.set(s.tint);
    this.water.setLight(this.tint, this.lightDir, s.spec);
    setSeaDeep(this.water.deepColor());

    const key = `${s.top}${s.mid}${s.hor}`;
    if (key !== this.skyKey) {
      this.skyKey = key;
      const g = this.skyCanvas.getContext('2d')!;
      const grad = g.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, s.top);
      grad.addColorStop(0.55, s.mid);
      grad.addColorStop(1, s.hor);
      g.fillStyle = grad;
      g.fillRect(0, 0, 2, 256);
      this.skyTex.needsUpdate = true;
    }
  }

  /** Keep the time of day current (about once a second) without touching the sky's position. */
  tick(dt: number) {
    this.clock += dt;
    if (this.clock > 1) {
      this.clock = 0;
      this.refresh();
    }
  }

  /** Sky, sea tint and darkness right now, for scenes of their own like the Aquarium's outside. */
  get look() {
    const s = this.state;
    return { top: s.top, mid: s.mid, hor: s.hor, tint: s.tint, spec: s.spec, night: s.lamp };
  }

  update(dt: number, camera: THREE.Camera, focus: THREE.Vector3, t: number) {
    this.tick(dt);
    const s = this.state;
    this.sky.position.copy(camera.position);
    (this.stars.material as THREE.PointsMaterial).opacity = s.stars * (0.85 + Math.sin(t * 1.3) * 0.08);
    this.stars.visible = s.stars > 0.01;
    this.moon.position.copy(this.moonDir).multiplyScalar(600);
    (this.moon.material as THREE.SpriteMaterial).opacity = Math.min(1, s.stars * 1.4);
    this.moon.visible = s.stars > 0.01;
    this.sunDisc.position.copy(this.sunDir).multiplyScalar(600);
    (this.sunDisc.material as THREE.SpriteMaterial).opacity = THREE.MathUtils.smoothstep(s.e, -2, 3);
    this.sunDisc.visible = s.e > -2;
    this.lamp.position.set(focus.x, focus.y + 2.6, focus.z);
    this.lamp.intensity = s.lamp * 9 * (0.96 + Math.sin(t * 7.3) * 0.02 + Math.sin(t * 3.1) * 0.02);
  }
}
