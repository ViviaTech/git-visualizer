/**
 * Turns a repository snapshot into a map.
 *
 * - Each commit gets a generation (one more than its newest parent). Commits
 *   on parallel branches share generations, so the map stays compact.
 * - History that isn't connected to main (like a gh-pages branch, or a branch
 *   whose start wasn't loaded) is placed next to main's commits of that time.
 * - Each chain of first-parent commits gets a lane (row). Lanes are reused
 *   once a branch is done, so 45 branches don't need 45 rows.
 * - With `shorten` on, a fork or merge line that would cross a long stretch
 *   of the map is cut into two stubs, and the lane in between is freed.
 */
import { branchNameFromMergeSubject } from './parse';
import type { GraphChain, GraphCommit, GraphData, GraphEdge, GraphRef, LayoutOptions, RawRef, RepoSnapshot } from './types';

const MAIN_NAMES = ['main', 'master', 'trunk', 'develop', 'dev'];
export const DEFAULT_LONG_GAP = 24;
export const DEFAULT_STUB = 3;
/** Generations kept free after HEAD, where the "uncommitted changes" marker goes. */
const HEAD_ROOM = 2;

interface WorkChain {
  name: string;
  nameSource: GraphChain['nameSource'];
  kind: GraphChain['kind'];
  /** Commit indices, newest first while claiming, oldest first after. */
  cols: number[];
  priority: number;
  start: number;
  end: number;
  merged: boolean;
}

export function findMainRef(refs: RawRef[], headBranch: string | null): RawRef | undefined {
  for (const n of MAIN_NAMES) {
    const r = refs.find((x) => x.kind === 'branch' && x.name === n);
    if (r) return r;
  }
  for (const n of MAIN_NAMES) {
    const r = refs.find((x) => x.kind === 'remote' && x.name.endsWith('/' + n));
    if (r) return r;
  }
  if (headBranch) return refs.find((x) => x.kind === 'branch' && x.name === headBranch);
  return undefined;
}

