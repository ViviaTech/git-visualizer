import { describe, expect, it } from 'vitest';
import { Distances, QUIET_AFTER, branchStates, mergeBase } from '../src/core/branches';
import { computeLayout } from '../src/core/layout';
import { findOverlaps, openRanges, rangeKey, rangeOf } from '../src/core/overlap';
import type { GraphData, RepoSnapshot } from '../src/core/types';
import { keyOf } from '../src/webview/list/groups';
import { Camera, MAX_COL, between } from '../src/webview/map/camera';
import { ticks } from '../src/webview/map/overview';
import { isRelease, perCard, wrap } from '../src/webview/map/render';
import { branchRows, endsOf, isFinished, peopleRows } from '../src/webview/map/rows';
import { cardNames, dayAt, pause, posAt, stretches, timeAxis, unitAt } from '../src/webview/map/time';
import { fit } from '../src/webview/paint';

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

const HIDE_NONE = new Set<number>();
/** The map of a history: how wide everything is, and which row it gets. */
function place(g: GraphData, skip: Set<number> = HIDE_NONE) {
  const states = branchStates(g, NOW);
  const axis = timeAxis(g, { skip, now: NOW });
  const ends = endsOf(g);
  return { axis, states, ends, ...branchRows(g, states, axis, ends, skip) };
}

/** Branches that fork and merge all over the place, a few commits a day. */
function busy(count: number): GraphData {
  let seed = 5;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const spec: [string, string, number][] = [['c0', '', count / 4]];
  const tips = ['c0'];
  for (let i = 1; i < count; i++) {
    const k = rnd(tips.length);
    const other = rnd(tips.length);
    const merge = rnd(5) === 0 && other !== k;
    spec.push([`c${i}`, merge ? `${tips[k]} ${tips[other]}` : tips[k], Math.floor((count - i) / 4)]);
    if (rnd(6) === 0) tips.push(`c${i}`);
    else tips[k] = `c${i}`;
  }
  return graph(spec, Object.fromEntries([...new Set(tips)].map((t, i) => [i ? `b${i}` : 'main', t])));
}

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

describe('time on the map', () => {
  const g = busy(400);
  const { axis } = place(g);

  it('has every commit under its own day', () => {
    g.commits.forEach((c, i) => {
      const day = axis.days.find((d) => d.x0 <= axis.pos[i] && axis.pos[i] <= d.x1)!;
      expect(keyOf(day.time, 'day')).toBe(keyOf(c.time, 'day'));
      expect(i >= day.first && i <= day.last).toBe(true);
    });
    expect(axis.days.reduce((n, d) => n + d.count, 0)).toBe(400);
  });

  it('runs from old to new, with room for each commit of a branch', () => {
    for (const e of g.edges) expect(axis.pos[e.c] - axis.pos[e.p]).toBeGreaterThanOrEqual(1);
    const taken = new Set(g.commits.map((c, i) => `${c.chain} ${axis.pos[i]}`));
    expect(taken.size).toBe(400);
  });

  it('squeezes the time nobody worked, but not to nothing', () => {
    const gap = (days: number) => {
      const { days: [a, b] } = place(graph([['a', '', days + 1], ['b', 'a', 0]], { main: 'b' })).axis;
      return b.x0 - a.x1;
    };
    expect(gap(0)).toBe(0);
    expect(gap(2)).toBeGreaterThan(gap(0));
    expect(gap(30)).toBeGreaterThan(gap(2));
    expect(gap(3000)).toBeLessThan(3);
  });

  it('leaves out hidden branches, and the days only they had', () => {
    const h = graph([['a', '', 9], ['x', 'a', 5], ['b', 'a', 1]], { main: 'b', x: 'x' });
    const { axis } = place(h, new Set([at(h, 'x')]));
    expect(axis.days).toHaveLength(2);
    expect(axis.pos.map((p) => Number(Number.isNaN(p)))).toEqual(Float64Array.of(0, 1, 0));
  });

  it('never puts two commits of one person on top of each other', () => {
    // Two branches on the same day: next to each other as branches, one after the other for a person.
    const h = graph([['a', ''], ['x', 'a'], ['y', 'a']], { main: 'a', x: 'x', y: 'y' });
    const steps = (rowOf?: () => number) => new Set(timeAxis(h, { rowOf, now: NOW }).pos).size;
    expect(steps()).toBe(2);
    expect(steps(() => 0)).toBe(3);
  });

  it('knows the real day of each position, and back', () => {
    for (let x = 0; x <= axis.length; x += axis.length / 97) expect(posAt(axis, dayAt(axis, x))).toBeCloseTo(x, 5);
    const quiet = place(graph([['a', '', 101], ['b', 'a', 0]], { main: 'b' })).axis;
    const middle = (quiet.days[0].x1 + quiet.days[1].x0) / 2;
    expect(dayAt(quiet, middle) - keyOf(quiet.days[0].time, 'day')).toBeCloseTo(51);
  });

  it('goes from days to weeks, months and years while zooming out', () => {
    const long = place(busy(4000)).axis;
    const units = [30, 8, 1.6, 0.05].map((col) => unitAt(long, col));
    expect(units).toEqual(['day', 'week', 'month', 'year']);
    expect(stretches(long, 'year').reduce((n, s) => n + s.count, 0)).toBe(4000);
  });

  it('says less when there is less room', () => {
    const noon = (month: number, day: number) => new Date(2026, month, day, 12).getTime() / 1000;
    const now = noon(5, 20);
    expect(cardNames(noon(4, 6), 'day', now)).toEqual(['Wednesday 6', 'Wed 6', '6']);
    expect(cardNames(now, 'day', now)[0]).toBe('Today');
    expect(cardNames(noon(4, 6), 'month', now)).toEqual(['May', 'May']);
    expect(cardNames(noon(4, 6), 'year', now)).toEqual(['2026', '’26']);
    expect(pause(noon(4, 6), noon(4, 7), false)).toBe('');
    expect(pause(noon(4, 6), noon(4, 9), false)).toBe('2 days');
    expect(pause(noon(1, 6), noon(4, 9), true)).toBe('3mo');
  });

  it('counts the commits of a row per card', () => {
    const h = graph([['a', '', 3], ['b', 'a', 3], ['c', 'b', 1]], { main: 'c' });
    const { axis } = place(h);
    expect(perCard([0, 1, 2], axis.pos, axis.days).map((m) => m.commits)).toEqual([[0, 1], [2]]);
  });
});

