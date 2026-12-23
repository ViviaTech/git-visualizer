/**
 * Where each commit is in time. Every day is as wide as its busiest line of work
 * needs and days without commits hardly take room, so a week of hard work and a
 * quiet summer are both easy to read. The date above a commit is always its own.
 *
 * Positions are in steps from the oldest commit: the zoom decides how wide a step is.
 */
import type { GraphData } from '../../core/types';
import { UNITS, groupLabel, keyOf, landed, say, type Unit } from '../list/groups';

/** A day, week, month or year with commits. */
export interface Stretch {
  x0: number;
  x1: number;
  /** The commits in it: the first and last index, and how many of those show. */
  first: number;
  last: number;
  count: number;
  /** Of its newest commit. */
  time: number;
  /** Of its oldest commit. */
  since: number;
}

export interface TimeAxis {
  /** The step of each commit. NaN when it isn't on the map. */
  pos: Float64Array;
  /** The whole width, in steps. */
  length: number;
  /** Oldest first. */
  days: Stretch[];
}

export interface AxisOptions {
  /** Leaves these branches out, with the days that only they had. */
  skip?: ReadonlySet<number>;
  /** Commits on the same row never share a step. Branches take care of that by themselves. */
  rowOf?(commit: number): number;
  now?: number;
}

/** Free room at both sides of a day. */
const PAD = 0.45;
const DAY = 86400;

/** Room for days without commits: enough to notice, more for longer, but never a desert. */
const gapFor = (days: number) => (days > 0 ? Math.min(2.4, 0.4 + 0.3 * Math.log2(days)) : 0);

export function timeAxis(data: GraphData, { skip, rowOf, now = Date.now() / 1000 }: AxisOptions = {}): TimeAxis {
  const { commits } = data;
  const pos = new Float64Array(commits.length).fill(NaN);
  const shown: number[] = [];
  for (let i = commits.length - 1; i >= 0; i--) if (!skip?.has(commits[i].chain)) shown.push(i);
  // The same days as the headings in the list. Newest first there, oldest first here.
  const at = landed(shown.map((i) => commits[i].time), now).reverse();
  shown.reverse();

  const days: Stretch[] = [];
  const step = new Int32Array(commits.length).fill(-1);
  let x = 0;
  for (let a = 0; a < shown.length; ) {
    const day = keyOf(at[a], 'day');
    let b = a;
    while (b < shown.length && keyOf(at[b], 'day') === day) b++;
    if (days.length) x += gapFor(day - keyOf(days[days.length - 1].time, 'day') - 1);
    // Within a day a commit comes after its parents. Work that ran side by side stays side by side.
    const taken = new Map<number, number>();
    let steps = 0;
    for (let k = a; k < b; k++) {
      const i = shown[k];
      let s = 0;
      for (const p of commits[i].parents) if (p >= shown[a]) s = Math.max(s, step[p] + 1);
      if (rowOf) {
        s = Math.max(s, taken.get(rowOf(i)) ?? 0);
        taken.set(rowOf(i), s + 1);
      }
      step[i] = s;
      steps = Math.max(steps, s + 1);
      pos[i] = x + PAD + s + 0.5;
    }
    const x1 = x + steps + PAD * 2;
    days.push({ x0: x, x1, first: shown[a], last: shown[b - 1], count: b - a, time: at[b - 1], since: at[a] });
    x = x1;
    a = b;
  }
  return { pos, length: x, days };
}

const known = new WeakMap<TimeAxis, Partial<Record<Unit, Stretch[]>>>();

/** The axis in days, weeks, months or years. Oldest first. */
export function stretches(axis: TimeAxis, unit: Unit): Stretch[] {
  if (unit === 'day') return axis.days;
  let cache = known.get(axis);
  if (!cache) known.set(axis, (cache = {}));
  const hit = cache[unit];
  if (hit) return hit;
  const out: Stretch[] = [];
  let last = NaN;
  for (const d of axis.days) {
    const key = keyOf(d.time, unit);
    const s = out[out.length - 1];
    if (key === last) Object.assign(s, { x1: d.x1, last: d.last, count: s.count + d.count, time: d.time });
    else out.push({ ...d });
    last = key;
  }
  return (cache[unit] = out);
}

const widths = new WeakMap<Stretch[], number>();

/**
 * How wide a day, week, month or year mostly is, in steps. Wide ones count for more: a few
 * busy months matter more than all the quiet ones, because that's where there is something to see.
 */
