/** What state each branch is in, and how far it is from main. */
import type { GraphData } from './types';

/**
 * - active: open, with commits in the last month.
 * - quiet: open, but nothing happened for a month.
 * - merged: its newest commit is part of another branch.
 * - loose: only a tag keeps it, so it isn't work in progress.
 */
export type BranchState = 'main' | 'active' | 'quiet' | 'merged' | 'loose';

export const QUIET_AFTER = 30 * 86400;

export function branchStates(data: GraphData, now = Date.now() / 1000): BranchState[] {
  const done = new Set<number>();
  for (const e of data.edges) if (e.merge && data.chains[data.commits[e.p].chain].tip === e.p) done.add(data.commits[e.p].chain);
  return data.chains.map((ch, i) => {
    if (ch.isMain) return 'main';
    // Where you are is always work in progress.
    if (done.has(i) && !ch.isHead) return 'merged';
    if (ch.kind === 'tag' || ch.kind === 'anon') return 'loose';
    return ch.isHead || now - data.commits[ch.tip].time < QUIET_AFTER ? 'active' : 'quiet';
  });
}

export interface Distance {
  /** Commits here that main doesn't have. */
  ahead: number;
  /** Commits on main that aren't here. */
  behind: number;
}

/** Counts like `git rev-list --left-right --count main...branch`, over the commits that were loaded. */
export class Distances {
  private readonly onMain: Uint8Array;
  private readonly total: number;
  private readonly known = new Map<number, Distance | null>();

  constructor(private readonly data: GraphData) {
    const main = data.chains.find((c) => c.isMain);
    this.onMain = new Uint8Array(data.commits.length);
    this.total = main ? this.walk(main.tip, this.onMain) : 0;
  }

  /** Marks a commit and everything before it. Returns how many that are. */
  private walk(from: number, seen: Uint8Array): number {
    const todo = [from];
    seen[from] = 1;
    let n = 0;
    while (todo.length) {
      n++;
      for (const p of this.data.commits[todo.pop()!].parents) {
        if (seen[p]) continue;
        seen[p] = 1;
        todo.push(p);
      }
    }
    return n;
  }

  /** Null for main itself, and for history that doesn't meet main in what was loaded. */
  of(chain: number): Distance | null {
    const hit = this.known.get(chain);
    if (hit !== undefined) return hit;
    const ch = this.data.chains[chain];
    let out: Distance | null = null;
    if (this.total && !ch.isMain) {
      const seen = new Uint8Array(this.data.commits.length);
      const all = this.walk(ch.tip, seen);
      let shared = 0;
      for (let i = 0; i < seen.length; i++) shared += seen[i] & this.onMain[i];
      if (shared) out = { ahead: all - shared, behind: this.total - shared };
    }
    this.known.set(chain, out);
    return out;
  }
}

/** The newest commit that both have, or -1 when they have none in what was loaded. */
export function mergeBase(data: GraphData, a: number, b: number): number {
  const { commits } = data;
  // Parents come before their children, so walking back from the newest finds the base first.
  const side = new Uint8Array(Math.max(a, b) + 1);
  side[a] |= 1;
  side[b] |= 2;
  for (let i = side.length - 1; i >= 0; i--) {
    if (side[i] === 3) return i;
    if (side[i]) for (const p of commits[i].parents) side[p] |= side[i];
  }
  return -1;
}
