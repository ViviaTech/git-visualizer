/**
 * Pan and zoom, like a chart with two axes.
 *
 * - `k` is the overall zoom (mouse wheel over the map, +/- buttons).
 * - `stretch` scales time only (dragging or scrolling on the timeline).
 * - Lanes never get closer than a few pixels, so zoomed far out you still see
 *   separate branches (`MIN_KY`).
 */

export interface View {
  k: number;
  stretch: number;
  tx: number;
  ty: number;
}

export const MAX_ZOOM = 5;
export const MIN_KY = 0.36;
export const MIN_KX = 0.01;

export const scaleX = (v: View) => v.k * v.stretch;
export const scaleY = (v: View) => Math.max(v.k, MIN_KY);

export class Camera implements View {
  k = 1;
  stretch = 1;
  tx = 0;
  ty = 0;
  private anim: { from: View; to: View; t0: number; ms: number } | null = null;

  get kx(): number {
    return scaleX(this);
  }
  get ky(): number {
    return scaleY(this);
  }

  snapshot(): View {
    return { k: this.k, stretch: this.stretch, tx: this.tx, ty: this.ty };
  }

  set(v: View): void {
    this.anim = null;
    this.k = v.k;
    this.stretch = v.stretch;
    this.tx = v.tx;
    this.ty = v.ty;
  }

  get flying(): boolean {
    return !!this.anim;
  }

  stop(): void {
    this.anim = null;
  }

  fly(to: View, now: number, reducedMotion: boolean): void {
    if (reducedMotion) this.set(to);
    else this.anim = { from: this.snapshot(), to, t0: now, ms: 450 };
  }

  /** Advances a running animation. Returns true while still moving. */
  step(now: number): boolean {
    const a = this.anim;
    if (!a) return false;
    const p = Math.min(1, (now - a.t0) / a.ms);
    const e = 1 - Math.pow(1 - p, 3);
    const logLerp = (x: number, y: number) => Math.exp(Math.log(x) + (Math.log(y) - Math.log(x)) * e);
    const lerp = (x: number, y: number) => x + (y - x) * e;
    // Move the world point at the screen origin in a straight line while zooming.
    const wx = lerp(-a.from.tx / scaleX(a.from), -a.to.tx / scaleX(a.to));
    const wy = lerp(-a.from.ty / scaleY(a.from), -a.to.ty / scaleY(a.to));
    this.k = logLerp(a.from.k, a.to.k);
    this.stretch = logLerp(a.from.stretch, a.to.stretch);
    this.tx = -wx * this.kx;
    this.ty = -wy * this.ky;
    if (p >= 1) {
      this.set(a.to);
      return false;
    }
    return true;
  }

  /** Keeps k and the time scale inside sensible bounds. */
  clamp(v: View): View {
    const k = Math.max(0.02, Math.min(MAX_ZOOM, v.k));
    const kx = Math.max(MIN_KX, Math.min(MAX_ZOOM * 2, k * v.stretch));
    return { ...v, k, stretch: kx / k };
  }

  /** A view where world point (x, y) sits at screen point (sx, sy). */
  viewAt(x: number, y: number, k: number, stretch: number, sx: number, sy: number): View {
    const v = this.clamp({ k, stretch, tx: 0, ty: 0 });
    return { ...v, tx: sx - x * scaleX(v), ty: sy - y * scaleY(v) };
  }

  /** Zooms both axes by f, keeping the screen point (px, py) still. */
  zoomedAt(px: number, py: number, f: number): View {
    const wx = (px - this.tx) / this.kx;
    const wy = (py - this.ty) / this.ky;
    const v = this.clamp({ k: this.k * f, stretch: this.stretch, tx: 0, ty: 0 });
    return { ...v, tx: px - wx * scaleX(v), ty: py - wy * scaleY(v) };
  }

  /** Stretches time only by f, keeping screen x = px still. */
  stretchedAt(px: number, f: number): View {
    const wx = (px - this.tx) / this.kx;
    const v = this.clamp({ k: this.k, stretch: this.stretch * f, tx: 0, ty: this.ty });
    return { ...v, tx: px - wx * scaleX(v), ty: this.ty };
  }
}
