import { describe, expect, it } from 'vitest';
import { computeLayout } from '../src/core/layout';
import { OTHER, findPulls, groupBy, groupFolders, mainFolder, pullNumber, pullTitle, starSize } from '../src/core/pullStars';
import type { RawCommit } from '../src/core/types';

/** A straight line on main with these messages, oldest first. */
const line = (subjects: string[]) => {
  const commits: RawCommit[] = subjects.map((subject, i) => ({
    hash: `c${String(i).padStart(6, '0')}`,
    parents: i ? [`c${String(i - 1).padStart(6, '0')}`] : [],
    author: 'A',
    email: 'a@x',
    time: 1000 + i,
    subject,
  }));
  const head = commits[commits.length - 1].hash;
  return computeLayout({ commits: commits.reverse(), refs: [{ name: 'main', kind: 'branch', hash: head }], head, headBranch: 'main', truncated: false }, 'r');
};
const times = <T,>(n: number, value: T) => new Array<T>(n).fill(value);

describe('pull request numbers', () => {
  it('reads the number at the end of a message', () => {
    expect(pullNumber('Fix login (#123)')).toBe(123);
    expect(pullNumber('Backport: fix login (#100) (#123)')).toBe(123);
    expect(pullNumber('Merge pull request #7 from a/b')).toBe(7);
    expect(pullNumber('Fix (#12) in the docs')).toBe(0);
    expect(pullNumber('v1.2.0')).toBe(0);
    expect(pullTitle('Fix login (#123)')).toBe('Fix login');
  });
});

describe('findPulls', () => {
  it('sees when main is made of squashed pull requests', () => {
    const numbers = findPulls(line([...Array.from({ length: 12 }, (_, i) => `Change (#${i + 1})`), 'v1.0.0']));
    expect([...numbers!]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 0]);
  });

  it('stays out of the way when there are few of them', () => {
    expect(findPulls(line([...times(12, 'Change (#1)'), ...times(20, 'Work')]))).toBeNull();
    expect(findPulls(line(times(5, 'Change (#1)')))).toBeNull();
    expect(findPulls(computeLayout({ commits: [], refs: [], head: null, headBranch: 'main', truncated: false }, 'r'))).toBeNull();
  });
});

describe('folders', () => {
  it('finds where most files are, up to three levels deep', () => {
    expect(mainFolder(['packages/next/src/a/b.ts', 'packages/next/src/c.ts', 'packages/react/x.ts', 'README.md'])).toBe('packages/next/src');
    expect(mainFolder(['README.md'])).toBe('');
    expect(mainFolder([])).toBeNull();
  });

  it('ignores lock files and changesets, unless there is nothing else', () => {
    expect(mainFolder(['pnpm-lock.yaml', '.changeset/x.md', 'src/a.ts'])).toBe('src');
    expect(mainFolder(['.changeset/x.md'])).toBe('.changeset');
  });

  it('looks inside folders that hold too much', () => {
    const { groups, of } = groupFolders([...times(50, 'packages/next/src'), ...times(30, 'packages/react/src'), ...times(20, 'docs'), undefined]);
    expect(groups.map((g) => [g.label, g.count])).toEqual([['packages/next', 50], ['packages/react', 30], ['docs', 20]]);
    expect(of[0]).toBe(0);
    expect(of[99]).toBe(2);
    expect(of[100]).toBe(-1);
  });

  it('leaves a folder whole when it is spread over many small ones', () => {
    const many = Array.from({ length: 60 }, (_, i) => `crates/c${i % 30}/src`);
    expect(groupFolders([...many, ...times(40, 'docs')]).groups.map((g) => g.label)).toEqual(['crates', 'docs']);
  });
});

describe('groupBy', () => {
  it('puts what is left together, at the end', () => {
    const { groups, of } = groupBy(['a', 'a', 'b', 'b', 'c', null, undefined], (k) => k, 2);
    expect(groups.map((g) => [g.key, g.count])).toEqual([['a', 2], ['b', 2], [OTHER, 2]]);
    expect([...of]).toEqual([0, 0, 1, 1, 2, 2, -1]);
  });
});

describe('starSize', () => {
  it('grows with the number of lines, within limits', () => {
    const sizes = [0, 10, 100, 1000, 10000, 1e6].map(starSize);
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeGreaterThanOrEqual(sizes[i - 1]);
    expect(sizes[0]).toBeGreaterThan(0.5);
    expect(sizes[5]).toBeLessThan(5);
  });
});
