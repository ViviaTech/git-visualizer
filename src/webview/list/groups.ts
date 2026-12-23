/**
 * The list under date headings: "Today", "Monday, 14 December", "January 2024".
 * One unit for the whole list, the smallest that doesn't give nearly every
 * commit a heading of its own.
 */

export type Unit = 'day' | 'week' | 'month' | 'year';

export interface DateGroup {
  /** First and last row, inclusive. */
  first: number;
  last: number;
  label: string;
}

export interface DateGroups {
  unit: Unit;
  groups: DateGroup[];
  /** For each row, the time that decides its heading. See `landed`. */
  landed: Float64Array;
}

export const UNITS: Unit[] = ['day', 'week', 'month', 'year'];
const DAY = 86400;
/** Fewer commits per heading than this, on average, or many headings with only one, and a longer unit reads better. */
const WORTH = 3;

const dayNumber = (d: Date) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
/** Days since the Monday that starts the week of this day number. Day 0 was a Thursday. */
const sinceMonday = (day: number) => (((day + 3) % 7) + 7) % 7;

/** The day, week, month or year a moment is in, as a number that only goes up. */
export function keyOf(unix: number, unit: Unit): number {
  const d = new Date(unix * 1000);
  if (unit === 'year') return d.getFullYear();
  if (unit === 'month') return d.getFullYear() * 12 + d.getMonth();
  const day = dayNumber(d);
  return unit === 'day' ? day : day - sinceMonday(day);
}

/**
 * When each row became part of what is above it. Usually its own time, but a
 * rebased commit keeps the date it was written on, and may sit on top of newer
 * ones. It goes under the heading of its neighbours, so headings never go back
 * and forth. Dates from a clock that ran ahead don't count.
 */
export function landed(times: number[], now: number): Float64Array {
  const out = new Float64Array(times.length);
  let newest = -Infinity;
  for (let i = times.length - 1; i >= 0; i--) {
    if (times[i] <= now + DAY) newest = Math.max(newest, times[i]);
    out[i] = newest === -Infinity ? now : Math.min(newest, now);
  }
  return out;
}

export const say = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-GB', o);

export function groupLabel(unix: number, unit: Unit, now: number): string {
  const d = new Date(unix * 1000);
  const today = new Date(now * 1000);
  const year = d.getFullYear() === today.getFullYear() ? undefined : ('numeric' as const);
  if (unit === 'year') return String(d.getFullYear());
  if (unit === 'month') return say(d, { month: 'long', year });
  const ago = keyOf(now, unit) - keyOf(unix, unit);
  if (unit === 'day') {
    if (ago === 0) return 'Today';
    if (ago === 1) return 'Yesterday';
    return `${say(d, { weekday: 'long' })}, ${say(d, { day: 'numeric', month: 'long', year })}`;
  }
  if (ago === 0) return 'This week';
  if (ago === 7) return 'Last week';
  const back = sinceMonday(dayNumber(d));
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back);
  const to = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back + 6);
  const start = from.getMonth() === to.getMonth() ? String(from.getDate()) : say(from, { day: 'numeric', month: 'short' });
  return `${start} – ${say(to, { day: 'numeric', month: 'short', year })}`;
}

/** `times` in the order of the rows, newest first, in unix seconds. */
export function groupRows(times: number[], now = Date.now() / 1000): DateGroups {
  const at = landed(times, now);
  for (const unit of UNITS) {
    const groups: DateGroup[] = [];
    let last = NaN;
    for (let i = 0; i < at.length; i++) {
      const key = keyOf(at[i], unit);
      if (key !== last) groups.push({ first: i, last: i, label: '' });
      groups[groups.length - 1].last = i;
      last = key;
    }
    const alone = groups.filter((g) => g.first === g.last).length;
    if (unit !== 'year' && (at.length < groups.length * WORTH || alone > groups.length / 3 + 1)) continue;
    for (const g of groups) g.label = groupLabel(at[g.first], unit, now);
    return { unit, groups, landed: at };
  }
  return { unit: 'day', groups: [], landed: at };
}

const two = (n: number) => String(n).padStart(2, '0');

/** What the heading doesn't say yet: the time under a day, the day under a month. The whole date when it's another one. */
export function rowDate(unix: number, heading: number, unit: Unit, short: boolean): string {
  const d = new Date(unix * 1000);
  if (keyOf(unix, unit) === keyOf(heading, unit)) return unit === 'day' ? `${two(d.getHours())}:${two(d.getMinutes())}` : say(d, { day: 'numeric', month: 'short' });
  if (d.getFullYear() === new Date(heading * 1000).getFullYear()) return say(d, { day: 'numeric', month: 'short' });
  return say(d, short ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short', year: 'numeric' });
}
