// Unified mouse/touch input: tap, press/release, one-finger pan, pinch or wheel zoom.

export interface InputHandlers {
  tap?(x: number, y: number): void;
  down?(x: number, y: number): void;
  up?(): void;
  pan?(dx: number, dy: number): void;
  zoom?(factor: number): void;
}

export class Input {
  private pts = new Map<number, { x: number; y: number; sx: number; sy: number; t: number }>();
  private dragging = false;
  private pinchDist = 0;

  constructor(el: HTMLElement, private h: InputHandlers) {
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() });
      if (this.pts.size === 1) {
        this.dragging = false;
        this.h.down?.(e.clientX, e.clientY);
      } else if (this.pts.size === 2) {
        this.dragging = true;
        this.pinchDist = this.spread();
      }
    });
    el.addEventListener('pointermove', (e) => {
      const p = this.pts.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.pts.size === 2) {
        const d = this.spread();
        if (this.pinchDist > 0 && d > 0) this.h.zoom?.(this.pinchDist / d);
        this.pinchDist = d;
        return;
      }
      if (!this.dragging && Math.hypot(p.x - p.sx, p.y - p.sy) > 10) this.dragging = true;
      if (this.dragging) this.h.pan?.(dx, dy);
    });
    const end = (e: PointerEvent) => {
      const p = this.pts.get(e.pointerId);
      if (!p) return;
      this.pts.delete(e.pointerId);
      if (this.pts.size === 0) {
        this.h.up?.();
        if (!this.dragging && performance.now() - p.t < 450) this.h.tap?.(e.clientX, e.clientY);
      }
      this.pinchDist = 0;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.h.zoom?.(Math.exp(e.deltaY * 0.0012));
    }, { passive: false });
  }

  private spread() {
    const [a, b] = [...this.pts.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }
}
