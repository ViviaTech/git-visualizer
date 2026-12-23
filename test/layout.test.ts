import { describe, expect, it } from 'vitest';
import { computeLayout } from '../src/core/layout';
import type { RawCommit, RawRef, RepoSnapshot } from '../src/core/types';

/** Builds a snapshot from a compact description. Commits are given oldest first. */
function snap(
  spec: [hash: string, parents: string, subject?: string][],
  refs: [name: string, hash: string, kind?: RawRef['kind']][],
  head: string | null = null,
  headBranch: string | null = 'main',
): RepoSnapshot {
  const commits: RawCommit[] = spec.map(([hash, parents, subject], i) => ({
    hash: hash.padEnd(7, '0'),
    parents: parents ? parents.split(' ').map((p) => p.padEnd(7, '0')) : [],
    author: 'A',
    email: 'a@x',
    time: 1000 + i,
    subject: subject ?? hash,
  }));
  return {
    commits: commits.reverse(),
    refs: refs.map(([name, hash, kind]) => ({ name, hash: hash.padEnd(7, '0'), kind: kind ?? 'branch' })),
    head: head ? head.padEnd(7, '0') : null,
    headBranch,
    truncated: false,
  };
}

type G = ReturnType<typeof computeLayout>;
const commit = (g: G, h: string) => g.commits.find((c) => c.hash === h.padEnd(7, '0'))!;
const chainOf = (g: G, h: string) => g.chains[commit(g, h).chain];

describe('computeLayout', () => {
  it('puts a linear history on the main lane with growing generations', () => {
    const g = computeLayout(snap([['a1', ''], ['b2', 'a1'], ['c3', 'b2']], [['main', 'c3']], 'c3'), 'r');
    expect(g.commits.map((c) => c.gen)).toEqual([0, 1, 2]);
    expect(g.chains).toHaveLength(1);
    expect(g.chains[0]).toMatchObject({ name: 'main', lane: 0, isMain: true, isHead: true, size: 3 });
    expect(g.head).toBe(2);
    expect(g.maxGen).toBe(2);
  });

  it('lets parallel branches share generations so the map stays compact', () => {
    const g = computeLayout(
      snap([['a1', ''], ['b2', 'a1'], ['f1', 'a1'], ['c3', 'b2'], ['f2', 'f1']], [['main', 'c3'], ['feat', 'f2']]),
      'r',
    );
    expect(commit(g, 'f1').gen).toBe(commit(g, 'b2').gen);
    expect(commit(g, 'f2').gen).toBe(commit(g, 'c3').gen);
    const feat = chainOf(g, 'f2');
    expect(feat.name).toBe('feat');
    expect(feat.lane).not.toBe(0);
    expect(feat.start).toBe(0); // the fork line starts at a1
  });

  it('names a deleted merged branch from the merge message', () => {
    const g = computeLayout(
      snap([['a1', ''], ['x1', 'a1'], ['x2', 'x1'], ['m1', 'a1 x2', "Merge branch 'feat/login'"]], [['main', 'm1']]),
      'r',
    );
    expect(chainOf(g, 'x2')).toMatchObject({ name: 'feat/login', nameSource: 'merge', merged: true, end: 3 });
    expect(g.edges.filter((e) => e.merge)).toHaveLength(1);
  });

  it('reuses a lane after a branch is merged', () => {
    const g = computeLayout(
      snap(
        [
          ['a1', ''],
          ['p1', 'a1'],
          ['m1', 'a1 p1', "Merge branch 'one'"],
          ['b2', 'm1'],
          ['c3', 'b2'],
          ['q1', 'b2'],
          ['d4', 'c3'],
        ],
        [['main', 'd4'], ['two', 'q1']],
      ),
      'r',
    );
    expect(chainOf(g, 'p1').lane).toBe(chainOf(g, 'q1').lane);
  });

  it('stacks overlapping branches on alternating sides', () => {
    const g = computeLayout(
      snap([['a1', ''], ['x1', 'a1'], ['y1', 'a1'], ['z1', 'a1'], ['b2', 'a1']], [['main', 'b2'], ['x', 'x1'], ['y', 'y1'], ['z', 'z1']]),
      'r',
    );
    const lanes = ['x1', 'y1', 'z1'].map((h) => chainOf(g, h).lane).sort((a, b) => a - b);
    expect(lanes).toEqual([-2, -1, 1]);
  });

  it('cuts a long merge line and frees the lane', () => {
    // A branch with one commit near the start, merged after a long run on main.
    const spec: [string, string, string?][] = [['a0', ''], ['x1', 'a0']];
    let prev = 'a0';
    for (let i = 1; i <= 30; i++) {
      spec.push([`m${String(i).padStart(2, "0")}`, prev]);
      prev = `m${String(i).padStart(2, "0")}`;
    }
    spec.push(['mg', `${prev} x1`, "Merge branch 'slow'"]);
    spec.push(['y1', 'm20']); // a later branch that could use the freed lane
    const long = computeLayout(snap(spec, [['main', 'mg'], ['late', 'y1']]), 'r', { shorten: false });
    const short = computeLayout(snap(spec, [['main', 'mg'], ['late', 'y1']]), 'r', { shorten: true, longGap: 10, stub: 2 });

    expect(long.edges.find((e) => e.merge)!.cut).toBe(false);
    expect(chainOf(long, 'x1').lane).not.toBe(chainOf(long, 'y1').lane);

    expect(short.edges.find((e) => e.merge)!.cut).toBe(true);
    expect(chainOf(short, 'x1').end).toBe(commit(short, 'x1').gen + 2);
    expect(chainOf(short, 'x1').lane).toBe(chainOf(short, 'y1').lane);
  });

  it('builds a timeline that never goes back in time', () => {
    const g = computeLayout(snap([['a1', ''], ['b2', 'a1'], ['c3', 'b2']], [['main', 'c3']]), 'r');
    expect(g.genTime).toEqual([1000, 1001, 1002]);
  });

  it('marks a detached HEAD chain', () => {
    const g = computeLayout(snap([['a1', ''], ['b2', 'a1'], ['d1', 'a1']], [['main', 'b2']], 'd1', null), 'r');
    expect(chainOf(g, 'd1')).toMatchObject({ name: 'HEAD', isHead: true, kind: 'head' });
  });

  it('ignores parents that were not loaded', () => {
    const g = computeLayout(snap([['b2', 'zz'], ['c3', 'b2']], [['main', 'c3']]), 'r');
    expect(g.commits[0].parents).toEqual([]);
    expect(g.commits[0].gen).toBe(0);
    expect(g.chains).toHaveLength(1);
  });

  it('handles an empty repository', () => {
    const g = computeLayout({ commits: [], refs: [], head: null, headBranch: 'main', truncated: false }, 'r');
    expect(g.commits).toEqual([]);
    expect(g.chains).toEqual([]);
    expect(g.head).toBe(-1);
    expect(g.genTime).toEqual([]);
  });
  it('puts a branch of a branch next to its parent, not across main', () => {
    // x, y and w all start from main and fill the lanes next to it. z starts from x.
    const spec: [string, string][] = [
      ['a1', ''], ['b2', 'a1'],
      ['x1', 'a1'], ['y1', 'a1'], ['w1', 'a1'],
      ['x2', 'x1'], ['y2', 'y1'], ['w2', 'w1'],
      ['z1', 'x2'], ['z2', 'z1'],
      // x, y and w get newer tips than z, so they claim their commits first.
      ['x3', 'x2'], ['y3', 'y2'], ['w3', 'w2'],
    ];
    const refs: [string, string][] = [['main', 'b2'], ['x', 'x3'], ['y', 'y3'], ['w', 'w3'], ['z', 'z2']];
    const near = computeLayout(snap(spec, refs), 'r');
    const old = computeLayout(snap(spec, refs), 'r', { shorten: true, nearNeighbours: false });
    const x = chainOf(near, 'x1').lane;
    expect(Math.abs(chainOf(near, 'z1').lane - x)).toBeLessThan(Math.abs(chainOf(old, 'z1').lane - chainOf(old, 'x1').lane));
    expect(Math.sign(chainOf(near, 'z1').lane)).toBe(Math.sign(x));
  });
});

