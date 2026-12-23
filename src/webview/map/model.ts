/** Data prepared once per graph so each frame only has to draw. */
import { Distances, branchStates, type BranchState } from '../../core/branches';
import { mapLanes } from '../../core/mapLanes';
import type { GraphData, GraphRef } from '../../core/types';
import { branchColor } from './theme';

/** World units between two generations. */
export const COL_W = 24;
/** World units between two rows: open work, which has names and people, and finished branches above main. */
export const ROW_OPEN = 46;
export const ROW_DONE = 28;

export const rowY = (row: number) => row * (row < 0 ? ROW_DONE : ROW_OPEN);

export interface Model {
  data: GraphData;
  colors: string[];
  states: BranchState[];
  distances: Distances;
  /** Commit indices for each generation. */
  byGen: number[][];
  /** For each branch, the edges where it starts and where it goes. */
  links: number[][];
  /** 1 for branches whose line turns a corner at the start, and at the end. */
  turnsIn: Uint8Array;
  turnsOut: Uint8Array;
  refsAt: Map<number, GraphRef[]>;
  /** Commits with tags, newest first. */
  tagged: { commit: number; names: string[] }[];
  /** World y of each branch, right now. Moves when the rows are arranged again. */
  y: Float64Array;
  /** Free generations in front of each branch. */
  room: Float64Array;
  /** World y of the first and the last row. */
  top: number;
  bottom: number;
  /** World x of a generation. Newest (maxGen) is at 0, older goes right. */
  X(gen: number): number;
}

export function buildModel(data: GraphData, dark: boolean): Model {
  const byGen: number[][] = Array.from({ length: data.maxGen + 1 }, () => []);
  data.commits.forEach((c, i) => byGen[c.gen]?.push(i));
  const links: number[][] = data.chains.map(() => []);
  const turnsIn = new Uint8Array(data.chains.length);
  const turnsOut = new Uint8Array(data.chains.length);
  data.edges.forEach((e, k) => {
    const chain = data.commits[e.merge ? e.p : e.c].chain;
    links[chain].push(k);
    if (e.cut || data.chains[chain].isMain) return;
    if (!e.merge) turnsIn[chain] = 1;
    else if (data.chains[chain].tip === e.p) turnsOut[chain] = 1;
  });
  const refsAt = new Map<number, GraphRef[]>();
  for (const r of data.refs) {
    const list = refsAt.get(r.commit) ?? [];
    list.push(r);
    refsAt.set(r.commit, list);
  }
  const tagged = [...refsAt]
    .map(([commit, refs]) => ({ commit, names: refs.filter((r) => r.kind === 'tag').map((r) => r.name) }))
    .filter((t) => t.names.length)
    .sort((a, b) => data.commits[b.commit].gen - data.commits[a.commit].gen);
  return {
    data,
    colors: data.chains.map((c) => branchColor(c.name, c.isMain, dark)),
    states: branchStates(data),
    distances: new Distances(data),
    byGen,
    links,
    turnsIn,
    turnsOut,
    refsAt,
    tagged,
    y: new Float64Array(data.chains.length),
    room: new Float64Array(data.chains.length).fill(Infinity),
    top: 0,
    bottom: 0,
    X: (gen) => (data.maxGen - gen) * COL_W,
  };
}

export function recolor(m: Model, dark: boolean): void {
  m.colors = m.data.chains.map((c) => branchColor(c.name, c.isMain, dark));
}

/** At most this many names below each other at any point in time. More would make the map endless. */
const NAMES_DEEP = 14;

/**
 * Finds a row for every branch at this zoom. The closer you are, the less history a
 * name covers, so more branches fit next to each other. Zoomed far out there isn't
 * room for all names: where you are, pull requests and recent work come first.
 */
export function arrange(m: Model, kx: number, hidden: Set<number>, pulls: Map<number, number>): Float64Array {
  const { chains, commits } = m.data;
  const col = COL_W * kx;
  const label = new Float64Array(chains.length);
  const rank = (i: number) => (chains[i].isHead ? 2 : pulls.has(i) ? 1 : 0);
  const open = chains.map((_, i) => i).filter((i) => !hidden.has(i) && (m.states[i] === 'active' || m.states[i] === 'quiet'));
  open.sort((a, b) => rank(b) - rank(a) || commits[chains[b].tip].time - commits[chains[a].tip].time);
  const names = new Uint8Array(Math.ceil(m.data.maxGen + 340 / col) + 4);
  for (const i of open) {
    const px = Math.min(215, Math.max(140, chains[i].name.length * 6.8) + (pulls.has(i) ? 54 : 0) + (chains[i].isHead ? 44 : 0)) + 40;
    const from = Math.floor(chains[i].end);
    const to = Math.min(names.length, Math.ceil(from + px / col) + 1);
    let full = false;
    for (let g = from; g < to && !full; g++) full = names[g] >= NAMES_DEEP;
    if (full) continue;
    for (let g = from; g < to; g++) names[g]++;
    label[i] = px / col;
  }
  const lanes = mapLanes(m.data, { states: m.states, skip: hidden, label: (i) => label[i] });
  m.room = lanes.room;
  m.top = rowY(lanes.min);
  m.bottom = rowY(lanes.max);
  return Float64Array.from(lanes.row, rowY);
}
