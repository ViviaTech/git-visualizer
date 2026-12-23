/**
 * Playing history back. Commits are kept oldest first with parents before their
 * children, so a moment in the past is just a number: how many commits existed.
 */
import type { GraphData } from './types';

export interface Timeline {
  /** When each commit arrived, in seconds. Never goes down, also when clocks were wrong. */
  times: Float64Array;
  start: number;
  end: number;
}

export function buildTimeline(data: GraphData): Timeline {
  const times = new Float64Array(data.commits.length);
  let last = -Infinity;
  data.commits.forEach((c, i) => (times[i] = last = Math.max(last, c.time)));
  return { times, start: times[0] ?? 0, end: times[times.length - 1] ?? 0 };
}

/** How many commits existed at a time. */
export function countAt({ times }: Timeline, time: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The time at which `count` commits existed. Between two commits it moves evenly from one to the next. */
export function timeOf({ times, start }: Timeline, count: number): number {
  if (!times.length) return start;
  const at = Math.min(times.length - 1, Math.max(0, count - 1));
  const i = Math.floor(at);
  return i + 1 < times.length ? times[i] + (times[i + 1] - times[i]) * (at - i) : times[i];
}

/** Commits per slice of time, for the little chart behind the slider. */
export function activity({ times, start, end }: Timeline, slices: number): number[] {
  const out = new Array<number>(slices).fill(0);
  const span = end - start;
  for (const t of times) out[span > 0 ? Math.min(slices - 1, Math.floor(((t - start) / span) * slices)) : 0]++;
  return out;
}

/** Seconds it takes to play everything: short for small repositories, never long for big ones. */
export const playTime = (commits: number): number => Math.max(3, Math.min(commits * 0.35, 12 + commits / 250, 30));
