import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isPartialClone, readAreas, readFileHistory, readFiles, readNewSince, readRefs, readSizes, readSnapshot, readStashDetails, readStashes, readStats, readSync, readTips, readTouched, refKey, runGit } from '../src/git/repoReader';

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

describe('files, stashes and the remote', () => {
  const opts = { includeRemotes: true };
  const commits: Record<string, string> = {};
  const save = (name: string, path: string, text: string) => {
    write(path, text);
    commits[name] = commit(name);
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ggm-files-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    save('made', 'src/[old].ts', 'one\ntwo\nthree\nfour\n');
    git('mv', 'src/[old].ts', 'src/new.ts');
    commits.renamed = commit('renamed');
    git('switch', '-q', '-c', 'side');
    save('other', 'other.ts', 'x\n');
    git('switch', '-q', 'main');
    save('changed', 'src/new.ts', 'one\ntwo\nthree\nfive\n');
    // The file is the same as on main, so this merge says nothing about it.
    git('merge', '-q', '--no-ff', '-m', 'merge', 'side');
    git('switch', '-q', '-c', 'away');
    save('away', 'src/new.ts', 'one\ntwo\nthree\nsix\n');
    git('switch', '-q', 'main');
  }, 30000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const names = (hashes: string[]) => hashes.map((h) => Object.keys(commits).find((k) => commits[k] === h) ?? 'something else').sort();

  it('finds who changed a file on any branch, also under its older name', async () => {
    expect(names(await readFileHistory('git', dir, 'src/new.ts', opts))).toEqual(['away', 'changed', 'made', 'renamed']);
    expect(names(await readFileHistory('git', dir, 'src/[old].ts', { ...opts, from: commits.made }))).toEqual(['made', 'renamed']);
    expect(await readFileHistory('git', dir, 'nothing.ts', opts)).toEqual([]);
    await expect(readFileHistory('git', dir, 'src/new.ts', { ...opts, from: '--output=x' })).rejects.toThrow();
  });

  it('lists files, new ones too', async () => {
    write('ção.ts', 'new\n');
    expect((await readFiles('git', dir)).sort()).toEqual(['other.ts', 'src/new.ts', 'ção.ts'].sort());
    rmSync(join(dir, 'ção.ts'));
  });

  it('reads stashes with the files git did not know yet', async () => {
    expect(await readStashes('git', dir)).toEqual([]);
    const before = refKey(await readRefs('git', dir, true));
    write('src/new.ts', 'one\n');
    write('fresh.txt', 'a\nb\n');
    git('stash', 'push', '-q', '-u', '-m', 'Half done');
    const { stashes } = await readRefs('git', dir, true);
    expect(stashes).toMatchObject([{ message: 'Half done', branch: 'main', base: git('rev-parse', 'HEAD').trim() }]);
    expect(refKey(await readRefs('git', dir, true))).not.toBe(before);
    const { files } = await readStashDetails('git', dir, stashes[0].hash);
    expect(files.map((f) => [f.path, f.added, f.deleted, !!f.at])).toEqual([['src/new.ts', 0, 3, false], ['fresh.txt', 2, 0, true]]);
    // A stash is not part of the history.
    expect((await readSnapshot('git', dir, { maxCommits: 100, includeRemotes: true })).commits.some((c) => c.hash === stashes[0].hash)).toBe(false);
  });

  it('counts what is waiting on each side', async () => {
    expect(await readSync('git', dir)).toBeNull();
    git('remote', 'add', 'origin', 'https://example.com/x.git');
    expect(await readSync('git', dir)).toEqual({ upstream: null, remote: 'origin', ref: 'refs/heads/main', ahead: 0, behind: 0 });
    git('update-ref', 'refs/remotes/origin/trunk', commits.away);
    git('config', 'branch.main.remote', 'origin');
    git('config', 'branch.main.merge', 'refs/heads/trunk');
    save('mine', 'mine.ts', 'x\n');
    expect(await readSync('git', dir)).toEqual({ upstream: 'origin/trunk', remote: 'origin', ref: 'refs/heads/trunk', ahead: 1, behind: 1 });
    // Someone deleted it over there.
    git('update-ref', '-d', 'refs/remotes/origin/trunk');
    expect(await readSync('git', dir)).toMatchObject({ upstream: null, remote: 'origin' });
    git('switch', '-q', '--detach');
    expect(await readSync('git', dir)).toBeNull();
  });
});
