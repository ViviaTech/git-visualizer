import { describe, expect, it } from 'vitest';
import { Distances, QUIET_AFTER, branchStates } from '../src/core/branches';
import { computeLayout } from '../src/core/layout';
import { mapLanes } from '../src/core/mapLanes';
import type { GraphData, RepoSnapshot } from '../src/core/types';
import { Camera, MAX_KY, MIN_KY } from '../src/webview/map/camera';
import { isRelease, truncate, wrap } from '../src/webview/map/render';
import { periodsOf } from '../src/webview/map/timeline';

const NOW = 1_800_000_000;
const DAY = 86400;

/** Commits are given oldest first, as [hash, parents, days ago]. */
function graph(spec: [string, string, number?][], refs: Record<string, string>, head = 'main', tags: Record<string, string> = {}): GraphData {
  const snap: RepoSnapshot = {
    commits: spec.map(([hash, parents, ago], i) => ({ hash, parents: parents ? parents.split(' ') : [], author: 'Ana', email: 'a@x', time: NOW - (ago ?? 1) * DAY + i, subject: hash })).reverse(),
    refs: [
      ...Object.entries(refs).map(([name, hash]) => ({ name, hash, kind: 'branch' as const })),
      ...Object.entries(tags).map(([name, hash]) => ({ name, hash, kind: 'tag' as const })),
    ],
    head: refs[head],
    headBranch: head,
    truncated: false,
  };
  return computeLayout(snap, 'r');
}
const at = (g: GraphData, name: string) => g.chains.findIndex((c) => c.name === name);
const arrange = (g: GraphData, skip?: Set<number>, label?: (i: number) => number) => mapLanes(g, { states: branchStates(g, NOW), skip, label });

describe('branch states', () => {
  const g = graph(
    [['a', '', 90], ['old', 'a', 60], ['x1', 'a', 50], ['m', 'a x1', 40], ['new', 'm', 2], ['tagged', 'a', 70], ['b', 'm', 1]],
    { main: 'b', stale: 'old', fresh: 'new', done: 'x1' },
    'main',
    { 'v0-old': 'tagged' },
  );
  const states = branchStates(g, NOW);

  it('tells work in progress from what is finished or forgotten', () => {
    expect(states[at(g, 'main')]).toBe('main');
    expect(states[at(g, 'fresh')]).toBe('active');
    expect(states[at(g, 'stale')]).toBe('quiet');
    expect(states[at(g, 'done')]).toBe('merged');
    expect(states[at(g, 'v0-old')]).toBe('loose');
  });

  it('never calls the branch you are on quiet or merged', () => {
    const h = graph([['a', '', 90], ['x1', 'a', 80], ['m', 'a x1', 70]], { main: 'm', mine: 'x1' }, 'mine');
    expect(NOW - h.commits[h.head].time).toBeGreaterThan(QUIET_AFTER);
    expect(branchStates(h, NOW)[at(h, 'mine')]).toBe('active');
  });

  it('keeps a branch open when more was added after a merge', () => {
    const h = graph([['a', ''], ['x1', 'a'], ['m', 'a x1'], ['x2', 'x1']], { main: 'm', feat: 'x2' });
    expect(branchStates(h, NOW)[at(h, 'feat')]).toBe('active');
  });
});

describe('distance to main', () => {
  it('counts what each side is missing', () => {
    // main took x1 with it, so only x2 is ahead. The merge and b are behind.
    const g = graph([['a', ''], ['x1', 'a'], ['m', 'a x1'], ['x2', 'x1'], ['b', 'm']], { main: 'b', feat: 'x2' });
    const d = new Distances(g);
    expect(d.of(at(g, 'feat'))).toEqual({ ahead: 1, behind: 2 });
    expect(d.of(at(g, 'main'))).toBeNull();
  });

  it('says nothing about history that never meets main', () => {
    const g = graph([['a', ''], ['b', 'a'], ['p', '']], { main: 'b', pages: 'p' });
    expect(new Distances(g).of(at(g, 'pages'))).toBeNull();
  });
});

