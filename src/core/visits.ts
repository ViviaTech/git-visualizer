/**
 * Remembers what you saw last time, to tell what is new. A look is where every
 * branch and tag was at that moment: whatever can't be reached from there is new.
 */

export interface Look {
  /** Commit hashes of all branches, tags and HEAD. */
  tips: string[];
  /** Unix seconds. */
  at: number;
}

export interface Visits {
  /** The end of your previous visit. Newer than this is new. */
  base: Look;
  /** The last time you looked, during this visit. */
  last: Look;
}

/** What the webview marks as new. */
export interface News {
  /** When you last looked, unix seconds. */
  since: number;
  hashes: string[];
}

/** Coming back sooner than this is still the same visit, so closing the tab by accident loses nothing. */
export const AWAY = 4 * 3600;

/** You start looking. After a long break, a new visit begins where the last one ended. */
export function arrive(v: Visits | null, now: number): Visits | null {
  return v && now - v.last.at >= AWAY ? { base: v.last, last: v.last } : v;
}

/** You are looking at `tips`. The first time ever, nothing is new. */
export function see(v: Visits | null, tips: string[], now: number): Visits {
  const last = { tips, at: now };
  return { base: v?.base ?? last, last };
}
