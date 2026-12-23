/** Data prepared once per graph so each frame only has to draw. */
import { Distances, branchStates, type BranchState } from '../../core/branches';
import type { Hue, Look } from '../../core/settings';
import type { GraphData, GraphRef } from '../../core/types';
import { endsOf, type Ends } from './rows';
import { branchColor } from './theme';

export interface Model {
  data: GraphData;
  palette: Look['palette'];
  /** Colours someone gave to branches. */
  picked: Record<string, Hue>;
  colors: string[];
  states: BranchState[];
  distances: Distances;
  /** Where each branch started and ended. */
  ends: Ends;
  /** The commits of each branch, oldest first. */
  commitsOf: number[][];
  /** For each branch, the merges its commits went into, without the one that ended it. */
  extra: number[][];
  refsAt: Map<number, GraphRef[]>;
}

export function buildModel(data: GraphData, dark: boolean, palette: Look['palette'] = 'soft', picked: Record<string, Hue> = {}): Model {
  const { chains, commits, edges } = data;
  const states = branchStates(data);
  const ends = endsOf(data);
  const commitsOf: number[][] = chains.map(() => []);
  commits.forEach((c, i) => commitsOf[c.chain].push(i));
  const extra: number[][] = chains.map(() => []);
  edges.forEach((e, k) => {
    if (!e.merge) return;
    const { chain } = commits[e.p];
    const ended = states[chain] === 'merged' && chains[chain].tip === e.p && ends.into[chain] === e.c;
    if (!ended) extra[chain].push(k);
  });
  const refsAt = new Map<number, GraphRef[]>();
  for (const r of data.refs) {
    const list = refsAt.get(r.commit) ?? [];
    list.push(r);
    refsAt.set(r.commit, list);
  }
  return {
    data,
    palette,
    picked,
    colors: chains.map((c) => branchColor(c.name, c.isMain, dark, palette, picked)),
    states,
    distances: new Distances(data),
    ends,
    commitsOf,
    extra,
    refsAt,
  };
}

export function recolor(m: Model, dark: boolean): void {
  m.colors = m.data.chains.map((c) => branchColor(c.name, c.isMain, dark, m.palette, m.picked));
}