describe('history that is not connected to main', () => {
  const spec = (n: number): [string, string][] => Array.from({ length: n }, (_, i) => [`m${String(i).padStart(3, '0')}`, i ? `m${String(i - 1).padStart(3, '0')}` : '']);

  it('puts an orphan branch next to the commits of its time, and leaves the dates alone', () => {
    // A gh-pages branch that starts after thirty commits on main.
    const main = spec(40);
    const g = computeLayout(snap([...main.slice(0, 30), ['d1', ''], ...main.slice(30), ['d2', 'd1']], [['main', 'm039'], ['gh-pages', 'd2']], 'm039'), 'r');
    expect(commit(g, 'd1').gen).toBe(30);
    expect(commit(g, 'd2').gen).toBe(40);
    expect(commit(g, 'm010').gen).toBe(10);
    expect(g.genTime[0]).toBe(1000);
    expect(g.genTime[10]).toBe(1010);
    expect(g.genTime[39]).toBe(commit(g, 'm039').time);
  });

  it('does not let one recent commit on another branch change the dates of old ones', () => {
    const s = snap([...spec(20), ['x1', 'm002']], [['main', 'm019'], ['x', 'x1']], 'm019');
    s.commits.find((c) => c.hash === 'x100000')!.time = 9e8;
    expect(computeLayout(s, 'r').genTime[3]).toBe(1003);
  });

  it('keeps counting time on a branch that is ahead of main', () => {
    const g = computeLayout(snap([...spec(3), ['x1', 'm002'], ['x2', 'x1']], [['main', 'm002'], ['x', 'x2']], 'x2', 'x'), 'r');
    expect(g.genTime).toEqual([1000, 1001, 1002, 1003, 1004]);
  });
});
