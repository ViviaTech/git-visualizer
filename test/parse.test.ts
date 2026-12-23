import { describe, expect, it } from 'vitest';
import { branchNameFromMergeSubject, parseLog, parseNumstatZ, parseRefs, parseStashes } from '../src/core/parse';

const F = '\x1f';
const R = '\x1e';

describe('parseLog', () => {
  it('reads fields and parents', () => {
    const h1 = 'a'.repeat(40);
    const h2 = 'b'.repeat(40);
    const h3 = 'c'.repeat(40);
    const out = `${h1}${F}${h2} ${h3}${F}Ana${F}ana@x${F}1700000000${F}Merge it${R}\n${h2}${F}${F}Rui${F}rui@x${F}1690000000${F}First${R}\n`;
    const commits = parseLog(out);
    expect(commits).toHaveLength(2);
    expect(commits[0]).toEqual({ hash: h1, parents: [h2, h3], author: 'Ana', email: 'ana@x', time: 1700000000, subject: 'Merge it' });
    expect(commits[1].parents).toEqual([]);
  });

  it('skips garbage', () => {
    expect(parseLog('\n\nnot a commit\n')).toEqual([]);
  });
});

describe('parseRefs', () => {
  it('classifies refs and peels annotated tags', () => {
    const out = [
      `refs/heads/main${F}aaa${F}`,
      `refs/heads/feat/x${F}bbb${F}`,
      `refs/remotes/origin/HEAD${F}aaa${F}`,
      `refs/remotes/origin/main${F}aaa${F}`,
      `refs/tags/v1${F}tagobj${F}ccc`,
      `refs/tags/light${F}ddd${F}`,
      `refs/stash${F}eee${F}`,
    ].join('\n');
    expect(parseRefs(out)).toEqual([
      { name: 'main', kind: 'branch', hash: 'aaa' },
      { name: 'feat/x', kind: 'branch', hash: 'bbb' },
      { name: 'origin/main', kind: 'remote', hash: 'aaa' },
      { name: 'v1', kind: 'tag', hash: 'ccc' },
      { name: 'light', kind: 'tag', hash: 'ddd' },
    ]);
  });
});

describe('parseNumstatZ', () => {
  it('reads normal, binary and renamed entries', () => {
    const out = '3\t1\tsrc/a.ts\0-\t-\timg.png\x002\t0\t\0old/name.ts\0new/name.ts\0';
    expect(parseNumstatZ(out)).toEqual([
      { path: 'src/a.ts', added: 3, deleted: 1 },
      { path: 'img.png', added: null, deleted: null },
      { path: 'new/name.ts', oldPath: 'old/name.ts', added: 2, deleted: 0 },
    ]);
  });
});

describe('branchNameFromMergeSubject', () => {
  it.each([
    ["Merge branch 'feat/login'", 'feat/login'],
    ["Merge branch 'fix' into main", 'fix'],
    ["Merge remote-tracking branch 'origin/dev'", 'origin/dev'],
    ['Merge pull request #12 from vivia/feat/dark-mode', 'feat/dark-mode'],
    ['Fix typo', null],
  ])('%s', (subject, expected) => {
    expect(branchNameFromMergeSubject(subject)).toBe(expected);
  });
});

describe('parseStashes', () => {
  it('reads what you typed, and where you were', () => {
    const out = [
      ['s1', 'b1 i1', '50', 'On feat/x: Try: a bigger header'],
      ['s2', 'b2 i2 u2', '40', 'WIP on main: 1a2b3c4 The last commit'],
      ['s3', 'b3 i3', '30', 'On (no branch): Loose'],
    ].map((r) => r.join(F) + R).join('\n');
    expect(parseStashes(out)).toEqual([
      { hash: 's1', base: 'b1', message: 'Try: a bigger header', branch: 'feat/x', time: 50 },
      { hash: 's2', base: 'b2', message: '', branch: 'main', time: 40 },
      { hash: 's3', base: 'b3', message: 'Loose', branch: null, time: 30 },
    ]);
    expect(parseStashes('')).toEqual([]);
  });
});
