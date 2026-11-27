/** Data prepared once per graph so each frame only has to draw. */
import type { GraphData, GraphRef } from '../../core/types';
import { branchColor } from './theme';

/** World units between two generations, and between two lanes. */
export const COL_W = 24;
export const LANE_H = 30;

export interface Model {
  data: GraphData;
  colors: string[];
  /** Commit indices for each generation. */
  byGen: number[][];
  laneOf: Int32Array;
  refsAt: Map<number, GraphRef[]>;
  /** World x of a generation. Newest (maxGen) is at 0, older goes right. */
  X(gen: number): number;
  Y(lane: number): number;
}

export function buildModel(data: GraphData, dark: boolean): Model {
  const byGen: number[][] = Array.from({ length: data.maxGen + 1 }, () => []);
  const laneOf = new Int32Array(data.commits.length);
  data.commits.forEach((c, i) => {
    byGen[c.gen]?.push(i);
    laneOf[i] = data.chains[c.chain].lane;
  });
  const refsAt = new Map<number, GraphRef[]>();
  for (const r of data.refs) {
    const list = refsAt.get(r.commit) ?? [];
    list.push(r);
    refsAt.set(r.commit, list);
  }
  return {
    data,
    colors: data.chains.map((c) => branchColor(c.name, c.isMain, dark)),
    byGen,
    laneOf,
    refsAt,
    X: (gen) => (data.maxGen - gen) * COL_W,
    Y: (lane) => lane * LANE_H,
  };
}

export function recolor(m: Model, dark: boolean): void {
  m.colors = m.data.chains.map((c) => branchColor(c.name, c.isMain, dark));
}
