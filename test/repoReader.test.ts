import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isPartialClone, readAreas, readNewSince, readRefs, readSizes, readSnapshot, readStats, readTips, readTouched, refKey, runGit } from '../src/git/repoReader';

let dir = '';
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
const write = (path: string, text: string) => {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const commit = (message: string) => {
  git('add', '-A');
  git('commit', '-q', '-m', message);
  return git('rev-parse', 'HEAD').trim();
};

describe('reading a repository', () => {
  let first = '';
  let second = '';
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ggm-'));
    git('init', '-q', '-b', 'main');
    write('src/app/a.ts', 'one\ntwo\n');
    write('src/app/ção.ts', 'x\n');
    write('package-lock.json', '1\n2\n3\n4\n5\n');
    first = commit('First (#1)');
    write('docs/b.md', 'hello\n');
    second = commit('Second (#2)');
  }, 30000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('never lets git add signatures to its output', async () => {
    git('config', 'log.showSignature', 'true');
    expect((await runGit('git', dir, ['config', 'log.showSignature'])).trim().split('\n').pop()).toBe('false');
    expect((await readSnapshot('git', dir, { maxCommits: 100, includeRemotes: true })).commits).toHaveLength(2);
  });

  it('finds the folder and the changed lines of each commit', async () => {
    expect(await readAreas('git', dir, [second, first])).toEqual({ [first]: { folder: 'src/app', files: 3 }, [second]: { folder: 'docs', files: 1 } });
    expect(await readSizes('git', dir, [first, second])).toEqual({ [first]: 3, [second]: 1 });
    // The list shows every line, lock files too.
    expect(await readStats('git', dir, [first, second])).toEqual({ [first]: [8, 0], [second]: [1, 0] });
    expect(await readAreas('git', dir, ['--all'])).toEqual({});
  });

  it('lists the files a branch changed, also with odd names', async () => {
    git('switch', '-q', '-c', 'side', first);
    write('src/app/ção.ts', 'y\n');
    git('mv', 'src/app/a.ts', 'src/app/two words.ts');
    const side = commit('Move things');
    git('switch', '-q', 'main');
    git('branch', '-q', '-D', 'side');
    expect(await readTouched('git', dir, [{ from: first, to: side }])).toEqual({ [`${first}..${side}`]: ['src/app/a.ts', 'src/app/two words.ts', 'src/app/ção.ts'] });
    // What git can't find is left out, and options are never passed on.
    expect(await readTouched('git', dir, [{ from: first, to: 'f'.repeat(40) }, { from: '--output=x', to: side }])).toEqual({});
  });

  it('knows a partial clone from a full one', async () => {
    expect(await isPartialClone('git', dir)).toBe(false);
    git('config', 'remote.origin.promisor', 'true');
    expect(await isPartialClone('git', dir)).toBe(true);
  });

  it('has the same key until a branch, a tag or HEAD changes', async () => {
    const key = async () => refKey(await readRefs('git', dir, true));
    const before = await key();
    write('docs/b.md', 'edited, not committed\n');
    git('status');
    expect(await key()).toBe(before);
    expect(refKey(await readSnapshot('git', dir, { maxCommits: 1, includeRemotes: true }))).toBe(before);
    git('tag', 'v1');
    const tagged = await key();
    expect(tagged).not.toBe(before);
    git('switch', '-q', '-c', 'other');
    expect(await key()).not.toBe(tagged);
  });
});

describe('what is new since last time', () => {
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ggm-'));
    git('init', '-q', '-b', 'main');
    write('a.txt', '1');
    commit('One');
  }, 30000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const tips = () => readTips('git', dir);
  const news = async (seen: string[]) => {
    const hashes = await readNewSince('git', dir, seen, await tips(), 100);
    return hashes.map((h) => git('log', '-1', '--format=%s', h).trim());
  };

  it('lists commits on any branch, but not branches and tags on old ones', async () => {
    const seen = await tips();
    expect(await news(seen)).toEqual([]);
    git('branch', 'copy');
    git('tag', '-a', 'v1', '-m', 'v1');
    // A tag can also point to a folder, as in Linux.
    git('tag', 'tree', 'HEAD^{tree}');
    expect(await news(seen)).toEqual([]);
    write('a.txt', '2');
    commit('Two');
    git('checkout', '-q', '-b', 'other', 'HEAD~1');
    write('b.txt', '1');
    commit('Three');
    expect((await news(seen)).sort()).toEqual(['Three', 'Two']);
    expect(await news(await tips())).toEqual([]);
  });

  it('shows a rewritten commit, and nothing when all it knew is gone', async () => {
    const seen = await tips();
    git('commit', '-q', '--amend', '-m', 'Three, better');
    expect(await news(seen)).toEqual(['Three, better']);
    const gone = 'd'.repeat(40);
    expect(await news([...seen, gone])).toEqual(['Three, better']);
    expect(await news([gone])).toEqual([]);
    expect(await news([])).toEqual([]);
  });
});
