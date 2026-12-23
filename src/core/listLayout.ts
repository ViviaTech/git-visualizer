/**
 * The list view: one commit per row, newest at the top, and a narrow graph
 * whose columns are branches. Built on top of `computeLayout`'s chains, so
 * both views agree on which commit belongs to which branch.
 *
 * Each chain's column is reserved from the highest row it touches (its tip, or
 * a merge commit it flows into) to the lowest (its first commit, or the commit
 * it forked from). A column is reused once the branch above it is done.
 */
import type { GraphData } from './types';

export interface ListLayout {
  /** Commit index for each row, newest first. */
  rows: number[];
  /** Row of each commit, or -1 when its branch is hidden. */
  rowOf: Int32Array;
  /** Column of each chain, or -1 when hidden. Main is column 0. */
  colOf: Int32Array;
  /** Rows each chain's column is reserved for (inclusive). */
  top: Int32Array;
  bottom: Int32Array;
  columns: number;
}

export function computeListLayout(data: GraphData, hidden: ReadonlySet<number> = new Set()): ListLayout {
  const n = data.commits.length;
  const rowOf = new Int32Array(n).fill(-1);
  const rows: number[] = [];
  // Commits are stored oldest first, in reverse `git log --date-order`.
  for (let i = n - 1; i >= 0; i--) {
    if (hidden.has(data.commits[i].chain)) continue;
    rowOf[i] = rows.length;
    rows.push(i);
  }

  const k = data.chains.length;
  const top = new Int32Array(k).fill(-1);
  const bottom = new Int32Array(k).fill(-1);
  data.chains.forEach((ch, i) => {
    if (hidden.has(i)) return;
    top[i] = rowOf[ch.tip];
    bottom[i] = rowOf[ch.first];
  });
  for (const e of data.edges) {
    const rp = rowOf[e.p];
    const rc = rowOf[e.c];
    if (rp < 0 || rc < 0) continue;
    if (e.merge) {
      // The merged branch runs up its own column to the merge commit.
      const owner = data.commits[e.p].chain;
      top[owner] = Math.min(top[owner], rc);
    } else {
      // A new branch runs down its own column to where it forked.
      const owner = data.commits[e.c].chain;
      bottom[owner] = Math.max(bottom[owner], rp);
    }
  }

  const colOf = new Int32Array(k).fill(-1);
  const mainChain = data.chains.findIndex((c) => c.isMain);
  const colEnd: number[] = [];
  if (mainChain >= 0 && !hidden.has(mainChain)) {
    colOf[mainChain] = 0;
    colEnd[0] = Infinity;
  } else {
    colEnd[0] = -1;
  }
  const order = data.chains
    .map((_, i) => i)
    .filter((i) => colOf[i] < 0 && top[i] >= 0)
    .sort((a, b) => top[a] - top[b] || bottom[b] - bottom[a]);
  for (const i of order) {
    let c = mainChain >= 0 && !hidden.has(mainChain) ? 1 : 0;
    while (c < colEnd.length && colEnd[c] >= top[i]) c++;
    colOf[i] = c;
    colEnd[c] = bottom[i];
  }
  return { rows, rowOf, colOf, top, bottom, columns: Math.max(1, colEnd.length) };
}

/** How many columns the rows from `first` to `last` need, counting from main's. */
export function columnsBetween(l: ListLayout, first: number, last: number): number {
  let most = 0;
  for (let i = 0; i < l.colOf.length; i++) {
    if (l.colOf[i] > most && l.top[i] <= last && l.bottom[i] >= first) most = l.colOf[i];
  }
  return most + 1;
}
