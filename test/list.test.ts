import { describe, expect, it } from 'vitest';
import { computeLayout } from '../src/core/layout';
import { columnsBetween, computeListLayout } from '../src/core/listLayout';
import type { RepoSnapshot } from '../src/core/types';
import { changeBar, columnsFor, graphSize, shortCount } from '../src/webview/list/columns';
import { describeCommit } from '../src/webview/list/rows';
import { branchColor, contrast, inkOn, quietInk, quietPlate } from '../src/webview/map/theme';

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
      expect(width - c.label - c.changes - c.date - g.width).toBeGreaterThanOrEqual(150);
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

describe('colours', () => {
  it('writes readable names on every branch colour', () => {
    for (const dark of [true, false]) {
      // VS Code's own dark and light themes.
      const theme = dark ? { bg: 'rgb(31, 31, 31)', fg: 'rgb(204, 204, 204)', muted: 'rgb(157, 157, 157)' } : { bg: '#ffffff', fg: '#3b3b3b', muted: '#717171' };
      for (let i = 0; i < 60; i++) {
        const col = branchColor(`branch-${i}`, i === 0, dark);
        expect(contrast(inkOn(col), col)).toBeGreaterThanOrEqual(3);
        expect(contrast(quietInk(theme), quietPlate(col, theme))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
