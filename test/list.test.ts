import { describe, expect, it } from 'vitest';
import { computeLayout } from '../src/core/layout';
import { columnsBetween, computeListLayout } from '../src/core/listLayout';
import type { RepoSnapshot } from '../src/core/types';
import { changeBar, columnsFor, graphSize, shortCount } from '../src/webview/list/columns';
import { groupLabel, groupRows, rowDate } from '../src/webview/list/groups';
import { describeCommit } from '../src/webview/list/rows';
import { branchColor, contrast, inkOn, openPlate, quietInk, quietPlate } from '../src/webview/map/theme';

/** Three branches side by side long ago, then only main. */
function history(): RepoSnapshot {
  const commit = (hash: string, parents: string[], time: number, subject = hash) => ({ hash: hash.padEnd(7, '0'), parents: parents.map((p) => p.padEnd(7, '0')), author: 'Ana', email: 'a@x', time, subject });
  const old = [commit('a0', [], 1), commit('b1', ['a0'], 2), commit('c1', ['a0'], 3), commit('a1', ['a0'], 4), commit('m1', ['a1', 'b1'], 5), commit('m2', ['m1', 'c1'], 6)];
  const line = Array.from({ length: 40 }, (_, i) => commit(`d${i}x`, [i ? `d${i - 1}x` : 'm2'], 10 + i));
  const at = (hash: string) => hash.padEnd(7, '0');
  return {
    commits: [...old, ...line].reverse(),
    refs: [
      { name: 'main', kind: 'branch', hash: at('d39x') },
      { name: 'fix/b', kind: 'branch', hash: at('b1') },
      { name: 'v1', kind: 'tag', hash: at('m1') },
    ],
    head: at('d39x'),
    headBranch: 'main',
    truncated: false,
  };
}

describe('the list', () => {
  const data = computeLayout(history(), 'r', { shorten: false });
  const layout = computeListLayout(data);

  it('gives the graph only the room its rows need', () => {
    expect(layout.columns).toBe(3);
    expect(columnsBetween(layout, 0, 20)).toBe(1);
    expect(columnsBetween(layout, layout.rows.length - 4, layout.rows.length - 1)).toBe(3);
  });

  it('keeps room for the message at any width, moving branches closer together', () => {
    for (const width of [360, 400, 520, 700, 1200]) {
      const c = columnsFor(width);
      const g = graphSize(30, width, c);
      expect(width - c.label - c.author - c.changes - c.date - g.width).toBeGreaterThanOrEqual(150);
      expect(graphSize(1, width, c).width).toBeLessThan(40);
    }
    expect(graphSize(12, 505, columnsFor(505)).gap).toBeLessThan(graphSize(12, 1400, columnsFor(1400)).gap);
  });

  it('draws a big change longer than a small one', () => {
    const length = (a: number, d: number) => changeBar(a, d, 46).reduce((x, y) => x + y);
    expect(length(2, 2)).toBeLessThan(length(20, 20));
    expect(length(20, 20)).toBeLessThan(length(200, 200));
    expect(length(2000, 2000)).toBe(46);
    expect(length(0, 0)).toBe(0);
    // One deleted line among thousands still shows, and never more than there is.
    expect(changeBar(5000, 1, 46)[1]).toBeGreaterThanOrEqual(1);
    expect(changeBar(5, 0, 46)[1]).toBe(0);
    expect([4, 999, 1000, 1234, 9960, 25_600, 999_600, 1_500_000].map(shortCount)).toEqual(['4', '999', '1k', '1.2k', '10k', '26k', '1M', '1.5M']);
  });

  it('says in words what a row shows', () => {
    const at = (subject: string) => data.commits.findIndex((c) => c.subject === subject);
    expect(describeCommit(data, at('d39x'), { stats: [1, 1200], pull: 7 })).toMatch(/^d39x\. Ana, .*\. HEAD, you are here\. On main\. Pull request 7\. 1 line added, 1,200 deleted$/);
    expect(describeCommit(data, at('b1'), { fresh: true, stats: undefined, pull: undefined })).toMatch(/^b1\. New\. Ana, /);
    expect(describeCommit(data, at('b1'), { stats: undefined, pull: undefined })).toMatch(/On fix\/b, merged$/);
    expect(describeCommit(data, at('m1'), { stats: undefined, pull: undefined })).toMatch(/Merge commit\. On main\. Tag v1$/);
  });
});

