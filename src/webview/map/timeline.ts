/** The dates on top of the map: months over days, or years over months, depending on the zoom. */
import type { Camera } from './camera';
import { COL_W, type Model } from './model';
import type { Theme } from './theme';

export const TIMELINE_H = 44;
const UPPER_H = 22;

type Unit = 'day' | 'week' | 'month' | 'year';

/** A stretch of history in one day, week, month or year. */
export interface Period {
  /** Newest and oldest generation in it. */
  hi: number;
  lo: number;
  time: number;
}

const monday = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));

function keyOf(t: number, unit: Unit): string {
  const d = new Date(t * 1000);
  if (unit === 'day') return d.toDateString();
  if (unit === 'week') return monday(d).toDateString();
  return unit === 'month' ? `${d.getFullYear()}-${d.getMonth()}` : `${d.getFullYear()}`;
}

/** Newest first. */
export function periodsOf(genTime: number[], unit: Unit): Period[] {
  const out: Period[] = [];
  let prev = '';
  for (let g = genTime.length - 1; g >= 0; g--) {
    const key = keyOf(genTime[g], unit);
    if (key === prev) out[out.length - 1].lo = g;
    else out.push({ hi: g, lo: g, time: genTime[g] });
    prev = key;
  }
  return out;
}

const cache = new WeakMap<number[], Partial<Record<Unit, Period[]>>>();
function periods(m: Model, unit: Unit): Period[] {
  const { genTime } = m.data;
  let known = cache.get(genTime);
  if (!known) cache.set(genTime, (known = {}));
  return (known[unit] ??= periodsOf(genTime, unit));
}

function shortLabel(t: number, unit: Unit): string {
  const d = new Date(t * 1000);
  if (unit === 'year') return String(d.getFullYear());
  if (unit === 'month') return d.toLocaleDateString('en', { month: 'short' });
  if (unit === 'week') return monday(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
}

function longLabel(t: number, unit: Unit): string {
  const d = new Date(t * 1000);
  return unit === 'year' ? String(d.getFullYear()) : d.toLocaleDateString('en', { month: 'long', year: 'numeric' });
}

/** The smallest unit whose dates fit, and the one above it. */
function unitsAt(m: Model, col: number): [lower: Unit, upper: Unit | null] {
  const { genTime, maxGen } = m.data;
  const days = Math.max(1, (genTime[maxGen] - genTime[0]) / 86400);
  const perDay = (col * Math.max(1, maxGen)) / days;
  if (perDay > 46) return ['day', 'month'];
  if (perDay * 7 > 56) return ['week', 'month'];
  if (perDay * 30 > 40) return ['month', 'year'];
  return ['year', null];
}

export interface TimelineView {
  W: number;
  H: number;
  cam: Camera;
  theme: Theme;
  model: Model;
}

/** Calls back for each period on screen, with its left and right edge. */
function eachVisible({ W, cam, model }: TimelineView, unit: Unit, visit: (p: Period, x1: number, x2: number, i: number) => void): void {
  const col = COL_W * cam.kx;
  const x = (g: number) => (model.data.maxGen - g) * col + cam.tx;
  const list = periods(model, unit);
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (x(list[mid].lo) + col / 2 < 0) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < list.length; i++) {
    const x1 = i === 0 ? -1 : x(list[i].hi) - col / 2;
    if (x1 > W) break;
    visit(list[i], x1, i === list.length - 1 ? W + 1 : x(list[i].lo) + col / 2, i);
  }
}

/** Bands behind the map, one for every other day, week, month or year. */
export function drawBands(ctx: CanvasRenderingContext2D, v: TimelineView): void {
  const [unit] = unitsAt(v.model, COL_W * v.cam.kx);
  ctx.globalAlpha = 1;
  ctx.fillStyle = v.theme.dark ? 'rgba(255,255,255,0.022)' : 'rgba(0,0,0,0.022)';
  eachVisible(v, unit, (_, x1, x2, i) => {
    if (i % 2) ctx.fillRect(x1, TIMELINE_H, x2 - x1, v.H - TIMELINE_H);
  });
}

export function drawTimeline(ctx: CanvasRenderingContext2D, v: TimelineView, active: boolean): void {
  const { W, theme } = v;
  const [lower, upper] = unitsAt(v.model, COL_W * v.cam.kx);
  ctx.globalAlpha = 1;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, W, TIMELINE_H);
  ctx.fillStyle = theme.surface;
  ctx.fillRect(0, 0, W, TIMELINE_H);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineWidth = 1;
  ctx.strokeStyle = theme.border;
  const tick = (x: number, from: number) => {
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, from);
    ctx.lineTo(Math.round(x) + 0.5, TIMELINE_H);
    ctx.stroke();
  };

  ctx.font = `11px ${theme.font}`;
  let free = -Infinity;
  eachVisible(v, lower, (p, x1, x2, i) => {
    if (i) tick(x1, upper ? UPPER_H + 8 : 14);
    const text = shortLabel(p.time, lower);
    const w = ctx.measureText(text).width;
    // A date stays in view for as long as any of its period does.
    const x = Math.max(x1 + 7, Math.min(10, x2 - w - 7));
    if (x < free || x + w + 3 > x2) return;
    ctx.fillStyle = i === 0 ? theme.fg : theme.muted;
    ctx.fillText(text, x, upper ? UPPER_H + 11 : TIMELINE_H / 2);
    free = x + w + 10;
  });

  if (upper) {
    ctx.font = `600 11.5px ${theme.font}`;
    free = -Infinity;
    eachVisible(v, upper, (p, x1, x2, i) => {
      if (i) tick(x1, 5);
      const text = longLabel(p.time, upper);
      const w = ctx.measureText(text).width;
      const x = Math.max(x1 + 7, Math.min(10, x2 - w - 7));
      if (x < free || x + w + 3 > x2) return;
      ctx.fillStyle = theme.fg;
      ctx.fillText(text, x, UPPER_H / 2 + 3);
      free = x + w + 14;
    });
  }

  ctx.strokeStyle = active ? theme.accent : theme.border;
  ctx.beginPath();
  ctx.moveTo(0, TIMELINE_H - 0.5);
  ctx.lineTo(W, TIMELINE_H - 0.5);
  ctx.stroke();
  if (active) {
    ctx.font = `11px ${theme.font}`;
    const hint = 'Drag to stretch time, double-click to fit';
    const w = ctx.measureText(hint).width;
    ctx.fillStyle = theme.surface;
    ctx.fillRect(W - w - 28, 1, w + 28, UPPER_H + 2);
    ctx.fillStyle = theme.fg;
    ctx.fillText(hint, W - w - 12, UPPER_H / 2 + 3);
  }
}
