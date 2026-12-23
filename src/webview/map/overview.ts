/**
 * The whole history in a strip under the map: how much was done when, and which part
 * of it the map shows. Drag that part to look somewhere else, drag its edges to see
 * more or less, or click anywhere to go there.
 *
 * Unlike the map it doesn't squeeze quiet times, so this is where you see them.
 */
import { roundRect, withAlphaAny } from '../paint';
import { plural } from '../ui/format';
import { blend, type Theme } from './theme';

/** Bars stand on this line, from the top. The dates are below it. */
const FLOOR = 32;
const TOP = 7;
const BAR = 3;
const PITCH = 4;
/** Room at both ends. */
const SIDE = 10;
/** How far from an edge you can still grab it. */
const GRAB = 7;
/** Between two dates. */
const LABEL_W = 64;
const DAY_MS = 86400000;

export interface OverviewData {
  /** The first day of the history, and the one after the last. See dayAt(). */
  from: number;
  to: number;
  /** The day of each commit on the map. */
  days: Float64Array;
  /** 1 for commits that match the filter, or null without one. */
  match: Uint8Array | null;
  fresh: Uint8Array | null;
}

export interface OverviewCallbacks {
  /** The part that shows was dragged. When an edge was, only that one is given. */
  onRange(range: { from?: number; to?: number }): void;
  onJump(day: number): void;
  /** `x` and `y` are in the window. */
  onHover(h: { title: string; meta: string; x: number; y: number } | null): void;
}

/** Day numbers don't depend on where you are, so they are read back without a time zone. */
const say = (day: number, o: Intl.DateTimeFormatOptions) => new Date(day * DAY_MS).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });

/** Dates for below the bars, as close together as there is room for. */
export function ticks(from: number, to: number, perDay: number): { day: number; text: string }[] {
  const out: { day: number; text: string }[] = [];
  const step = [1, 2, 7, 14].find((n) => n * perDay >= LABEL_W);
  if (step) {
    // Weeks start on Monday. Day 4 was one.
    const first = step < 7 ? Math.ceil(from) : Math.ceil((from - 4) / 7) * 7 + 4;
    for (let day = first; day < to; day += step) out.push({ day, text: say(day, { day: 'numeric', month: 'short' }) });
    return out;
  }
  const months = [1, 3, 6, 12, 24, 60].find((n) => n * 30 * perDay >= LABEL_W) ?? 120;
  const d = new Date(from * DAY_MS);
  for (let k = Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / months) * months; ; k += months) {
    const day = Date.UTC(Math.floor(k / 12), k % 12) / DAY_MS;
    if (day >= to) return out;
    if (day >= from) out.push({ day, text: k % 12 ? say(day, { month: 'short' }) : String(k / 12) });
  }
}

