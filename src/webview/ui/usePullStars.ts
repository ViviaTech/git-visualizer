/**
 * Collects what the galaxy needs to show squashed pull requests: which folder each
 * one changed, how many lines, and the commits it had before. Everything is asked
 * for only while the galaxy is open, and only when main is made of pull requests.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { HostMessage } from '../../core/protocol';
import { OTHER, findPulls, groupBy, groupFolders, starSize, type Group } from '../../core/pullStars';
import type { Preferences } from '../../core/settings';
import type { CommitArea, GraphData, PullCommit, PullCommits } from '../../core/types';
import type { PullLook } from '../galaxy/controller';
import { personKey } from './People';
import { post } from './vscode';

/** Far apart from each other on a dark background. Biggest group first. */
const COLORS = ['#1e90ff', '#ff7a00', '#2ecc40', '#ff2d87', '#ffc400', '#00d5e0', '#c65cff', '#ff4a3d', '#a8e000'];
const REST = '#8b95b8';
/** Commits on main without a pull request. */
const PLAIN = '#7d86a6';
const PLAIN_SIZE = 0.6;
/** Pull requests asked for at once, to count their lines. */
const CHUNK = 300;
/** Pull requests on each side of the selected one whose commits load along with it. */
const NEIGHBOURS = 6;
/** Without line counts, a changed file counts as this many lines. */
const LINES_PER_FILE = 25;

export interface LegendGroup extends Group {
  color: string;
}

export interface PullStars {
  /** Pull request number per commit, or null when branches already tell the story. */
  numbers: Int32Array | null;
  look: PullLook | null;
  legend: LegendGroup[];
  /** Part of the pull requests whose lines are counted, 0 to 1. */
  progress: number;
  /** Lines can't be counted here, so sizes come from the number of files. */
  byFiles: boolean;
  /** The group that stands out, by key, or null for all. */
  group: string | null;
  setGroup(key: string | null): void;
  /** The original commits of each pull request, by the index of the commit it became. */
  moons: Map<number, PullCommit[]>;
  /** What GitHub said about the commit's pull request. Undefined while waiting. */
  commitsOf(i: number): PullCommits | undefined;
  retry(): void;
  onMessage(m: HostMessage): void;
}

const NOTHING: LegendGroup[] = [];