describe('rows on the map', () => {
  it('has finished work above main, open work below it, and quiet work at the bottom', () => {
    const g = graph(
      [['a', '', 60], ['q1', 'a', 50], ['x1', 'a', 9], ['m', 'a x1', 8], ['y1', 'm', 5], ['b', 'm', 4]],
      { main: 'b', done: 'x1', open: 'y1', old: 'q1' },
    );
    const { y, named, quietAt } = place(g);
    expect(y[at(g, 'done')]).toBeLessThan(y[at(g, 'main')]);
    expect(named.map((i) => g.chains[i].name)).toEqual(['main', 'open', 'old']);
    expect(quietAt).toBeGreaterThan(y[at(g, 'open')]);
    expect(quietAt).toBeLessThan(y[at(g, 'old')]);
  });

  it('nests open branches, so none of their lines cross', () => {
    // Four branches that all still run, each started later than the one before.
    const spec: [string, string][] = [['m0', '']];
    for (let i = 1; i <= 8; i++) spec.push([`m${i}`, `m${i - 1}`]);
    for (const k of [1, 3, 5, 7]) for (let j = k; j <= 9; j++) spec.push([`b${k}_${j}`, j === k ? `m${k}` : `b${k}_${j - 1}`]);
    const refs = { main: 'm8', b1: 'b1_9', b3: 'b3_9', b5: 'b5_9', b7: 'b7_9' };
    const names = (g: GraphData) => place(g).named.map((i) => g.chains[i].name);
    expect(names(graph(spec, refs))).toEqual(['main', 'b7', 'b5', 'b3', 'b1']);
    // The one you are on is always next to main.
    expect(names(graph(spec, refs, 'b3'))).toEqual(['main', 'b3', 'b7', 'b5', 'b1']);
  });

  it('puts a branch of a branch right below it, and what went into it on top of it', () => {
    const g = graph(
      [['a', ''], ['d1', 'a'], ['f1', 'd1'], ['d2', 'd1 f1'], ['s1', 'd2'], ['d3', 'd2'], ['b', 'a'], ['z1', 'b']],
      { main: 'b', dev: 'd3', feat: 'f1', sub: 's1', last: 'z1' },
    );
    const { y, named } = place(g);
    expect(named.map((i) => g.chains[i].name)).toEqual(['main', 'last', 'dev', 'sub']);
    expect(y[at(g, 'feat')]).toBeGreaterThan(y[at(g, 'last')]);
    expect(y[at(g, 'feat')]).toBeLessThan(y[at(g, 'dev')]);
  });

  it('never puts two branches on top of each other', () => {
    const g = busy(400);
    const { y, axis, states, ends } = place(g);
    const span = (i: number) => {
      const { first, tip } = g.chains[i];
      return [ends.from[i] < 0 ? axis.pos[first] : axis.pos[ends.from[i]], isFinished(states[i]) ? (ends.into[i] < 0 ? axis.pos[tip] : axis.pos[ends.into[i]]) : Infinity];
    };
    expect(states.filter(isFinished).length).toBeGreaterThan(5);
    g.chains.forEach((_, i) => {
      expect(y[i]).toBeGreaterThan(0);
      for (let k = i + 1; k < g.chains.length; k++) {
        if (y[i] !== y[k]) continue;
        const [a, b] = [span(i), span(k)];
        expect(a[1] <= b[0] || b[1] <= a[0]).toBe(true);
      }
    });
  });

  it('closes the gap when branches are hidden', () => {
    const g = graph([['a', ''], ['x1', 'a'], ['y1', 'a'], ['b', 'a']], { main: 'b', x: 'x1', y: 'y1' });
    const all = place(g);
    const [, first, second] = all.named;
    const less = place(g, new Set([first]));
    expect(less.height).toBe(all.height - all.rowH);
    expect(less.y[second]).toBe(all.y[first]);
    expect(less.y[first]).toBeNaN();
  });

  it('gives branches more or less room, in the same order', () => {
    const g = busy(200);
    const { states, axis, ends } = place(g);
    const rows = (roomy: number) => branchRows(g, states, axis, ends, new Set(), roomy);
    const [tight, normal, wide] = [rows(0.86), rows(1), rows(1.35)];
    expect(tight.height).toBeLessThan(normal.height);
    expect(wide.height).toBeGreaterThan(normal.height);
    expect(wide.named).toEqual(tight.named);
  });

  it('manages without commits, and gives people a row in the order they come', () => {
    expect(place(graph([], {}))).toMatchObject({ named: [], quietAt: -1 });
    const { y, rowH } = peopleRows(3);
    expect(y[2] - y[1]).toBe(rowH);
  });
});

