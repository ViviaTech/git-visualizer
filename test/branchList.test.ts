import { describe, expect, it } from 'vitest';
import { barPart, branchSections, splitName } from '../src/core/branchList';
import { branchStates } from '../src/core/branches';
import { computeLayout } from '../src/core/layout';
import type { RawRef } from '../src/core/types';

/** Oldest first: hash, parents, message. */
function graph(spec: [string, string, string?][], refs: [string, string, RawRef['kind']?][], headBranch: string) {
  const commits = spec.map(([hash, parents, subject], i) => ({ hash, parents: parents ? parents.split(' ') : [], author: 'A', email: 'a@x', time: 1000 + i, subject: subject ?? hash }));
  const head = refs.find(([name]) => name === headBranch)![1];
  return computeLayout({ commits: commits.reverse(), refs: refs.map(([name, hash, kind]) => ({ name, hash, kind: kind ?? 'branch' })), head, headBranch, truncated: false }, 'r');
}

describe('branchSections', () => {
  const g = graph(
    [
      ['a', ''],
      ['done', 'a'],
      ['m1', 'a done', "Merge branch 'fix/done'"],
      ['gone', 'm1'],
      ['m2', 'm1 gone', "Merge branch 'fix/gone'"],
      ['old', 'm2'],
      ['far', 'm2'],
      ['mine', 'm2'],
      ['new', 'm2'],
      ['m3', 'm2'],
    ],
    [['main', 'm3'], ['fix/done', 'done'], ['feat/old', 'old'], ['feat/new', 'new'], ['feat/mine', 'mine'], ['origin/far', 'far', 'remote']],
    'feat/mine',
  );
  const names = Object.fromEntries(branchSections(g, branchStates(g, 2000)).map((s) => [s.id, s.chains.map((i) => g.chains[i].name)]));

  it('puts main first, then the newest work, without the branch you are on', () => {
    expect(names.local).toEqual(['main', 'feat/new', 'feat/old']);
  });

  it('keeps branches you could delete apart from open work, and from those already gone', () => {
    expect(names.done).toEqual(['fix/done']);
    expect(names.merged).toEqual(['fix/gone']);
    expect(names.remote).toEqual(['origin/far']);
  });

  it('still lists the line you are on when HEAD is not on a branch', () => {
    const at = { ...graph([['a', ''], ['b', 'a']], [['main', 'b']], 'main'), headBranch: null };
    expect(branchSections(at, branchStates(at, 2000))).toMatchObject([{ id: 'local', chains: [0] }]);
  });

  it('leaves out sections with nothing in them', () => {
    const one = graph([['a', '']], [['main', 'a']], 'main');
    expect(branchSections(one, branchStates(one, 2000))).toEqual([]);
  });
});

describe('splitName', () => {
  it('splits before the last part', () => {
    expect(splitName('origin/feat/login')).toEqual(['origin/feat/', 'login']);
    expect(splitName('main')).toEqual(['', 'main']);
    expect(splitName('odd/')).toEqual(['', 'odd/']);
  });
});

describe('barPart', () => {
  it('is empty for nothing, full for the most, and visible for one', () => {
    expect(barPart(0, 10)).toBe(0);
    expect(barPart(0, 0)).toBe(0);
    expect(barPart(300, 300)).toBe(1);
    expect(barPart(1, 100000)).toBeGreaterThan(0.1);
  });
});
