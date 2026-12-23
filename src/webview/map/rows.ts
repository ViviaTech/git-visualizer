/**
 * Which row everything on the map gets.
 *
 * - Main and every open branch have a row of their own, all the way to their name
 *   at the edge. Branches that started last are closest to main and a branch of a
 *   branch comes right after it, so the lines between them hardly ever cross.
 * - Finished branches are arches on top of the branch they went into, usually main.
 *   They share rows: short ones close by, long ones around them.
 *
 * With `peopleRows` everybody who committed has a row instead.
 */
import type { BranchState } from '../../core/branches';
import type { GraphData } from '../../core/types';
import type { TimeAxis } from './time';

/** Heights, in pixels. */
export const ROW = 48;
const MAIN_ROW = 56;
const ARCH = 26;
const TOP = 12;
/** The line of text above the quiet branches. */
const TITLE = 34;
/** Crossing another line costs as much as going this many rows further. */
const CROSSING = 5;

export interface MapRows {
  /** The middle of each branch's (or person's) row, from the top. NaN when it isn't on the map. */
  y: Float64Array;
  /** The rows with a name next to them, from top to bottom. */
  named: number[];
  /** How high those rows are. */
  rowH: number;
  /** Where the quiet branches start, or -1 without any. */
  quietAt: number;
  height: number;
}

export const isFinished = (s: BranchState) => s === 'merged' || s === 'loose';

export interface Ends {
  /** The commit each branch started from, or -1. */
  from: Int32Array;
  /** The merge each finished branch ended in, or -1. */
  into: Int32Array;
}

export function endsOf(data: GraphData): Ends {
  const { chains, commits } = data;
  const from = new Int32Array(chains.length).fill(-1);
  const into = new Int32Array(chains.length).fill(-1);
  for (const e of data.edges) {
    const pc = commits[e.p].chain;
    const cc = commits[e.c].chain;
    if (!e.merge) {
      if (chains[cc].first === e.c) from[cc] = e.p;
    } else if (chains[pc].tip === e.p && (into[pc] < 0 || (chains[cc].isMain && !chains[commits[into[pc]].chain].isMain))) into[pc] = e.c;
  }
  return { from, into };
}

interface Arch {
  chain: number;
  a: number;
  b: number;
}

