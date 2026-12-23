/** Which part of the history shows. Zooming only stretches time: rows keep their height, so names stay readable. */

export interface View {
  /** Pixels per step of time. */
  col: number;
  /** Screen x of the very first step. */
  tx: number;
  /** How far the rows are scrolled. */
  top: number;
}

/** So close, there is room for whole messages. */
export const MAX_COL = 150;

const ease = (t: number) => 1 - (1 - t) ** 3;

/** The view a part `p` of the way. One point of the history stays still on screen, so a zoom is only a zoom. */
export function between(a: View, b: View, p: number): View {
  const top = a.top + (b.top - a.top) * p;
  if (Math.abs(Math.log(b.col / a.col)) < 1e-3) return { col: b.col, tx: a.tx + (b.tx - a.tx) * p, top };
  const col = a.col * (b.col / a.col) ** p;
  const still = (b.tx - a.tx) / (a.col - b.col);
  return { col, tx: a.tx + still * (a.col - col), top };
}

export class Camera implements View {
  col = 24;
  tx = 0;
  top = 0;
  private flight: { from: View; to: View; t0: number; ms: number } | null = null;

  get flying(): boolean {
    return !!this.flight;
  }

  /** Where it is going, or is. */
  get goal(): View {
    return this.flight?.to ?? this.view;
  }

  get view(): View {
    return { col: this.col, tx: this.tx, top: this.top };
  }

  set(v: View): void {
    this.flight = null;
    Object.assign(this, { col: v.col, tx: v.tx, top: v.top });
  }

  fly(to: View, now: number, instant: boolean): void {
    if (instant) return this.set(to);
    const from = this.view;
    const far = Math.abs(Math.log2(to.col / from.col)) * 90 + Math.min(200, Math.abs(to.tx - from.tx) / 10);
    this.flight = { from, to, t0: now, ms: 240 + Math.min(260, far) };
  }

  stop(): void {
    this.flight = null;
  }

  /** Moves a step further. Returns true while there is more to go. */
  step(now: number): boolean {
    const f = this.flight;
    if (!f) return false;
    const p = Math.max(0, Math.min(1, (now - f.t0) / f.ms));
    if (p >= 1) {
      this.set(f.to);
      return false;
    }
    Object.assign(this, between(f.from, f.to, ease(p)));
    return true;
  }

  /** The view after zooming by `f`, with the time under screen x kept in place. */
  zoomedAt(x: number, f: number, min: number): View {
    const col = Math.max(min, Math.min(Math.max(min, MAX_COL), this.col * f));
    return { col, tx: x - ((x - this.tx) / this.col) * col, top: this.top };
  }
}