export class Overview {
  private readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private readonly dpr = Math.min(window.devicePixelRatio || 1, 2);
  private readonly disposers: (() => void)[] = [];
  private data: OverviewData | null = null;
  private W = 0;
  private H = 0;
  private bars: { all: number; match: number; fresh: boolean }[] = [];
  private most = 1;
  private hover = -1;
  /** What the map shows. */
  private range = { from: 0, to: 1 };
  private drag: { part: 'from' | 'to' | 'both'; offset: number } | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly cb: OverviewCallbacks,
    /** Something here looks different now. */
    private readonly changed: () => void,
  ) {
    host.append(this.canvas);
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(host);
    this.disposers.push(() => ro.disconnect());
    this.bindInput();
  }

  dispose(): void {
    this.disposers.forEach((d) => d());
    this.canvas.remove();
  }

  private resize(): void {
    const { clientWidth: W, clientHeight: H } = this.host;
    if (!W || (W === this.W && H === this.H)) return;
    this.W = W;
    this.H = H;
    this.canvas.width = Math.round(W * this.dpr);
    this.canvas.height = Math.round(H * this.dpr);
    this.canvas.style.width = `${W}px`;
    this.canvas.style.height = `${H}px`;
    this.count();
    this.changed();
  }

  set(data: OverviewData): void {
    this.data = data;
    this.count();
  }

  private get perDay(): number {
    const { from, to } = this.data!;
    return (this.W - SIDE * 2) / Math.max(1, to - from);
  }

  private x(day: number): number {
    return SIDE + (day - this.data!.from) * this.perDay;
  }

  private day(x: number): number {
    return this.data!.from + (x - SIDE) / this.perDay;
  }

  private count(): void {
    const { data, W } = this;
    if (!data || !W) return;
    const n = Math.max(1, Math.floor((W - SIDE * 2) / PITCH));
    this.bars = Array.from({ length: n }, () => ({ all: 0, match: 0, fresh: false }));
    data.days.forEach((day, i) => {
      if (Number.isNaN(day)) return;
      const bar = this.bars[Math.max(0, Math.min(n - 1, Math.floor((this.x(day) - SIDE) / PITCH)))];
      bar.all++;
      if (data.match?.[i]) bar.match++;
      if (data.fresh?.[i]) bar.fresh = true;
    });
    this.most = Math.max(1, ...this.bars.map((b) => b.all));
  }

  /** `from` and `to` are the days at the edges of the map. */
  draw(t: Theme, color: string, from: number, to: number): void {
    const { ctx, data, W, H } = this;
    if (!data || !W) return;
    this.range = { from: Math.max(data.from, from), to: Math.min(data.to, to) };
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.textBaseline = 'middle';
    const [x0, x1] = this.edges();

    // What the map shows.
    roundRect(ctx, x0 + 0.5, 2.5, x1 - x0 - 1, FLOOR + 1, 5);
    ctx.fillStyle = withAlphaAny(t.fg, t.dark ? 0.07 : 0.05);
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = withAlphaAny(t.fg, this.drag ? 0.6 : 0.3);
    ctx.stroke();

    // Square roots, so one busy week doesn't flatten the rest.
    const height = (n: number) => (n ? 2 + (Math.sqrt(n) / Math.sqrt(this.most)) * (FLOOR - TOP - 2) : 0);
    const bars = blend(color, t.fg, t.dark ? 0.55 : 0.75);
    this.bars.forEach((b, k) => {
      if (!b.all) return;
      const x = SIDE + k * PITCH;
      const inside = x + BAR > x0 && x < x1;
      const h = height(b.all);
      // Colour is for the part that shows.
      ctx.globalAlpha = data.match ? 0.22 : k === this.hover ? 1 : inside ? 0.9 : 0.4;
      ctx.fillStyle = inside ? bars : t.muted;
      ctx.fillRect(x, FLOOR - h, BAR, h);
      if (b.match) {
        const m = height(b.match);
        ctx.globalAlpha = inside ? 1 : 0.6;
        ctx.fillStyle = bars;
        ctx.fillRect(x, FLOOR - m, BAR, m);
      }
      if (b.fresh) {
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(x + BAR / 2, FLOOR - h - 3, 2, 0, Math.PI * 2);
        ctx.fillStyle = t.accent;
        ctx.fill();
      }
    });

    // The edges you can drag.
    ctx.globalAlpha = 1;
    ctx.fillStyle = blend(t.fg, t.surface, 0.75);
    for (const x of [x0, x1]) {
      roundRect(ctx, x - 2, FLOOR / 2 - 4, 4, 14, 2);
      ctx.fill();
    }

    ctx.font = `11px ${t.font}`;
    ctx.fillStyle = t.muted;
    let free = SIDE;
    for (const { day, text } of ticks(data.from, data.to, this.perDay)) {
      const x = Math.max(SIDE, this.x(day));
      const w = ctx.measureText(text).width;
      if (x < free || x + w > W - 4) continue;
      ctx.fillText(text, x, FLOOR + 11);
      free = x + w + 12;
    }
  }

  /** Where the part that shows is drawn. Wide enough to grab, also when it's one day in ten years. */
  private edges(): [number, number] {
    const a = this.x(this.range.from);
    const b = this.x(this.range.to);
    const more = Math.max(0, 14 - (b - a)) / 2;
    const x0 = Math.max(2, Math.min(this.W - 16, a - more));
    return [x0, Math.max(x0 + 14, Math.min(this.W - 2, b + more))];
  }

  private partAt(x: number): 'from' | 'to' | 'both' | null {
    const [x0, x1] = this.edges();
    // When it's narrow, moving it matters more than changing its size.
    const grab = Math.min(GRAB, (x1 - x0) / 4);
    if (x > x0 - GRAB && x < x0 + grab) return 'from';
    if (x > x1 - grab && x < x1 + GRAB) return 'to';
    return x >= x0 && x <= x1 ? 'both' : null;
  }

  private setHover(k: number): void {
    if (k === this.hover) return;
    this.hover = k;
    this.changed();
  }

  private bindInput(): void {
    const c = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void) => {
      c.addEventListener(type, fn as EventListener);
      this.disposers.push(() => c.removeEventListener(type, fn as EventListener));
    };
    on('pointerdown', (e) => {
      if (e.button !== 0 || !this.data) return;
      c.setPointerCapture(e.pointerId);
      const x = e.offsetX;
      const part = this.partAt(x);
      this.cb.onHover(null);
      this.setHover(-1);
      if (part) this.drag = { part, offset: x - this.x(part === 'to' ? this.range.to : this.range.from) };
      else this.cb.onJump(this.day(x));
      this.changed();
    });
    on('pointermove', (e) => {
      if (!this.data) return;
      const x = e.offsetX;
      const d = this.drag;
      if (d) {
        const day = this.day(x - d.offset);
        if (d.part === 'both') this.cb.onRange({ from: day, to: day + this.range.to - this.range.from });
        else this.cb.onRange({ [d.part]: day });
        return;
      }
      const part = this.partAt(x);
      c.style.cursor = part === 'both' ? 'grab' : part ? 'ew-resize' : 'pointer';
      const k = Math.max(0, Math.min(this.bars.length - 1, Math.floor((x - SIDE) / PITCH)));
      this.setHover(k);
      const bar = this.bars[k];
      const a = Math.floor(this.day(SIDE + k * PITCH));
      const b = Math.max(a, Math.ceil(this.day(SIDE + (k + 1) * PITCH)) - 1);
      const long = b - a > 300;
      const date = (day: number) => say(day, { day: long ? undefined : 'numeric', month: 'short', year: 'numeric' });
      this.cb.onHover({
        title: a === b ? date(a) : `${date(a)} – ${date(b)}`,
        meta: this.data.match ? `${plural(bar.match, 'commit')} of ${bar.all}` : bar.all ? plural(bar.all, 'commit') : 'No commits',
        x: e.clientX,
        y: e.clientY,
      });
    });
    on('pointerup', () => {
      this.drag = null;
      this.changed();
    });
    on('pointercancel', () => (this.drag = null));
    on('pointerleave', () => {
      if (this.drag) return;
      this.setHover(-1);
      this.cb.onHover(null);
    });
  }
}
