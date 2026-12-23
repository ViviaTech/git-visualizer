/**
 * Pan and zoom, like a chart with two axes.
 *
 * - `kx` scales time. Zooming is mostly about time: it goes from years on one
 *   screen to a few commits.
 * - `ky` scales the rows. It follows along slowly and stays in a small range,
 *   so names never get too small to read or needlessly far apart.
 */

export interface View {
  kx: number;
  ky: number;
  tx: number;
  ty: number;
}

export const MIN_KX = 0.004;
export const MAX_KX = 8;
export const MIN_KY = 0.42;
export const MAX_KY = 1.7;

const between = (lo: number, x: number, hi: number) => Math.max(lo, Math.min(hi, x));
/** How far apart rows are at a time scale. Zooming out and back in must end where it began, so this has the limits built in. */
const rowsAt = (kx: number) => between(MIN_KY, Math.pow(kx, 0.4), MAX_KY);

export class Camera implements View {
  kx = 1;
  ky = 1;
  tx = 0;
  ty = 0;
  private anim: { from: View; to: View; t0: number; ms: number } | null = null;

  snapshot(): View {
    return { kx: this.kx, ky: this.ky, tx: this.tx, ty: this.ty };
  }

  set(v: View): void {
    this.anim = null;
    this.kx = v.kx;
    this.ky = v.ky;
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
    const p = Math.max(0, Math.min(1, (now - a.t0) / a.ms));
    if (p >= 1) {
      this.set(a.to);
      return false;
    }
    const e = 1 - Math.pow(1 - p, 3);
    const logLerp = (x: number, y: number) => Math.exp(Math.log(x) + (Math.log(y) - Math.log(x)) * e);
    const lerp = (x: number, y: number) => x + (y - x) * e;
    // Move the world point at the screen origin in a straight line while zooming.
    const wx = lerp(-a.from.tx / a.from.kx, -a.to.tx / a.to.kx);
    const wy = lerp(-a.from.ty / a.from.ky, -a.to.ty / a.to.ky);
    this.kx = logLerp(a.from.kx, a.to.kx);
    this.ky = logLerp(a.from.ky, a.to.ky);
    this.tx = -wx * this.kx;
    this.ty = -wy * this.ky;
    return true;
  }

  /** A view where world point (x, y) sits at screen point (sx, sy). */
  viewAt(x: number, y: number, kx: number, ky: number, sx: number, sy: number): View {
    const v = { kx: between(MIN_KX, kx, MAX_KX), ky: between(MIN_KY, ky, MAX_KY) };
    return { ...v, tx: sx - x * v.kx, ty: sy - y * v.ky };
  }

  /** Zooms by f, keeping the screen point (px, py) still. */
  zoomedAt(px: number, py: number, f: number): View {
    const kx = between(MIN_KX, this.kx * f, MAX_KX);
    return this.viewAt((px - this.tx) / this.kx, (py - this.ty) / this.ky, kx, (this.ky * rowsAt(kx)) / rowsAt(this.kx), px, py);
  }

  /** Stretches time only by f, keeping screen x = px still. */
  stretchedAt(px: number, f: number): View {
    return this.viewAt((px - this.tx) / this.kx, 0, this.kx * f, this.ky, px, this.ty);
  }
}
