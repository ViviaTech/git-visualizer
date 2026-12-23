import { describe, expect, it } from 'vitest';
import { STEP, buildGalaxy, strand } from '../src/core/galaxy';
import { computeLayout } from '../src/core/layout';
import type { RawCommit, RepoSnapshot } from '../src/core/types';

/** `mainLength` commits on main, plus branches that each fork from commit `fork` and merge back later. */
function repo(mainLength: number, branches: number, fork = 2): RepoSnapshot {
  const commits: RawCommit[] = [];
  const add = (hash: string, parents: string[], subject = hash) =>
    commits.push({ hash, parents, author: 'A', email: 'a@x', time: 1000 + commits.length, subject });
  for (let i = 0; i < mainLength; i++) {
    const merges = i >= fork + 8 && i < fork + 8 + branches;
    if (merges) {
      add(`b${i}a`, [`m${fork}`]);
      add(`b${i}b`, [`b${i}a`]);
    }
    add(`m${i}`, [...(i ? [`m${i - 1}`] : []), ...(merges ? [`b${i}b`] : [])], merges ? `Merge branch 'b${i}'` : `m${i}`);
  }
  const head = `m${mainLength - 1}`;
  return { commits: commits.reverse(), refs: [{ name: 'main', kind: 'branch', hash: head }], head, headBranch: 'main', truncated: false };
}
const build = (s: RepoSnapshot) => {
  const data = computeLayout(s, 'r');
  return { data, g: buildGalaxy(data) };
};
const point = (p: Float32Array, i: number) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('buildGalaxy', () => {
  it('gives the same galaxy every time', () => {
    expect(build(repo(40, 5)).g.positions).toEqual(build(repo(40, 5)).g.positions);
  });

  it('handles an empty repository and a single commit', () => {
    const empty = build({ commits: [], refs: [], head: null, headBranch: 'main', truncated: false });
    expect(empty.g.positions.length).toBe(0);
    expect(Number.isFinite(empty.g.radius)).toBe(true);
    expect([...build(repo(1, 0)).g.positions].every(Number.isFinite)).toBe(true);
  });

  it('puts the oldest commit nearer the core than the newest', () => {
    const { data, g } = build(repo(300, 0));
    const r = (h: string) => Math.hypot(...point(g.positions, data.commits.findIndex((c) => c.hash === h)));
    expect(r('m0')).toBeLessThan(r('m299') / 2);
  });

  it('keeps neighbours on a branch about one step apart', () => {
    const { data, g } = build(repo(300, 0));
    data.commits.forEach((c, i) => {
      // The first commit is in the centre, away from the arm.
      if (!c.parents.length || c.parents[0] === g.hole) return;
      const d = dist(point(g.positions, i), point(g.positions, c.parents[0]));
      expect(d).toBeGreaterThan(STEP * 0.4);
      expect(d).toBeLessThan(STEP * 2);
    });
  });

  it('never puts two commits in the same place', () => {
    const { data, g } = build(repo(120, 40));
    let closest = Infinity;
    for (let i = 0; i < data.commits.length; i++) {
      for (let j = 0; j < i; j++) closest = Math.min(closest, dist(point(g.positions, i), point(g.positions, j)));
    }
    expect(closest).toBeGreaterThan(1);
  });

  it('puts the first commit of main in the centre and winds the line out of it', () => {
    const { data, g } = build(repo(60, 3));
    expect(data.commits[g.hole].hash).toBe('m0');
    expect(Math.hypot(...point(g.positions, g.hole))).toBe(0);
    const line = g.path(g.hole, data.commits.findIndex((c) => c.hash === 'm1'));
    const r = line.map((p) => Math.hypot(...p));
    expect(r[0]).toBe(0);
    for (let k = 1; k < r.length; k++) expect(r[k]).toBeGreaterThan(r[k - 1]);
  });

  it('keeps the line out of the first commit short next to the rest of the arm', () => {
    // Forty branches side by side, but none of them near the start.
    const { data, g } = build(repo(160, 40, 80));
    const line = g.path(g.hole, data.commits.findIndex((c) => c.hash === 'm1'));
    const length = line.slice(1).reduce((sum, p, k) => sum + dist(p, line[k]), 0);
    expect(length).toBeLessThan(STEP * 5);
    // Still, nothing but the first commit comes close to the centre.
    data.commits.forEach((_, i) => i !== g.hole && expect(Math.hypot(...point(g.positions, i))).toBeGreaterThan(15));
  });

  it('looks at every commit from outside, with newer commits to the left', () => {
    const { data, g } = build(repo(200, 0));
    for (const h of ['m20', 'm90', 'm170']) {
      const i = data.commits.findIndex((c) => c.hash === h);
      const yaw = g.outside(i);
      const [a, b] = [point(g.positions, i), point(g.positions, i + 1)];
      // The camera is farther from the centre than the commit.
      expect(Math.hypot(a[0] + Math.sin(yaw) * 10, a[2] + Math.cos(yaw) * 10)).toBeGreaterThan(Math.hypot(a[0], a[2]) + 9);
      const right = (b[0] - a[0]) * Math.cos(yaw) - (b[2] - a[2]) * Math.sin(yaw);
      expect(right).toBeLessThan(0);
    }
  });

  it('leaves room between two turns of the spiral', () => {
    const { g } = build(repo(120, 40));
    expect(g.armGap).toBeGreaterThan(g.armWidth * 2);
  });

  it('draws lines that start and end on their commits and never cut through the core', () => {
    const { data, g } = build(repo(300, 1));
    const e = data.edges.find((x) => x.merge)!;
    const line = g.path(e.p, e.c);
    expect(dist(line[0], point(g.positions, e.p))).toBeLessThan(0.01);
    expect(dist(line[line.length - 1], point(g.positions, e.c))).toBeLessThan(0.01);
    expect(Math.min(...line.map((p) => Math.hypot(p[0], p[2])))).toBeGreaterThan(5);
  });
});

describe('strand', () => {
  it('keeps main in the middle and gives every lane its own place', () => {
    expect(strand(0)).toEqual({ side: 0, up: 0 });
    const all = Array.from({ length: 21 }, (_, i) => strand(i - 10));
    for (let i = 0; i < all.length; i++) {
      for (let j = 0; j < i; j++) expect(Math.hypot(all[i].side - all[j].side, all[i].up - all[j].up)).toBeGreaterThan(4);
    }
  });
});
