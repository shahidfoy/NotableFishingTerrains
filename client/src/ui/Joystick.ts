// On-screen analog stick for steering the ship (and walking its deck) without tapping the water.
// `x` is screen-right and `y` is screen-down, each -1..1, the same convention as the WASD keys, so
// Game can fold it into the same camera-relative maths. Length is the throttle (0..1).

const RADIUS = 46; // px the knob can travel from the centre
const DEAD = 0.12; // ignore tiny wobbles around the centre

export class Joystick {
  readonly el: HTMLElement;
  private knob: HTMLElement;
  private id = -1;
  private cx = 0;
  private cy = 0;
  x = 0;
  y = 0;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'stick';
    this.el.setAttribute('aria-label', 'Steering stick');
    this.el.innerHTML = '<i class="knob"></i>';
    this.knob = this.el.firstElementChild as HTMLElement;
    this.el.addEventListener('pointerdown', (e) => {
      if (this.id !== -1) return;
      e.preventDefault();
      this.id = e.pointerId;
      this.el.setPointerCapture(e.pointerId);
      const r = this.el.getBoundingClientRect();
      this.cx = r.left + r.width / 2;
      this.cy = r.top + r.height / 2;
      this.el.classList.add('held');
      this.move(e);
    });
    this.el.addEventListener('pointermove', (e) => e.pointerId === this.id && this.move(e));
    const end = (e: PointerEvent) => e.pointerId === this.id && this.reset();
    this.el.addEventListener('pointerup', end);
    this.el.addEventListener('pointercancel', end);
    this.el.addEventListener('lostpointercapture', end);
  }

  get active() {
    return this.x !== 0 || this.y !== 0;
  }

  private move(e: PointerEvent) {
    let dx = e.clientX - this.cx, dy = e.clientY - this.cy;
    const d = Math.hypot(dx, dy);
    if (d > RADIUS) (dx = (dx / d) * RADIUS), (dy = (dy / d) * RADIUS);
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const m = Math.hypot(dx, dy) / RADIUS;
    if (m < DEAD) return this.setValue(0, 0);
    // rescale so the speed ramps up from zero just outside the dead zone
    const s = (m - DEAD) / (1 - DEAD) / m;
    this.setValue((dx / RADIUS) * s, (dy / RADIUS) * s);
  }

  private setValue(x: number, y: number) {
    this.x = x;
    this.y = y;
  }

  /** Let go: knob springs back and the stick reads zero. */
  reset() {
    this.id = -1;
    this.x = this.y = 0;
    this.knob.style.transform = '';
    this.el.classList.remove('held');
  }
}