export function usePullStars(graph: GraphData | null, active: boolean, selected: number, colorBy: Preferences['starColor']): PullStars {
  const [areas, setAreas] = useState<{ of: Map<string, CommitArea>; sizes: boolean } | null>(null);
  const [sizes, setSizes] = useState<Map<string, number>>(new Map());
  const [commits, setCommits] = useState<Map<number, PullCommits>>(new Map());
  const [group, setGroup] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const askedAreas = useRef<GraphData | null>(null);
  const askedSizes = useRef(new Set<string>());

  const numbers = useMemo(() => (graph ? findPulls(graph) : null), [graph]);
  /** The commits on main, oldest first. */
  const main = useMemo(() => (graph && numbers ? graph.commits.flatMap((c, i) => (graph.chains[c.chain].isMain ? [i] : [])) : []), [graph, numbers]);

  // Folders first: that's one quick question for all of history.
  useEffect(() => {
    if (!active || !graph || !numbers || askedAreas.current === graph) return;
    askedAreas.current = graph;
    const hashes = main.filter((i) => numbers[i]).map((i) => graph.commits[i].hash);
    const missing = hashes.filter((h) => !areas?.of.has(h));
    if (missing.length) post({ type: 'areas', hashes: missing });
  }, [active, graph, numbers]);

  // Then lines, newest first and a part at a time, so the galaxy fills in while you look.
  const pullCount = useMemo(() => (numbers ? main.reduce((n, i) => n + (numbers[i] ? 1 : 0), 0) : 0), [main]);
  useEffect(() => {
    if (!active || !graph || !numbers || !areas?.sizes) return;
    const next: string[] = [];
    for (let k = main.length - 1; k >= 0 && next.length < CHUNK; k--) {
      const { hash } = graph.commits[main[k]];
      if (numbers[main[k]] && !sizes.has(hash)) next.push(hash);
    }
    // Asked before and still missing means it didn't work. Files stand in for lines then.
    if (!next.length || next.every((h) => askedSizes.current.has(h))) return;
    next.forEach((h) => askedSizes.current.add(h));
    post({ type: 'sizes', hashes: next });
  }, [active, graph, numbers, areas, sizes]);

  const grouping = useMemo(() => {
    if (!graph || !numbers) return null;
    const pick = <T,>(value: (i: number) => T) => main.map((i) => (numbers[i] ? value(i) : undefined));
    if (colorBy === 'folder') return areas ? groupFolders(pick((i) => areas.of.get(graph.commits[i].hash)?.folder)) : null;
    const names = new Map<string, string>();
    const keys = pick((i) => {
      const c = graph.commits[i];
      const key = personKey(c.author, c.email);
      names.set(key, c.author || c.email);
      return key;
    });
    return groupBy(keys, (key) => names.get(key) ?? key);
  }, [graph, numbers, main, areas, colorBy]);

  const legend = useMemo<LegendGroup[]>(
    () => grouping?.groups.map((g, i) => ({ ...g, color: g.key === OTHER ? REST : COLORS[i] })) ?? NOTHING,
    [grouping],
  );
  // A group that no longer exists can't be picked.
  const picked = group !== null && legend.some((g) => g.key === group) ? group : null;

  const look = useMemo<PullLook | null>(() => {
    if (!graph || !numbers) return null;
    const n = graph.commits.length;
    const size = new Float32Array(n).fill(PLAIN_SIZE);
    const color = new Array<string>(n).fill(PLAIN);
    const shining = picked === null ? null : new Uint8Array(n);
    const groupAt = new Int16Array(graph.maxGen + 1).fill(-1);
    const wanted = legend.findIndex((g) => g.key === picked);
    const biggest: number[] = [];
    main.forEach((i, k) => {
      if (!numbers[i]) return;
      const { hash, gen } = graph.commits[i];
      const lines = sizes.get(hash) ?? (areas && !areas.sizes ? (areas.of.get(hash)?.files ?? 0) * LINES_PER_FILE : undefined);
      size[i] = starSize(lines ?? 0);
      const g = grouping?.of[k] ?? -1;
      color[i] = g >= 0 ? legend[g].color : REST;
      groupAt[gen] = g;
      if (shining && g === wanted) shining[i] = 1;
      if (lines) biggest.push(i);
    });
    biggest.sort((a, b) => size[b] - size[a] || b - a);
    const cloud = (gen: number) => {
      const count = new Array<number>(legend.length).fill(0);
      for (let g = Math.max(0, Math.floor(gen) - 14); g <= Math.min(graph.maxGen, gen + 14); g++) if (groupAt[g] >= 0) count[groupAt[g]]++;
      const top = count.reduce((best, c, g) => (legend[g].key !== OTHER && c > (count[best] ?? 0) ? g : best), -1);
      return top >= 0 ? legend[top].color : null;
    };
    return { numbers, size, color, shining, biggest, cloud };
  }, [graph, numbers, main, areas, sizes, grouping, legend, picked]);

  // The commits of the selected pull request, and of the ones around it.
  useEffect(() => {
    if (!active || !numbers || selected < 0 || !numbers[selected]) return;
    const at = main.indexOf(selected);
    const near = [numbers[selected]];
    for (let k = 1; k <= NEIGHBOURS; k++) for (const j of [main[at - k], main[at + k]]) if (j !== undefined && numbers[j]) near.push(numbers[j]);
    post({ type: 'pullCommits', numbers: near });
  }, [active, numbers, selected, round]);

  const moons = useMemo(() => {
    const out = new Map<number, PullCommit[]>();
    if (numbers) for (const i of main) if (numbers[i] && commits.get(numbers[i])?.commits.length) out.set(i, commits.get(numbers[i])!.commits);
    return out;
  }, [numbers, main, commits]);

  /** Forgets answers that may be different now, and asks again. */
  const retry = useCallback(() => {
    setCommits((c) => new Map([...c].filter(([, p]) => p.state === 'ok')));
    setRound((r) => r + 1);
  }, []);

  const onMessage = useCallback((m: HostMessage) => {
    if (m.type === 'areas') setAreas((a) => ({ of: new Map([...(a?.of ?? []), ...Object.entries(m.areas)]), sizes: m.sizes }));
    else if (m.type === 'sizes') setSizes((s) => new Map([...s, ...Object.entries(m.sizes)]));
    else if (m.type === 'pullCommits') setCommits((c) => new Map([...c, ...Object.entries(m.pulls).map(([n, p]) => [Number(n), p] as const)]));
    else if (m.type === 'signedIn') retry();
    else if (m.type === 'repoSettings') {
      // Another repository: the same number is a different pull request there.
      setCommits(new Map());
      setAreas(null);
      setGroup(null);
      askedAreas.current = null;
    }
  }, []);

  return {
    numbers,
    look,
    legend,
    progress: useMemo(() => {
      if (!graph || !numbers || !pullCount) return 1;
      return main.reduce((n, i) => n + (numbers[i] && sizes.has(graph.commits[i].hash) ? 1 : 0), 0) / pullCount;
    }, [graph, main, sizes, pullCount]),
    byFiles: !!areas && !areas.sizes,
    group: picked,
    setGroup,
    moons,
    commitsOf: (i) => (numbers?.[i] ? commits.get(numbers[i]) : undefined),
    retry,
    onMessage,
  };
}