/** The first place in a sorted list that comes after `x`. */
function after(sorted: number[], x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Arches next to each other, from left to right. */
class ArchRow {
  private readonly starts: number[] = [];
  private readonly ends: number[] = [];

  /** Something here is on part of the way from `a` to `b`. */
  taken(a: number, b: number): boolean {
    const k = after(this.ends, a);
    return k < this.starts.length && this.starts[k] < b;
  }

  add(a: number, b: number): void {
    const k = after(this.ends, a);
    this.starts.splice(k, 0, a);
    this.ends.splice(k, 0, b);
  }
}

/** Rows for arches that never lie on top of each other. Row 0 is the lowest. There can be thousands. */
function stack(arches: Arch[], give: (chain: number, row: number) => void): number {
  const rows: ArchRow[] = [];
  // Where arches so far come down, from left to right, and how high each starts.
  const legs: number[] = [];
  const legRow: number[] = [];
  // Short ones first, so long ones go around them.
  for (const { chain, a, b } of arches.sort((x, y) => x.b - x.a - (y.b - y.a) || y.a - x.a)) {
    /** The legs it would go through in the lowest row, and how many of those are gone in each row above. */
    let through = 0;
    const gone: number[] = [];
    for (let k = after(legs, a); k < legs.length && legs[k] < b; k++) {
      through++;
      gone[legRow[k]] = (gone[legRow[k]] ?? 0) + 1;
    }
    /** The arches its own legs go through on the way down. */
    let below = 0;
    let best = 0;
    let bestCost = Infinity;
    for (let row = 0; row + below * CROSSING < bestCost; row++) {
      through -= gone[row] ?? 0;
      const here = rows[row];
      const cost = row + (below + through) * CROSSING;
      if (cost < bestCost && !here?.taken(a, b)) {
        bestCost = cost;
        best = row;
      }
      if (here) below += Number(here.taken(a, a)) + Number(here.taken(b, b));
    }
    (rows[best] ??= new ArchRow()).add(a, b);
    for (const x of [a, b]) {
      const k = after(legs, x);
      legs.splice(k, 0, x);
      legRow.splice(k, 0, best);
    }
    give(chain, best);
  }
  return rows.length;
}

/** `roomy` makes the rows with names higher, when there are only a few. `arch` is the same for finished branches. */
export function branchRows(data: GraphData, states: BranchState[], axis: TimeAxis, { from, into }: Ends, skip: ReadonlySet<number>, roomy = 1, arch = 1): MapRows {
  const { chains, commits } = data;
  const main = chains.findIndex((c) => c.isMain);
  const y = new Float64Array(chains.length).fill(NaN);
  const isOpen = (i: number) => i >= 0 && !skip.has(i) && !isFinished(states[i]);

  /** The open branch a finished one went into, also when that took a few merges. */
  const owner = (i: number): number => {
    for (let k = i, n = 0; n < chains.length; n++) {
      const next = into[k] >= 0 ? into[k] : from[k];
      if (next < 0) break;
      k = commits[next].chain;
      if (isOpen(k)) return k;
    }
    return main;
  };
  const arches = new Map<number, Arch[]>();
  chains.forEach((ch, i) => {
    if (skip.has(i) || !isFinished(states[i])) return;
    const at = (commit: number) => (commit < 0 ? NaN : axis.pos[commit]);
    const a = at(from[i]);
    const b = at(into[i]);
    const o = owner(i);
    if (!arches.has(o)) arches.set(o, []);
    arches.get(o)!.push({ chain: i, a: Number.isNaN(a) ? axis.pos[ch.first] - 0.9 : a, b: Number.isNaN(b) ? axis.pos[ch.tip] + 0.9 : b });
  });

  const kids = new Map<number, number[]>();
  const roots: Record<'active' | 'quiet', number[]> = { active: [], quiet: [] };
  chains.forEach((ch, i) => {
    if (ch.isMain || !isOpen(i)) return;
    const parent = from[i] < 0 ? -1 : commits[from[i]].chain;
    // Quiet work is below the rest, whatever it started from.
    if (isOpen(parent) && parent !== main && states[parent] === states[i]) {
      if (!kids.has(parent)) kids.set(parent, []);
      kids.get(parent)!.push(i);
    } else roots[states[i] === 'quiet' ? 'quiet' : 'active'].push(i);
  });
  const start = (i: number) => (from[i] >= 0 && !Number.isNaN(axis.pos[from[i]]) ? axis.pos[from[i]] : axis.pos[chains[i].first]);
  // The branch you are on comes first, with whatever it hangs from.
  const holds = new Set<number>();
  for (let i = chains.findIndex((c) => c.isHead); isOpen(i) && !holds.has(i); i = from[i] < 0 ? -1 : commits[from[i]].chain) holds.add(i);
  const inOrder = (list: number[]) => list.sort((p, q) => Number(holds.has(q)) - Number(holds.has(p)) || start(q) - start(p) || q - p);

  const named: number[] = [];
  let top = TOP;
  const put = (i: number, height: number) => {
    const list = arches.get(i);
    const got: [number, number][] = [];
    const count = list ? stack(list, (chain, row) => got.push([chain, row])) : 0;
    for (const [chain, row] of got) y[chain] = top + (count - row - 0.5) * ARCH * arch;
    top += count * ARCH * arch;
    if (i < 0) return;
    y[i] = top + height / 2;
    top += height;
    named.push(i);
  };
  // Without main, finished branches still need a place.
  put(main >= 0 && !skip.has(main) ? main : -1, MAIN_ROW * roomy);
  const walk = (list: number[]) => {
    // An own stack: branches of branches of branches can go deep.
    const todo = inOrder(list).reverse();
    while (todo.length) {
      const i = todo.pop()!;
      put(i, ROW * roomy);
      todo.push(...inOrder(kids.get(i) ?? []).reverse());
    }
  };
  walk(roots.active);
  const quietAt = roots.quiet.length ? top : -1;
  if (quietAt >= 0) top += TITLE;
  walk(roots.quiet);
  return { y, named, rowH: ROW * roomy, quietAt, height: top + TOP };
}

/** A row per person, in the order they are given. */
export function peopleRows(count: number, roomy = 1): MapRows {
  const rowH = ROW * roomy;
  const named = Array.from({ length: count }, (_, i) => i);
  return { y: Float64Array.from(named, (i) => TOP + (i + 0.5) * rowH), named, rowH, quietAt: -1, height: TOP * 2 + count * rowH };
}