describe('rows on the map', () => {
  it('puts merged branches above main and open ones below', () => {
    const g = graph([['a', ''], ['x1', 'a'], ['m', 'a x1'], ['y1', 'm'], ['b', 'm']], { main: 'b', done: 'x1', open: 'y1' });
    const { row, min, max } = arrange(g);
    expect(row[at(g, 'main')]).toBe(0);
    expect(row[at(g, 'done')]).toBe(-1);
    expect(row[at(g, 'open')]).toBe(1);
    expect([min, max]).toEqual([-1, 1]);
  });

  it('nests open branches, so none of their lines cross', () => {
    // Four branches that all still run, each started later than the one before.
    const spec: [string, string][] = [['m0', '']];
    for (let i = 1; i <= 8; i++) spec.push([`m${i}`, `m${i - 1}`]);
    for (const k of [1, 3, 5, 7]) for (let j = k; j <= 9; j++) spec.push([`b${k}_${j}`, j === k ? `m${k}` : `b${k}_${j - 1}`]);
    const g = graph(spec, { main: 'm8', b1: 'b1_9', b3: 'b3_9', b5: 'b5_9', b7: 'b7_9' });
    const { row } = arrange(g);
    expect(['b7', 'b5', 'b3', 'b1'].map((n) => row[at(g, n)])).toEqual([1, 2, 3, 4]);
  });

  it('shares a row when there is room, but not when a name needs it', () => {
    const spec: [string, string][] = [['m00', '']];
    for (let i = 1; i <= 20; i++) spec.push([`m${String(i).padStart(2, '0')}`, `m${String(i - 1).padStart(2, '0')}`]);
    spec.push(['x', 'm03'], ['y', 'm12']);
    const g = graph(spec, { main: 'm20', x: 'x', y: 'y' });
    const roomy = arrange(g);
    expect(roomy.row[at(g, 'x')]).toBe(roomy.row[at(g, 'y')]);
    expect(roomy.room[at(g, 'x')]).toBe(g.chains[at(g, 'y')].start - g.chains[at(g, 'x')].end);
    const tight = arrange(g, undefined, () => 12);
    expect(tight.row[at(g, 'x')]).not.toBe(tight.row[at(g, 'y')]);
  });

  it('never puts two branches on top of each other', () => {
    let seed = 5;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const spec: [string, string][] = [['c0', '']];
    const tips = ['c0'];
    for (let i = 1; i < 400; i++) {
      const k = rnd(tips.length);
      const other = rnd(tips.length);
      const merge = rnd(5) === 0 && other !== k;
      spec.push([`c${i}`, merge ? `${tips[k]} ${tips[other]}` : tips[k]]);
      if (rnd(6) === 0) tips.push(`c${i}`);
      else tips[k] = `c${i}`;
    }
    const g = graph(spec, Object.fromEntries([...new Set(tips)].map((t, i) => [i ? `b${i}` : 'main', t])));
    const { row } = arrange(g);
    g.chains.forEach((a, i) => {
      expect(row[i] === 0).toBe(a.isMain);
      g.chains.slice(i + 1).forEach((b, k) => {
        if (row[i] === row[i + 1 + k]) expect(a.end < b.start || b.end < a.start).toBe(true);
      });
    });
  });

  it('closes the gap when branches are hidden', () => {
    const g = graph([['a', ''], ['x1', 'a'], ['y1', 'a'], ['b', 'a']], { main: 'b', x: 'x1', y: 'y1' });
    expect(arrange(g).max).toBe(2);
    const { row, max } = arrange(g, new Set([at(g, 'x')]));
    expect(max).toBe(1);
    expect(row[at(g, 'y')]).toBe(1);
  });

  it('manages without commits, and without main', () => {
    expect(mapLanes(graph([], {}), { states: [] })).toMatchObject({ min: 0, max: 0 });
  });
});

describe('zooming', () => {
  it('keeps the point under the mouse still, and rows readable', () => {
    const cam = new Camera();
    cam.set({ kx: 1, ky: 1, tx: 120, ty: 80 });
    for (const f of [0.01, 3, 40, 200]) {
      const world = [(300 - cam.tx) / cam.kx, (200 - cam.ty) / cam.ky];
      cam.set(cam.zoomedAt(300, 200, f));
      expect(world[0] * cam.kx + cam.tx).toBeCloseTo(300);
      expect(world[1] * cam.ky + cam.ty).toBeCloseTo(200);
      expect(cam.ky).toBeGreaterThanOrEqual(MIN_KY);
      expect(cam.ky).toBeLessThanOrEqual(MAX_KY);
    }
  });

  it('ends where it began after zooming out and back in', () => {
    const cam = new Camera();
    for (let i = 0; i < 40; i++) cam.set(cam.zoomedAt(300, 200, 0.9));
    expect(cam.ky).toBeCloseTo(MIN_KY);
    for (let i = 0; i < 40; i++) cam.set(cam.zoomedAt(300, 200, 1 / 0.9));
    expect(cam.kx).toBeCloseTo(1);
    expect(cam.ky).toBeCloseTo(1);
  });

  it('stretches time without moving the rows', () => {
    const cam = new Camera();
    cam.set({ kx: 1, ky: 1.2, tx: 50, ty: 80 });
    expect(cam.stretchedAt(300, 2)).toEqual({ kx: 2, ky: 1.2, tx: -200, ty: 80 });
  });
});

describe('text on the map', () => {
  /** Every character is one wide. */
  const ctx = { measureText: (t: string) => ({ width: t.length }) as TextMetrics };

  it('breaks messages between words and shortens what is left', () => {
    expect(wrap(ctx, 'Fix the login page on phones', 12, 3)).toEqual(['Fix the', 'login page', 'on phones']);
    expect(wrap(ctx, 'Fix the login page on phones', 12, 2)).toEqual(['Fix the', 'login page…']);
    expect(wrap(ctx, 'Internationalization', 8, 2)).toEqual(['Interna…']);
    expect(wrap(ctx, '', 8, 2)).toEqual([]);
    expect(truncate(ctx, 'feat/login', 6)).toBe('feat/…');
  });

  it('knows full versions from previews', () => {
    expect(['v1.2.0', '2.0', 'release-3.1'].map(isRelease)).toEqual([true, true, true]);
    expect(['v1.2.0-canary.3', 'nightly', 'v2.0.0-rc1'].map(isRelease)).toEqual([false, false, false]);
  });

  it('groups commits by day, newest first', () => {
    const noon = (day: number) => new Date(2024, 0, day, 12).getTime() / 1000;
    expect(periodsOf([noon(1), noon(1), noon(3), noon(4)], 'day').map(({ hi, lo }) => [hi, lo])).toEqual([[3, 3], [2, 2], [1, 0]]);
    expect(periodsOf([noon(1), noon(1), noon(3), noon(4)], 'month')).toHaveLength(1);
  });
});
