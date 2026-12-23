/** How wide each column of the list is, and how big a change looks. */

/** Space between two branches in the graph. When there are many, they move closer together. */
const BRANCH_GAP = 22;
const TIGHTEST = 7;
/** Room for one branch: its photo and some air. */
const ONE_BRANCH = 32;
/** The message never gets narrower than this because of the graph. */
const MESSAGE = 175;
/** What the tests said. */
const CHECK = 20;

/** Below this width a row only has room for the message and the date. */
export const NARROW = 540;

export interface Columns {
  label: number;
  /** The author's name, when there is room for it. */
  author: number;
  /** What the tests said, once any commit here has tests. */
  check: number;
  changes: number;
  date: number;
  /** Show the number of changed lines next to the bar. */
  count: boolean;
  /** "Jun 2019" instead of "28 Jun 2019". */
  shortDate: boolean;
}

/**
 * Depends only on the width of the list and `names`, the room its longest branch
 * name needs, so columns never come and go while you scroll. `show` is what the person wants to see.
 */
export function columnsFor(width: number, names = Infinity, show: { authors: boolean; changes: boolean; checks?: boolean } = { authors: true, changes: true }): Columns {
  return {
    label: Math.round(Math.min(Math.max(96, Math.min(230, width * 0.24)), Math.max(64, names))),
    author: show.authors && width >= 860 ? 132 : 0,
    check: show.checks ? CHECK : 0,
    changes: !show.changes ? 0 : width >= 860 ? 104 : width >= 640 ? 84 : width >= NARROW ? 60 : 0,
    date: width >= NARROW ? 88 : 58,
    count: width >= 640,
    shortDate: width < NARROW,
  };
}

export interface GraphSize {
  width: number;
  gap: number;
}

/** Room for `branches` side by side. */
export function graphSize(branches: number, width: number, c: Columns): GraphSize {
  const most = Math.min(Math.max(110, width * 0.3), width - c.label - c.author - c.check - c.changes - c.date - MESSAGE);
  const full = ONE_BRANCH + (branches - 1) * BRANCH_GAP;
  const w = Math.max(ONE_BRANCH, Math.min(full, most));
  return { width: w, gap: branches > 1 ? Math.max(TIGHTEST, (w - ONE_BRANCH) / (branches - 1)) : BRANCH_GAP };
}

/** This many changed lines, or more, fill the whole bar. */
const FULL_BAR = 2000;

/**
 * Pixels of green and red. The length grows with the number of lines, ten times
 * more being one step longer, so both a typo and a rewrite show.
 */
export function changeBar(added: number, deleted: number, width: number): [number, number] {
  const total = added + deleted;
  if (total <= 0) return [0, 0];
  const length = Math.max(4, Math.min(1, Math.log1p(total) / Math.log1p(FULL_BAR)) * width);
  // Even one line on a side shows.
  const least = 1.5;
  const green = added === 0 ? 0 : deleted === 0 ? length : Math.max(least, Math.min(length - least, (added / total) * length));
  return [green, length - green];
}

/** "999", "1.2k", "35k", "1.5M". */
export function shortCount(n: number): string {
  if (n < 1000) return String(n);
  const [v, unit] = n < 999_500 ? [n / 1000, 'k'] : [n / 1e6, 'M'];
  return (v < 9.95 ? v.toFixed(1).replace(/\.0$/, '') : Math.round(v)) + unit;
}