describe('the date headings', () => {
  const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime() / 1000;
  // A Wednesday.
  const now = at(2026, 12, 23, 18);

  it('puts every row under one heading, in order', () => {
    const times = [at(2026, 12, 23, 9), at(2026, 12, 23, 8), at(2026, 12, 23, 7), at(2026, 12, 22), at(2026, 12, 22), at(2026, 12, 14), at(2026, 12, 14), at(2026, 12, 14), at(2024, 1, 28)];
    const { unit, groups } = groupRows(times, now);
    expect(unit).toBe('week');
    const busy = groupRows([...times.slice(0, 8), at(2026, 12, 14)], now);
    expect(busy.unit).toBe('day');
    expect(busy.groups).toEqual([
      { first: 0, last: 2, label: 'Today' },
      { first: 3, last: 4, label: 'Yesterday' },
      { first: 5, last: 8, label: 'Monday, 14 December' },
    ]);
    expect(groups.map((g) => g.last - g.first + 1).reduce((a, b) => a + b)).toBe(times.length);
    expect(groupRows([], now).groups).toEqual([]);
  });

  it('takes longer units when commits are far apart', () => {
    const everyWeek = Array.from({ length: 40 }, (_, i) => now - i * 7 * 86400);
    expect(groupRows(everyWeek, now).unit).toBe('month');
    expect(groupRows([now, at(2020, 5, 1)], now).unit).toBe('year');
  });

  it('keeps a rebased commit and a wrong clock from splitting a day', () => {
    // Written in 2020 but on top of today's; and one from the year 2090.
    const times = [at(2026, 12, 23, 9), at(2020, 1, 1), at(2026, 12, 23, 8), at(2026, 12, 23, 7), at(2026, 12, 21), at(2090, 1, 1), at(2026, 12, 21), at(2026, 12, 21)];
    const { groups, landed, unit } = groupRows(times, now);
    expect(groups.map((g) => g.label)).toEqual(['Today', 'Monday, 21 December']);
    expect(rowDate(times[0], landed[0], unit, false)).toBe('09:00');
    // Its own date still shows.
    expect(rowDate(times[1], landed[1], unit, false)).toBe('1 Jan 2020');
  });

  it('names weeks, months and years', () => {
    expect(groupLabel(at(2026, 12, 21), 'week', now)).toBe('This week');
    expect(groupLabel(at(2026, 12, 20), 'week', now)).toBe('Last week');
    expect(groupLabel(at(2026, 11, 11), 'week', now)).toBe('9 – 15 Nov');
    expect(groupLabel(at(2024, 2, 1), 'week', now)).toBe('29 Jan – 4 Feb 2024');
    expect(groupLabel(at(2026, 3, 1), 'month', now)).toBe('March');
    expect(groupLabel(at(2024, 3, 1), 'month', now)).toBe('March 2024');
    expect(groupLabel(at(2024, 3, 1), 'year', now)).toBe('2024');
  });
});

describe('colours', () => {
  it('writes readable names on every branch colour', () => {
    for (const dark of [true, false]) {
      // VS Code's own dark and light themes.
      const theme = dark ? { dark, bg: 'rgb(31, 31, 31)', fg: 'rgb(204, 204, 204)', muted: 'rgb(157, 157, 157)' } : { dark, bg: '#ffffff', fg: '#3b3b3b', muted: '#717171' };
      for (let i = 0; i < 60; i++) {
        const col = branchColor(`branch-${i}`, i === 0, dark);
        expect(contrast(inkOn(col), col)).toBeGreaterThanOrEqual(3);
        expect(contrast(quietInk(theme), quietPlate(col, theme))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(theme.fg, openPlate(col, theme))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
