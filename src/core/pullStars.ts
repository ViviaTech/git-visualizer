/**
 * Pull requests as the main thing on the map, for repositories without branches.
 *
 * With "squash and merge" every pull request becomes one commit on main, and git
 * only sees a straight line. The number is still in the message, "Fix login (#123)",
 * and the changed files say how big it was and which part of the project it touched.
 */
import type { GraphData } from './types';

/** The pull request a commit on main came from, or 0. */
export function pullNumber(subject: string): number {
  // After a backport there can be two; the last one is this commit's own.
  const m = /\(#(\d+)\)\s*$/.exec(subject) ?? /^Merge pull request #(\d+) /.exec(subject);
  return m ? Number(m[1]) : 0;
}

/** The message without the number at the end. */
export const pullTitle = (subject: string): string => subject.replace(/\s*\(#\d+\)\s*$/, '');

/** How many of main's newest commits decide, and how many of them must fit. */
const LOOK = 1000;
const MIN_PULLS = 10;
const PULL_SHARE = 0.5;
const MERGE_SHARE = 0.1;

/**
 * For each commit, the number of its pull request (0 for none), when main is mostly
 * squashed pull requests. Null when branches already tell the story.
 */
export function findPulls(data: GraphData): Int32Array | null {
  const main = data.chains.findIndex((c) => c.isMain);
  const numbers = new Int32Array(data.commits.length);
  let seen = 0;
  let pulls = 0;
  let merges = 0;
  for (let i = data.commits.length - 1; i >= 0; i--) {
    const c = data.commits[i];
    if (c.chain !== main) continue;
    numbers[i] = pullNumber(c.subject);
    if (seen++ >= LOOK) continue;
    if (c.parents.length > 1) merges++;
    else if (numbers[i]) pulls++;
  }
  const looked = Math.min(seen, LOOK);
  return pulls >= MIN_PULLS && pulls >= looked * PULL_SHARE && merges <= looked * MERGE_SHARE ? numbers : null;
}

/** Files that tools write, or that come along with every change. They say little about a pull request. */
const SIDE_FILE =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|Gemfile\.lock|composer\.lock|poetry\.lock|uv\.lock|go\.sum|packages\.lock\.json)$|^\.changeset\//;
export const isSideFile = (path: string): boolean => SIDE_FILE.test(path);

/** How many folders deep areas go. */
const DEPTH = 3;

/**
 * The folder where most of the files are, up to three levels deep: "packages/next/src".
 * Empty when they are mostly at the top level, null when there are no files.
 */
export function mainFolder(files: string[]): string | null {
  if (!files.length) return null;
  const real = files.filter((f) => !isSideFile(f));
  let left = (real.length ? real : files).map((f) => f.split('/').slice(0, -1));
  const path: string[] = [];
  while (path.length < DEPTH) {
    const count = new Map<string, number>();
    for (const f of left) {
      const name = f[path.length] ?? '';
      count.set(name, (count.get(name) ?? 0) + 1);
    }
    // On a tie a folder wins over loose files, then the alphabet decides.
    const [best] = [...count].sort((a, b) => b[1] - a[1] || Number(!a[0]) - Number(!b[0]) || (a[0] < b[0] ? -1 : 1))[0];
    if (!best) break;
    left = left.filter((f) => f[path.length] === best);
    path.push(best);
  }
  return path.join('/');
}

export interface Group {
  key: string;
  label: string;
  count: number;
}

export interface Grouping {
  /** Biggest first. The last one collects everything else, when there is anything else. */
  groups: Group[];
  /** For each item, its place in `groups`, or -1 when it was undefined. */
  of: Int16Array;
}

/** What to group by. Undefined means "not known yet", null "known, but belongs nowhere". */
type Key = string | null | undefined;

/** The group for everything that didn't get its own. */
export const OTHER = '\0other';
const MAX_GROUPS = 9;

/** Keeps the biggest groups and puts the rest together. */
export function groupBy(keys: Key[], label: (key: string) => string, max = MAX_GROUPS): Grouping {
  const count = new Map<string, number>();
  for (const k of keys) if (typeof k === 'string') count.set(k, (count.get(k) ?? 0) + 1);
  const sorted = [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const groups: Group[] = sorted.slice(0, max).map(([key, n]) => ({ key, label: label(key), count: n }));
  const place = new Map(groups.map((g, i) => [g.key, i]));
  const rest = groups.length;
  const of = Int16Array.from(keys, (k) => (k === undefined ? -1 : k === null ? rest : (place.get(k) ?? rest)));
  const others = of.reduce((n, g) => n + (g === rest ? 1 : 0), 0);
  if (others) groups.push({ key: OTHER, label: 'Everything else', count: others });
  return { groups, of };
}

/** A top folder that holds more than this share gets split; one further down needs to hold even more. */
const TOO_BIG = 0.2;
const TOO_BIG_DEEPER = 0.4;
/** A folder needs this share of everything to matter, and the ones that matter this share of their parent. */
const WORTH_NAMING = 0.035;
const EXPLAINS = 0.6;

/**
 * Groups pull requests by the part of the project they changed. Starts with the top
 * folders, and looks inside the ones that hold too much ("packages" says nothing in a
 * monorepo, "packages/next" does), as long as a few folders in there explain most of it.
 */
export function groupFolders(paths: Key[]): Grouping {
  const known = paths.filter((p): p is string => typeof p === 'string');
  const under = (path: string, depth: number) => path.split('/').slice(0, depth).join('/');
  /** Folders to look inside of. */
  const open = new Set(['']);
  const visit = (prefix: string, members: string[], depth: number): boolean => {
    if (depth >= DEPTH || members.length <= known.length * (depth > 1 ? TOO_BIG_DEEPER : TOO_BIG)) return false;
    const inside = new Map<string, string[]>();
    for (const m of members) {
      const key = under(m, depth + 1);
      if (key === prefix) continue;
      const list = inside.get(key);
      if (list) list.push(m);
      else inside.set(key, [m]);
    }
    const big = [...inside].filter(([, list]) => list.length >= known.length * WORTH_NAMING);
    if (big.reduce((n, [, list]) => n + list.length, 0) < members.length * EXPLAINS) return false;
    const deeper = big.filter(([key, list]) => visit(key, list, depth + 1));
    // A folder with a single folder in it is the same thing with a longer name.
    if (inside.size < 2 && !deeper.length) return false;
    open.add(prefix);
    return true;
  };
  const tops = new Map<string, string[]>();
  for (const p of known) {
    const list = tops.get(under(p, 1));
    if (list) list.push(p);
    else tops.set(under(p, 1), [p]);
  }
  tops.forEach((list, key) => key && visit(key, list, 1));
  const groupOf = (path: string) => {
    let depth = 0;
    while (depth < DEPTH && open.has(under(path, depth)) && under(path, depth + 1) !== under(path, depth)) depth++;
    return under(path, depth);
  };
  return groupBy(
    paths.map((p) => (typeof p === 'string' ? groupOf(p) : p)),
    (key) => key || 'Top-level files',
  );
}

/** Size of a star (world units) for a number of changed lines. Ten times more lines is a clear step bigger. */
export function starSize(lines: number): number {
  const t = Math.min(1, Math.max(0, (Math.log10(lines + 1) - 0.7) / 3.3));
  return 0.7 + 4 * t ** 1.7;
}