describe('zooming', () => {
  it('keeps the time under the mouse still, and stops when messages fit', () => {
    const cam = new Camera();
    cam.set({ col: 10, tx: 120, top: 80 });
    for (const f of [0.01, 3, 40, 200]) {
      const step = (300 - cam.tx) / cam.col;
      cam.set(cam.zoomedAt(300, f, 0.5));
      expect(step * cam.col + cam.tx).toBeCloseTo(300);
      expect(cam.col).toBeGreaterThanOrEqual(0.5);
      expect(cam.col).toBeLessThanOrEqual(MAX_COL);
      expect(cam.top).toBe(80);
    }
  });

  it('ends where it began after zooming in and back out', () => {
    const cam = new Camera();
    cam.set({ col: 10, tx: 120, top: 0 });
    for (let i = 0; i < 10; i++) cam.set(cam.zoomedAt(300, 1.2, 0.5));
    for (let i = 0; i < 10; i++) cam.set(cam.zoomedAt(300, 1 / 1.2, 0.5));
    expect(cam.col).toBeCloseTo(10);
    expect(cam.tx).toBeCloseTo(120);
  });

  it('keeps one point still on the way', () => {
    const from = { col: 4, tx: 100, top: 0 };
    const cam = new Camera();
    cam.set(from);
    const to = cam.zoomedAt(250, 8, 1);
    const step = (250 - from.tx) / from.col;
    for (const p of [0, 0.3, 0.8, 1]) {
      const v = between(from, to, p);
      expect(step * v.col + v.tx).toBeCloseTo(250);
    }
    expect(between(from, { ...from, tx: 300 }, 0.5).tx).toBe(200);
  });
});

