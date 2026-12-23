/**
 * Gives every branch a row on the map, so that where it is says what it is:
 *
 * - Row 0 is main.
 * - Rows above (negative) are finished: branches that were merged back.
 * - Rows below are open work. Side branches stay next to the branch they belong to.
 *
 * Branches that started recently go closest to main and older ones further away.
 * That nests them, so the line from a branch to main hardly ever crosses another.
 * A row is shared when there is room, also for the name in front of each branch.
 */
import type { BranchState } from './branches';
import type { GraphData } from './types';

export interface LaneOptions {
  states: BranchState[];
  /** Branches that aren't shown take no room. */
  skip?: Set<number>;
  /** Generations to keep free in front of a branch, for its name. */
  label?(chain: number): number;
}

export interface MapLanes {
  row: Int32Array;
  /** Free generations in front of each branch, up to its neighbour. */
  room: Float64Array;
  min: number;
  max: number;
}

/** Crossing another line costs as much as going this many rows further. */
const CROSSING = 5;

/** What is drawn at each generation of one row. */
interface Row {
  lines: Uint8Array;
  /** Lines between other rows that pass through here. */
  passing: Uint8Array;
}

export function mapLanes(data: GraphData, { states, skip, label }: LaneOptions): MapLanes {
  const { chains, commits } = data;
  const n = chains.length;
  const row = new Int32Array(n);
  const room = new Float64Array(n).fill(Infinity);
  const main = chains.findIndex((c) => c.isMain);
  const shown = (i: number) => i >= 0 && !skip?.has(i);

  // Where each branch starts and ends: the branch at the other side, and whether a line goes there.
  const from = new Int32Array(n).fill(-1);
  const into = new Int32Array(n).fill(-1);
  const forkLine = new Uint8Array(n);
  const mergeLine = new Uint8Array(n);
  for (const e of data.edges) {
    const pc = commits[e.p].chain;
    const cc = commits[e.c].chain;
    if (!e.merge && chains[cc].first === e.c) {
      from[cc] = pc;
      forkLine[cc] = e.cut ? 0 : 1;
    } else if (e.merge && chains[pc].tip === e.p && states[pc] === 'merged' && (into[pc] < 0 || cc === main)) {
      into[pc] = cc;
      mergeLine[pc] = e.cut ? 0 : 1;
    }
  }

  // The branch each one hangs from: what it was merged into, or else where it started.
  const parent = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    if (i === main) continue;
    let p = states[i] === 'merged' ? into[i] : from[i];
    // Open work that started on a finished branch still belongs below.
    if (p >= 0 && states[i] !== 'merged' && states[p] === 'merged') p = main;
    parent[i] = shown(p) ? p : main;
  }
  const children: number[][] = Array.from({ length: n + 1 }, () => []);
  for (let i = 0; i < n; i++) if (i !== main && shown(i)) children[parent[i] < 0 ? n : parent[i]].push(i);

  const size = data.maxGen + 4;
  const rows = new Map<number, Row>();
  const at = (r: number): Row => {
    let hit = rows.get(r);
    if (!hit) rows.set(r, (hit = { lines: new Uint8Array(size), passing: new Uint8Array(size) }));
    return hit;
  };
  const first = (i: number) => Math.max(0, Math.min(size - 1, chains[i].start));
  const last = (i: number) => Math.max(0, Math.min(size - 1, Math.ceil(chains[i].end + (states[i] === 'merged' ? 0 : label?.(i) ?? 0))));
  const between = (a: number, b: number, visit: (r: number) => void) => {
    for (let r = Math.min(a, b) + 1; r < Math.max(a, b); r++) visit(r);
  };

  /** The lines that leave this branch for another row: at which generation, to which row. */
  const links = (i: number): [gen: number, to: number][] => {
    const out: [number, number][] = [];
    if (forkLine[i] && shown(from[i])) out.push([first(i), row[from[i]]]);
    if (mergeLine[i] && shown(into[i])) out.push([Math.min(size - 1, chains[i].end), row[into[i]]]);
    return out;
  };

  const place = (i: number, base: number, dir: number) => {
    const a = first(i);
    const b = last(i);
    const ends = links(i);
    let best = 0;
    let bestCost = Infinity;
    for (let d = 1; d < bestCost; d++) {
      const r = base + dir * d;
      if (r === 0) continue;
      const here = rows.get(r);
      let cost = d;
      if (here) {
        let taken = false;
        // The ends are the likeliest to be in the way.
        if (here.lines[a] || here.lines[b]) continue;
        for (let g = a; g <= b && !taken; g++) {
          taken = here.lines[g] === 1;
          if (here.passing[g]) cost += CROSSING;
        }
        if (taken || cost >= bestCost) continue;
      }
      for (const [g, to] of ends) between(r, to, (k) => (cost += k !== 0 && rows.get(k)?.lines[g] ? CROSSING : 0));
      if (cost < bestCost) {
        bestCost = cost;
        best = r;
      }
    }
    row[i] = best;
    at(best).lines.fill(1, a, b + 1);
    for (const [g, to] of ends) between(best, to, (k) => (at(k).passing[g] = 1));
  };

  // Open work: newest start first, where you are before the rest. Finished: short ones inside long ones.
  const span = (i: number) => chains[i].end - chains[i].start;
  const inOrder = (list: number[]) =>
    list.sort((x, y) => {
      const mx = states[x] === 'merged' ? 1 : 0;
      const my = states[y] === 'merged' ? 1 : 0;
      if (mx !== my) return my - mx;
      if (mx) return span(x) - span(y) || y - x;
      return Number(chains[y].isHead) - Number(chains[x].isHead) || chains[y].start - chains[x].start || span(x) - span(y);
    });
  // An own stack: branches of branches of branches can go deep.
  const todo: { i: number; base: number; dir: number }[] = [];
  const queue = (of: number, base: number, dir: number) => {
    for (const i of inOrder(children[of]).reverse()) todo.push({ i, base, dir: dir || (states[i] === 'merged' ? -1 : 1) });
  };
  queue(n, 0, 0);
  if (main >= 0) queue(main, 0, 0);
  while (todo.length) {
    const { i, base, dir } = todo.pop()!;
    place(i, base, dir);
    queue(i, row[i], dir);
  }

  let min = 0;
  let max = 0;
  const byRow = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    if (!shown(i)) continue;
    min = Math.min(min, row[i]);
    max = Math.max(max, row[i]);
    const list = byRow.get(row[i]);
    if (list) list.push(i);
    else byRow.set(row[i], [i]);
  }
  for (const list of byRow.values()) {
    list.sort((x, y) => chains[x].start - chains[y].start);
    for (let k = 0; k + 1 < list.length; k++) room[list[k]] = chains[list[k + 1]].start - chains[list[k]].end;
  }
  return { row, room, min, max };
}
