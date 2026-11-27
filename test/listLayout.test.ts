import { describe, expect, it } from 'vitest';
import { computeLayout } from '../src/core/layout';
import { computeListLayout } from '../src/core/listLayout';
import type { RawCommit, RepoSnapshot } from '../src/core/types';

/** Commits oldest first: [hash, parents]. Hashes must not be prefixes of each other. */
function snap(spec: [string, string][], refs: [string, string][]): RepoSnapshot {
  const pad = (h: string) => h.padEnd(7, '0');
  const commits: RawCommit[] = spec.map(([hash, parents], i) => ({
    hash: pad(hash),
    parents: parents ? parents.split(' ').map(pad) : [],
    author: 'A',
    email: 'a@x',
    time: 1000 + i,
    subject: hash,
  }));
  return {
    commits: commits.reverse(),
    refs: refs.map(([name, hash]) => ({ name, hash: pad(hash), kind: 'branch' as const })),
    head: null,
    headBranch: 'main',
    truncated: false,
  };
}

const spec: [string, string][] = [
  ['a1', ''],
  ['x1', 'a1'],
  ['b2', 'a1'],
  ['x2', 'x1'],
  ['mg', 'b2 x2'],
  ['c3', 'mg'],
  ['y1', 'c3'],
  ['d4', 'c3'],
];

describe('computeListLayout', () => {
  const g = computeLayout(snap(spec, [['main', 'd4'], ['y', 'y1']]), 'r');
  const at = (h: string) => g.commits.findIndex((c) => c.hash === h.padEnd(7, '0'));

  it('puts the newest commit on the first row', () => {
    const l = computeListLayout(g);
    expect(l.rows.map((i) => g.commits[i].hash.slice(0, 2))).toEqual(['d4', 'y1', 'c3', 'mg', 'x2', 'b2', 'x1', 'a1']);
  });

  it('keeps main in column 0 and reuses a column after a merge', () => {
    const l = computeListLayout(g);
    const col = (h: string) => l.colOf[g.commits[at(h)].chain];
    expect(col('d4')).toBe(0);
    expect(col('a1')).toBe(0);
    // y starts after the merged branch x is done, so it reuses x's column.
    expect(col('x1')).toBe(1);
    expect(col('y1')).toBe(1);
  });

  it('reserves a merged branch up to its merge commit', () => {
    const l = computeListLayout(g);
    const x = g.commits[at('x1')].chain;
    expect(l.top[x]).toBe(l.rowOf[at('mg')]);
    expect(l.bottom[x]).toBe(l.rowOf[at('a1')]);
  });

  it('leaves hidden branches out', () => {
    const y = g.commits[at('y1')].chain;
    const l = computeListLayout(g, new Set([y]));
    expect(l.rowOf[at('y1')]).toBe(-1);
    expect(l.colOf[y]).toBe(-1);
    expect(l.rows).toHaveLength(7);
  });
});
