// Pooled effects: soft point particles (splashes, boat wakes, chimney smoke) and expanding
// ripple rings on the water surface.

import * as THREE from 'three';

interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; grow: number; grav: number; drag: number; a: number; r: number; g: number; b: number }

export class Particles {
  points: THREE.Points;
  private pool: P[] = [];
  private pos: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;
  private color: Float32Array;
  private uniforms = { uScale: { value: 400 } };
  private cursor = 0;
  private tmp = new THREE.Color();

  constructor(private max = 900) {
    this.pos = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.color = new Float32Array(max * 3);
    for (let i = 0; i < max; i++) this.pool.push({ x: 0, y: -99, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 0, grow: 0, grav: 0, drag: 0, a: 0, r: 1, g: 1, b: 1 });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.color, 3).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
        uniform float uScale;
        varying float vA; varying vec3 vC;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale / -mv.z;
          vA = aAlpha; vC = aColor;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; varying vec3 vC;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5 || vA <= 0.0) discard;
          gl_FragColor = vec4(vC, vA * smoothstep(0.5, 0.25, d));
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
  }

  setViewport(heightPx: number, fovDeg: number) {
    this.uniforms.uScale.value = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  emit(o: { x: number; y: number; z: number; vx?: number; vy?: number; vz?: number; life?: number; size?: number; grow?: number; grav?: number; drag?: number; alpha?: number; color?: THREE.ColorRepresentation }) {
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;
    p.x = o.x; p.y = o.y; p.z = o.z;
    p.vx = o.vx ?? 0; p.vy = o.vy ?? 0; p.vz = o.vz ?? 0;
    p.max = p.life = o.life ?? 1;
    p.size = o.size ?? 0.3;
    p.grow = o.grow ?? 0;
    p.grav = o.grav ?? 0;
    p.drag = o.drag ?? 0;
    p.a = o.alpha ?? 1;
    this.tmp.set(o.color ?? '#ffffff');
    p.r = this.tmp.r; p.g = this.tmp.g; p.b = this.tmp.b;
  }

  splash(x: number, z: number, n = 14, power = 1) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = (0.6 + Math.random() * 1.4) * power;
      this.emit({ x, y: 0.05, z, vx: Math.cos(a) * s, vy: 2 + Math.random() * 2.5 * power, vz: Math.sin(a) * s, life: 0.5 + Math.random() * 0.4, size: 0.18 + Math.random() * 0.15, grav: 12, drag: 1 });
    }
  }

  update(dt: number) {
    for (let i = 0; i < this.max; i++) {
      const p = this.pool[i];
      if (p.life <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      p.life -= dt;
      const k = Math.max(0, 1 - p.drag * dt);
      p.vx *= k; p.vz *= k;
      p.vy = p.vy * k - p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.grav > 0 && p.y < 0) p.life = 0;
      p.size += p.grow * dt;
      const t = p.life / p.max;
      this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
      this.size[i] = p.size;
      this.alpha[i] = p.life > 0 ? p.a * Math.min(1, t * 2.5) : 0;
      this.color[i * 3] = p.r; this.color[i * 3 + 1] = p.g; this.color[i * 3 + 2] = p.b;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
    g.attributes.aAlpha.needsUpdate = true;
    g.attributes.aColor.needsUpdate = true;
  }
}

interface Ring { mesh: THREE.Mesh; life: number; max: number; from: number; to: number; alpha: number }

export class Ripples {
  group = new THREE.Group();
  private rings: Ring[] = [];
  private i = 0;

  constructor(count = 28) {
    const geo = new THREE.RingGeometry(0.86, 1, 40);
    geo.rotateX(-Math.PI / 2);
    for (let k = 0; k < count; k++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 2;
      this.group.add(mesh);
      this.rings.push({ mesh, life: 0, max: 1, from: 0.2, to: 1, alpha: 0.8 });
    }
  }

  spawn(x: number, z: number, to = 1.4, life = 1.2, alpha = 0.75, from = 0.15) {
    const r = this.rings[this.i];
    this.i = (this.i + 1) % this.rings.length;
    r.mesh.position.set(x, 0.03, z);
    r.mesh.visible = true;
    Object.assign(r, { life, max: life, from, to, alpha });
  }

  update(dt: number) {
    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life -= dt;
      const t = 1 - Math.max(0, r.life) / r.max;
      const s = r.from + (r.to - r.from) * (1 - (1 - t) * (1 - t));
      r.mesh.scale.setScalar(s);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = r.alpha * (1 - t);
      if (r.life <= 0) r.mesh.visible = false;
    }
  }
}