function mostly(axis: TimeAxis, unit: Unit): number {
  const list = stretches(axis, unit);
  let w = widths.get(list);
  if (w === undefined) {
    let all = 0;
    let squares = 0;
    for (const { x0, x1 } of list) {
      all += x1 - x0;
      squares += (x1 - x0) ** 2;
    }
    widths.set(list, (w = all ? squares / all : 0));
  }
  return w;
}

/** How wide that has to be, in pixels, to be worth a card of its own. */
const WORTH: Record<Unit, number> = { day: 48, week: 62, month: 52, year: 0 };

/** The smallest unit whose cards have room for a date, when a step is `col` pixels wide. */
export const unitAt = (axis: TimeAxis, col: number): Unit => UNITS.find((u) => mostly(axis, u) * col >= WORTH[u]) ?? 'year';

/** From far away, the marks on a line can be closer together than the cards: one for each month of a year. */
export const beadCards = (axis: TimeAxis, unit: Unit, col: number): Stretch[] => stretches(axis, unit === 'year' && mostly(axis, 'month') * col >= 12 ? 'month' : unit);

/** The unit above each card, which the date on the card leaves out. */
export const OVER: Record<Unit, Unit | null> = { day: 'month', week: 'month', month: 'year', year: null };

/** What a card can be called, longest first. The first one that fits is used. */
export function cardNames(time: number, unit: Unit, now = Date.now() / 1000): string[] {
  const d = new Date(time * 1000);
  const full = groupLabel(time, unit, now);
  if (unit === 'year') return [full, `’${full.slice(2)}`];
  if (unit === 'month') return [say(d, { month: 'long' }), say(d, { month: 'short' })];
  if (unit === 'day') {
    const day = String(d.getDate());
    return [/^(Today|Yesterday)$/.test(full) ? full : `${say(d, { weekday: 'long' })} ${day}`, `${say(d, { weekday: 'short' })} ${day}`, day];
  }
  const monday = new Date(keyOf(time, 'week') * DAY * 1000);
  const from = monday.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  // The year is already above it.
  return [full.replace(/ \d{4}$/, ''), from, from.split(' ')[0]];
}

/** "January 2024", or "2024": what stands above the cards. */
export const overName = (time: number, unit: Unit): string => say(new Date(time * 1000), unit === 'year' ? { year: 'numeric' } : { month: 'long', year: 'numeric' });

/** "3 days", "5 weeks", "2 years": how long nothing happened between two cards. */
export function pause(from: number, to: number, short: boolean): string {
  const days = keyOf(to, 'day') - keyOf(from, 'day') - 1;
  const [n, word] = days < 14 ? [days, 'day'] : days < 60 ? [Math.round(days / 7), 'week'] : days < 730 ? [Math.round(days / 30.4), 'month'] : [Math.round(days / 365), 'year'];
  if (n < 1) return '';
  return short ? `${n}${word === 'month' ? 'mo' : word[0]}` : `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** The first of `list` that ends after `x`. */
export function firstAfter(list: Stretch[], x: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].x1 < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Real days for a position on the axis, and back. A whole number is midnight. The days
 * nobody worked are squeezed on the axis, but not here.
 */
export function dayAt(axis: TimeAxis, pos: number): number {
  const { days } = axis;
  if (!days.length) return 0;
  const k = Math.min(days.length - 1, firstAfter(days, pos));
  const d = days[k];
  const day = keyOf(d.time, 'day');
  if (pos >= d.x0) return day + Math.min(1, (pos - d.x0) / (d.x1 - d.x0));
  if (!k) return day;
  const before = days[k - 1];
  const left = keyOf(before.time, 'day') + 1;
  return left + ((day - left) * (pos - before.x1)) / (d.x0 - before.x1);
}

export function posAt(axis: TimeAxis, at: number): number {
  const { days } = axis;
  if (!days.length) return 0;
  let lo = 0;
  let hi = days.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keyOf(days[mid].time, 'day') + 1 < at) lo = mid + 1;
    else hi = mid;
  }
  const d = days[lo];
  const day = keyOf(d.time, 'day');
  if (at >= day || !lo) return d.x0 + Math.max(0, Math.min(1, at - day)) * (d.x1 - d.x0);
  const before = days[lo - 1];
  const left = keyOf(before.time, 'day') + 1;
  return before.x1 + ((d.x0 - before.x1) * (at - left)) / (day - left);
}