export function computeLayout(snap: RepoSnapshot, repoName: string, opts: LayoutOptions = { shorten: true }): GraphData {
  const longGap = opts.longGap ?? DEFAULT_LONG_GAP;
  const stub = opts.stub ?? DEFAULT_STUB;

  // Git gives newest first with children before parents; reversed, every
  // parent comes before its children.
  const raw = [...snap.commits].reverse();
  const index = new Map<string, number>();
  raw.forEach((c, i) => index.set(c.hash, i));

  const commits: GraphCommit[] = raw.map((c) => ({
    hash: c.hash,
    parents: c.parents.map((p) => index.get(p)).filter((p): p is number => p !== undefined),
    author: c.author,
    email: c.email,
    time: c.time,
    subject: c.subject,
    chain: -1,
    gen: 0,
  }));
  const n = commits.length;
  const head = snap.head ? index.get(snap.head) ?? -1 : -1;

  // The first parent is what makes a chain. If it wasn't loaded (history cut
  // off), the commit starts a chain.
  const firstParent = raw.map((c) => (c.parents.length ? index.get(c.parents[0]) ?? -1 : -1));

  // --- 1. Claim chains, most important refs first ---------------------------
  const mainRef = findMainRef(snap.refs, snap.headBranch);
  const tipTime = (r: RawRef) => {
    const i = index.get(r.hash);
    return i === undefined ? -Infinity : commits[i].time;
  };
  const ordered: { ref: RawRef; priority: number }[] = [];
  const seen = new Set<RawRef>();
  const push = (r: RawRef | undefined, priority: number) => {
    if (r && !seen.has(r) && index.has(r.hash)) {
      seen.add(r);
      ordered.push({ ref: r, priority });
    }
  };
  push(mainRef, 5);
  if (snap.headBranch) {
    push(snap.refs.find((r) => r.kind === 'branch' && r.name === snap.headBranch), 4);
  } else if (snap.head && index.has(snap.head)) {
    push({ name: 'HEAD', kind: 'head', hash: snap.head }, 4);
  }
  const byRecent = (a: RawRef, b: RawRef) => tipTime(b) - tipTime(a);
  snap.refs.filter((r) => r.kind === 'branch').sort(byRecent).forEach((r) => push(r, 3));
  snap.refs.filter((r) => r.kind === 'remote').sort(byRecent).forEach((r) => push(r, 2));
  snap.refs.filter((r) => r.kind === 'tag').sort(byRecent).forEach((r) => push(r, 1));

  const chains: WorkChain[] = [];
  const claim = (tip: number, name: string, nameSource: WorkChain['nameSource'], kind: WorkChain['kind'], priority: number) => {
    if (commits[tip].chain !== -1) return;
    const id = chains.length;
    const cols: number[] = [];
    let c = tip;
    while (c !== -1 && commits[c].chain === -1) {
      commits[c].chain = id;
      cols.push(c);
      c = firstParent[c];
    }
    chains.push({ name, nameSource, kind, cols, priority, start: 0, end: 0, merged: false });
  };
  for (const { ref, priority } of ordered) {
    claim(index.get(ref.hash)!, ref.name, 'ref', ref.kind, priority);
  }
  // Whatever is left belongs to branches that were merged and then deleted.
  for (let i = n - 1; i >= 0; i--) {
    if (commits[i].chain === -1) claim(i, '', 'none', 'anon', 0);
  }
  const mainChain = mainRef && index.has(mainRef.hash) ? commits[index.get(mainRef.hash)!].chain : chains.length ? 0 : -1;

  // Generations. `commits` runs by date with parents first, so the last commit of
  // main seen so far says how far main was when an unconnected commit was made.
  const adrift = new Uint8Array(n);
  let mainGen = -1;
  commits.forEach((c, i) => {
    for (const p of c.parents) c.gen = Math.max(c.gen, commits[p].gen + 1);
    if (c.chain === mainChain) mainGen = c.gen;
    else if (c.parents.every((p) => adrift[p])) {
      adrift[i] = 1;
      c.gen = Math.max(c.gen, mainGen + 1);
    }
  });

  // --- 2. Edges between lanes, and how far each lane must stay reserved ----
  for (const ch of chains) {
    ch.cols.reverse();
    ch.start = commits[ch.cols[0]].gen;
    ch.end = commits[ch.cols[ch.cols.length - 1]].gen;
  }
  const headChain = head >= 0 ? commits[head].chain : -1;
  if (headChain >= 0) chains[headChain].end += HEAD_ROOM;

  const edges: GraphEdge[] = [];
  for (let c = 0; c < n; c++) {
    commits[c].parents.forEach((p, k) => {
      const cc = commits[c].chain;
      const pc = commits[p].chain;
      if (cc === pc) return;
      const span = commits[c].gen - commits[p].gen;
      const cut = opts.shorten && span > longGap;
      edges.push({ p, c, merge: k > 0, cut });
      if (k === 0) {
        // Fork: the line runs in the new branch's lane, from the fork point to its first commit.
        const from = cut ? commits[c].gen - stub : commits[p].gen;
        chains[cc].start = Math.min(chains[cc].start, from);
      } else {
        // Merge: the line runs in the merged branch's lane, up to the merge commit.
        const to = cut ? commits[p].gen + stub : commits[c].gen;
        chains[pc].end = Math.max(chains[pc].end, to);
        chains[pc].merged = true;
        const lastOfChain = chains[pc].cols[chains[pc].cols.length - 1] === p;
        if (chains[pc].nameSource === 'none' && lastOfChain) {
          const guess = branchNameFromMergeSubject(commits[c].subject);
          if (guess) {
            chains[pc].name = guess;
            chains[pc].nameSource = 'merge';
          }
        }
      }
    });
  }
  for (const ch of chains) {
    if (!ch.name) ch.name = commits[ch.cols[ch.cols.length - 1]].hash.slice(0, 7);
  }

  // --- 3. Lanes -------------------------------------------------------------
  const lanes = new Array<number>(chains.length).fill(0);
  // Each branch takes the free lane closest to the branches it forks from and
  // merges into, so the lines between them stay short. Ties go to the lane
  // nearer main, above first. Lane 0 belongs to main.
  const neighbours: number[][] = chains.map(() => []);
  for (const e of edges) {
    if (e.cut) continue;
    const pc = commits[e.p].chain;
    const cc = commits[e.c].chain;
    neighbours[e.merge ? pc : cc].push(e.merge ? cc : pc);
  }
  const used = new Map<number, [number, number][]>();
  const free = (lane: number, start: number, end: number) =>
    (lane !== 0 || mainChain < 0) && !(used.get(lane) ?? []).some(([a, b]) => !(b < start || end < a));
  const placed = new Array<boolean>(chains.length).fill(false);
  if (mainChain >= 0) {
    used.set(0, [[chains[mainChain].start, chains[mainChain].end]]);
    placed[mainChain] = true;
  }
  const order = chains
    .map((_, i) => i)
    .filter((i) => i !== mainChain)
    .sort((a, b) => chains[a].start - chains[b].start || chains[b].priority - chains[a].priority);
  for (const i of order) {
    const ch = chains[i];
    const near = neighbours[i].filter((j) => placed[j]).map((j) => lanes[j]);
    const ideal = opts.nearNeighbours === false || !near.length ? 0 : Math.round(near.reduce((x, y) => x + y, 0) / near.length);
    let lane = ideal;
    for (let d = 0; ; d++) {
      const options = [ideal - d, ideal + d].sort((x, y) => Math.abs(x) - Math.abs(y) || x - y);
      const hit = options.find((l) => free(l, ch.start, ch.end));
      if (hit !== undefined) {
        lane = hit;
        break;
      }
    }
    if (!used.has(lane)) used.set(lane, []);
    used.get(lane)!.push([ch.start, ch.end]);
    lanes[i] = lane;
    placed[i] = true;
  }

  const outChains: GraphChain[] = chains.map((ch, i) => ({
    name: ch.name,
    nameSource: ch.nameSource,
    kind: ch.kind,
    lane: lanes[i],
    start: ch.start,
    end: ch.end,
    first: ch.cols[0],
    tip: ch.cols[ch.cols.length - 1],
    size: ch.cols.length,
    isMain: i === mainChain,
    isHead: i === headChain,
    merged: ch.merged,
  }));

  const refs: GraphRef[] = [];
  for (const r of snap.refs) {
    const c = index.get(r.hash);
    if (c !== undefined) refs.push({ name: r.name, kind: r.kind, commit: c });
  }

  let maxGen = 0;
  for (const c of commits) maxGen = Math.max(maxGen, c.gen);
  // The timeline follows main. Other branches only count past main's newest commit.
  const genTime = new Array<number>(n ? maxGen + 1 : 0).fill(0);
  const mainCols = mainChain >= 0 ? chains[mainChain].cols : [];
  const mainEnd = mainCols.length ? commits[mainCols[mainCols.length - 1]].gen : -1;
  for (const c of commits) {
    if (c.chain === mainChain || c.gen > mainEnd) genTime[c.gen] = Math.max(genTime[c.gen], c.time);
  }
  if (mainCols.length) genTime.fill(commits[mainCols[0]].time, 0, commits[mainCols[0]].gen);
  for (let g = 1; g < genTime.length; g++) genTime[g] = Math.max(genTime[g], genTime[g - 1]);

  let minLane = 0;
  let maxLane = 0;
  for (const l of lanes) {
    minLane = Math.min(minLane, l);
    maxLane = Math.max(maxLane, l);
  }

  return {
    repoName,
    commits,
    chains: outChains,
    edges,
    refs,
    head,
    headBranch: snap.headBranch,
    truncated: snap.truncated,
    maxGen,
    genTime,
    minLane,
    maxLane,
  };
}
