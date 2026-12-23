/**
 * Branches that change the same files. Merging one of those may need some care, and it's
 * nice to know that before you do.
 */
import { mergeBase, type BranchState } from './branches';
import { isSideFile } from './pullStars';
import type { GraphData } from './types';

/** What a branch changed: everything between where it left main and its newest commit. */
export interface Range {
  chain: number;
  from: string;
  to: string;
}

export interface Overlap {
  chain: number;
  name: string;
  /** The files both changed. */
  files: string[];
}

export const rangeKey = (r: Pick<Range, 'from' | 'to'>): string => `${r.from}..${r.to}`;

/** More than this is slow to read, and nobody works on that many things at once. */
const MOST = 40;

/** `against` is the commit to compare with: main's newest one, unless the branch was merged into something. */
export function rangeOf(data: GraphData, chain: number, against = data.chains.find((c) => c.isMain)?.tip): Range | null {
  const ch = data.chains[chain];
  if (against === undefined || !ch || ch.isMain) return null;
  const base = mergeBase(data, against, ch.tip);
  // Without commits of its own there is nothing to compare.
  return base < 0 || base === ch.tip ? null : { chain, from: data.commits[base].hash, to: data.commits[ch.tip].hash };
}

/** The branches worth looking into: what people work on now, and `also`. */
export function openRanges(data: GraphData, states: BranchState[], also: number): Range[] {
  const { chains, commits } = data;
  return chains
    .map((_, i) => i)
    .filter((i) => states[i] === 'active' || (i === also && states[i] === 'quiet'))
    .sort((a, b) => Number(b === also) - Number(a === also) || Number(chains[b].isHead) - Number(chains[a].isHead) || commits[chains[b].tip].time - commits[chains[a].tip].time)
    .slice(0, MOST)
    .flatMap((i) => rangeOf(data, i) ?? []);
}

/**
 * For each branch, the others that changed the same files, most files first. `files` has what
 * was read so far, by `rangeKey`. Branches on top of each other share commits, not just files,
 * so those don't count.
 */
export function findOverlaps(data: GraphData, ranges: Range[], files: ReadonlyMap<string, string[]>): Map<number, Overlap[]> {
  const out = new Map<number, Overlap[]>();
  const { chains } = data;
  const known = ranges.flatMap((r) => {
    const list = files.get(rangeKey(r))?.filter((f) => !isSideFile(f));
    return list?.length ? [{ ...r, files: new Set(list) }] : [];
  });
  const add = (chain: number, other: number, shared: string[]) => {
    if (!out.has(chain)) out.set(chain, []);
    out.get(chain)!.push({ chain: other, name: chains[other].name, files: shared });
  };
  known.forEach((a, k) => {
    for (const b of known.slice(k + 1)) {
      const [few, many] = a.files.size < b.files.size ? [a, b] : [b, a];
      const shared = [...few.files].filter((f) => many.files.has(f)).sort();
      if (!shared.length || stacked(data, a.chain, b.chain)) continue;
      add(a.chain, b.chain, shared);
      add(b.chain, a.chain, shared);
    }
  });
  for (const list of out.values()) list.sort((a, b) => b.files.length - a.files.length);
  return out;
}

/** One started from the other, after it left main. */
function stacked(data: GraphData, a: number, b: number): boolean {
  const { chains, commits } = data;
  const base = mergeBase(data, chains[a].tip, chains[b].tip);
  return base >= 0 && !chains[commits[base].chain].isMain && !onMain(data, base);
}

function onMain(data: GraphData, commit: number): boolean {
  const main = data.chains.find((c) => c.isMain)!;
  return mergeBase(data, main.tip, commit) === commit;
}