describe('dates below all of history', () => {
  const day = (y: number, m: number, d: number) => Date.UTC(y, m, d) / 86_400_000;

  it('are as far apart as they need to be', () => {
    const years = ticks(day(2015, 3, 1), day(2026, 3, 1), 0.2);
    expect(years.map((t) => t.text).every((t) => /^20\d\d$/.test(t))).toBe(true);
    expect(years.map((t) => t.day)).toContain(day(2020, 0, 1));
    const weeks = ticks(day(2026, 2, 1), day(2026, 3, 20), 12);
    expect(weeks.length).toBeGreaterThan(2);
    expect(weeks.every((t) => t.day >= day(2026, 2, 1) && t.day <= day(2026, 3, 20))).toBe(true);
  });
});

describe('branches that change the same files', () => {
  const g = graph(
    [['a', ''], ['m', 'a'], ['x1', 'a'], ['y1', 'm'], ['z1', 'y1'], ['y2', 'y1'], ['d1', 'a'], ['m2', 'm d1'], ['old', 'a', 80]],
    { main: 'm2', x: 'x1', y: 'y2', z: 'z1', done: 'd1', quiet: 'old' },
  );
  const id = (hash: string) => g.commits.findIndex((c) => c.hash === hash);
  const states = branchStates(g, NOW);
  const range = (name: string) => rangeOf(g, at(g, name))!;

  it('finds where two branches split', () => {
    expect(mergeBase(g, id('m2'), id('x1'))).toBe(id('a'));
    expect(mergeBase(g, id('z1'), id('y2'))).toBe(id('y1'));
    expect(mergeBase(g, id('z1'), id('x1'))).toBe(id('a'));
    const apart = graph([['a', ''], ['p', '']], { main: 'a', pages: 'p' });
    expect(mergeBase(apart, 0, 1)).toBe(-1);
  });

  it('looks at what each branch did since it left main', () => {
    expect(range('y')).toMatchObject({ from: 'm', to: 'y2' });
    expect(rangeOf(g, at(g, 'main'))).toBeNull();
    // Main has all of it by now. Compared with main before the merge, it's what it added.
    expect(rangeOf(g, at(g, 'done'))).toBeNull();
    expect(rangeOf(g, at(g, 'done'), id('m'))).toMatchObject({ from: 'a', to: 'd1' });
  });

  it('asks for open work, and for a quiet branch only when you look at it', () => {
    const names = (also: number) => openRanges(g, states, also).map((r) => g.chains[r.chain].name).sort();
    expect(names(-1)).toEqual(['x', 'y', 'z']);
    expect(names(at(g, 'quiet'))).toEqual(['quiet', 'x', 'y', 'z']);
  });

  it('says which files, but not for branches on top of each other', () => {
    const ranges = openRanges(g, states, -1);
    const files = new Map([
      [rangeKey(range('x')), ['src/a.ts', 'src/b.ts', 'package-lock.json']],
      [rangeKey(range('y')), ['src/a.ts', 'package-lock.json']],
      [rangeKey(range('z')), ['src/b.ts', 'src/a.ts', 'package-lock.json']],
    ]);
    const found = findOverlaps(g, ranges, files);
    expect(found.get(at(g, 'x'))).toEqual([
      { chain: at(g, 'z'), name: 'z', files: ['src/a.ts', 'src/b.ts'] },
      { chain: at(g, 'y'), name: 'y', files: ['src/a.ts'] },
    ]);
    // z started from y, so of course they have files in common.
    expect(found.get(at(g, 'y'))!.map((o) => o.name)).toEqual(['x']);
    expect(findOverlaps(g, ranges, new Map()).size).toBe(0);
  });
});

describe('text on the map', () => {
  /** Every character is one wide. */
  const ctx = { measureText: (t: string) => ({ width: t.length }) as TextMetrics };

  it('breaks messages between words and shortens what is left', () => {
    expect(wrap(ctx, 'Fix the login page on phones', 12, 3)).toEqual(['Fix the', 'login page', 'on phones']);
    expect(wrap(ctx, 'Fix the login page on phones', 12, 2)).toEqual(['Fix the', 'login page…']);
    expect(wrap(ctx, 'Internationalization', 9, 2)).toEqual(['Internat…']);
    expect(wrap(ctx, '', 8, 2)).toEqual([]);
    expect(fit(ctx, 'feature/login', 9)).toBe('feature/…');
  });

  it('knows full versions from previews', () => {
    expect(['v1.2.0', '2.0', 'release-3.1'].map(isRelease)).toEqual([true, true, true]);
    expect(['v1.2.0-canary.3', 'nightly', 'v2.0.0-rc1'].map(isRelease)).toEqual([false, false, false]);
  });
});
