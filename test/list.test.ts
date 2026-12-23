import { describe, expect, it } from 'vitest';
import { computeLayout } from '../src/core/layout';
import { columnsBetween, computeListLayout } from '../src/core/listLayout';
import type { RepoSnapshot } from '../src/core/types';
import { Ground } from '../src/webview/list/backdrop';
import { changeBar, columnsFor, graphSize, shortCount } from '../src/webview/list/columns';
import { groupLabel, groupRows, rowDate } from '../src/webview/list/groups';
import { describeCommit } from '../src/webview/list/rows';
import { HUES, THEMES, colorKey } from '../src/core/settings';
import { PALETTES, branchColor, contrast, hueColor, inkOn, openPlate, quietInk, quietPlate } from '../src/webview/map/theme';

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

  it('gives the room of a column you turned off to the message', () => {
    const all = columnsFor(1200);
    expect(columnsFor(1200, Infinity, { authors: false, changes: false })).toEqual({ ...all, author: 0, changes: 0 });
    // Tests take their room from the graph, not from the message.
    const [without, checks] = [columnsFor(700), columnsFor(700, Infinity, { authors: true, changes: true, checks: true })];
    expect(graphSize(30, 700, without).width - graphSize(30, 700, checks).width).toBe(checks.check);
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
    expect(describeCommit(data, at('b1'), { stats: undefined, pull: undefined, check: 'failed', stashes: 2 })).toMatch(/2 stashes\. Tests failed$/);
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
  it.each(['soft', 'vivid', 'clear', 'grey'] as const)('writes readable names on every %s branch colour', (palette) => {
    for (const dark of [true, false]) {
      // VS Code's own dark and light themes.
      const theme = dark ? { dark, bg: 'rgb(31, 31, 31)', fg: 'rgb(204, 204, 204)', muted: 'rgb(157, 157, 157)' } : { dark, bg: '#ffffff', fg: '#3b3b3b', muted: '#717171' };
      for (let i = 0; i < 60; i++) {
        const col = branchColor(`branch-${i}`, i === 0, dark, palette);
        expect(contrast(inkOn(col), col)).toBeGreaterThanOrEqual(3);
        expect(contrast(quietInk(theme), quietPlate(col, theme))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(theme.fg, openPlate(col, theme))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps the hue of a branch in every set', () => {
    expect(PALETTES.vivid.others.length).toBe(PALETTES.soft.others.length);
    expect(HUES.length).toBe(PALETTES.soft.others.length + 1);
  });

  it('gives a branch the colour you picked, here and on the remote', () => {
    const picked = { [colorKey('origin/feat/x')]: 'red' as const };
    for (const name of ['feat/x', 'origin/feat/x']) expect(branchColor(name, false, true, 'soft', picked)).toBe(hueColor('red', true));
    expect(branchColor('feat/y', false, true, 'soft', picked)).toBe(branchColor('feat/y', false, true));
    // Something odd in the saved settings changes nothing.
    expect(branchColor('feat/x', false, true, 'soft', { 'feat/x': 'mauve' as never })).toBe(branchColor('feat/x', false, true));
  });

  it('has colours that stay apart for people who are colour-blind', () => {
    // How each kind sees red, green and blue light (Machado and others, 2009), then the distance between colours (OKLab).
    const kinds = [
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
      [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
      [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
    ];
    const mix = (m: number[][], v: number[]) => m.map((row) => row.reduce((sum, x, i) => sum + x * v[i], 0));
    const light = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const lab = (rgb: number[]) => {
      const lms = mix([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], rgb).map(Math.cbrt);
      return mix([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]], lms);
    };
    const closest = (palette: 'soft' | 'clear', shade: 0 | 1) => {
      const { main, others } = PALETTES[palette];
      let least = Infinity;
      for (const kind of kinds) {
        const seen = [main, ...others].map((pair) => lab(mix(kind, light(pair[shade])).map((v) => Math.max(0, Math.min(1, v)))));
        seen.forEach((a, i) => seen.slice(0, i).forEach((b) => (least = Math.min(least, Math.hypot(...a.map((v, k) => v - b[k]))))));
      }
      return least;
    };
    expect(closest('clear', 0)).toBeGreaterThan(7 * closest('soft', 0));
    for (const shade of [0, 1] as const) expect(closest('clear', shade)).toBeGreaterThan(0.08);
  });

  it('has themes that each look like something else', () => {
    expect(new Set(THEMES.map((t) => JSON.stringify(t.look))).size).toBe(THEMES.length);
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
  });

  it('lights the ground as much as you want, and never in high contrast', () => {
    const theme = { dark: true, plain: false, bg: 'rgb(31, 31, 31)', fg: 'rgb(204, 204, 204)', muted: 'rgb(157, 157, 157)', faint: '', border: '', surface: '', accent: '', font: '' };
    const at = (glow: number, plain = false) => new Ground({ ...theme, plain }, { color: '#3ecfb2', x: 100, width: 1000, glow });
    const dark = at(0);
    expect(dark.css).toBe(dark.behind(100, 0));
    expect(contrast(at(100).behind(100, 0), dark.css)).toBeGreaterThan(contrast(at(25).behind(100, 0), dark.css));
    // Out of reach of the lamp.
    expect(at(100).behind(100, 2000)).toBe(dark.css);
    expect(at(100, true).css).toBe(theme.bg);
  });
});
