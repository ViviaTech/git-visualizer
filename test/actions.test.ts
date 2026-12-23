import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The dialogs: what they said, and the button to press. */
const ui = vi.hoisted(() => ({ press: '', asked: [] as { title: string; detail: string; buttons: string[] }[], told: [] as string[] }));
vi.mock('vscode', () => ({
  commands: { executeCommand: () => Promise.resolve() },
  window: {
    showWarningMessage: (title: string, { detail }: { detail: string }, ...buttons: string[]) => {
      ui.asked.push({ title, detail, buttons });
      return Promise.resolve(buttons.find((b) => b === ui.press));
    },
    showInformationMessage: (text: string) => Promise.resolve(void ui.told.push(text)),
  },
}));
import { runAction } from '../src/vscode/actions';
import { runSync } from '../src/vscode/sync';

// They all run the real git, many times.
vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });

let dir = '';
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=A', '-c', 'user.email=a@x', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const commit = (file: string, text: string) => {
  writeFileSync(join(dir, file), text);
  git('add', '.');
  git('commit', '-m', text);
};
const mergeFeat = () => runAction('git', dir, { kind: 'merge', target: { kind: 'branch', name: 'feat', hash: git('rev-parse', 'feat') } }, 'main');
const parentsOfHead = () => git('log', '-1', '--format=%P').split(' ').length;

beforeEach(() => {
  Object.assign(ui, { press: '', asked: [], told: [] });
  dir = mkdtempSync(join(tmpdir(), 'ggm-actions-'));
  git('init', '-b', 'main');
  // The merge runs through the extension's own git, which needs a name too.
  git('config', 'user.name', 'A');
  git('config', 'user.email', 'a@x');
  commit('a.txt', 'one');
  git('checkout', '-b', 'feat');
  commit('b.txt', 'two');
  commit('b.txt', 'three');
  git('checkout', 'main');
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

describe('merge', () => {
  it('offers to just move forward when that is possible, and does what was picked', async () => {
    expect(await mergeFeat()).toBeUndefined();
    expect(ui.asked[0].buttons).toEqual(['Move main forward', 'Create a merge commit']);
    expect(ui.asked[0].detail).toContain('forward by 2 commits');
    expect(git('rev-parse', 'main')).not.toBe(git('rev-parse', 'feat'));

    ui.press = 'Move main forward';
    // Your own settings don't change what the button says.
    git('config', 'merge.ff', 'false');
    expect(await mergeFeat()).toBe('Moved main forward to feat');
    expect(git('rev-parse', 'main')).toBe(git('rev-parse', 'feat'));

    expect(await mergeFeat()).toBeUndefined();
    expect(ui.told[0]).toContain('nothing to merge');
  });

  it('creates a merge commit when you ask for one', async () => {
    ui.press = 'Create a merge commit';
    git('config', 'merge.ff', 'only');
    expect(await mergeFeat()).toBe('Merged feat into main');
    expect(parentsOfHead()).toBe(2);
  });

  it('only promises a merge commit when both have new commits', async () => {
    commit('c.txt', 'mine');
    ui.press = 'Create a merge commit';
    await mergeFeat();
    expect(ui.asked[0].buttons).toEqual(['Create a merge commit']);
    expect(parentsOfHead()).toBe(2);
  });

  it('tells conflicts apart from a merge that never started', async () => {
    commit('b.txt', 'other');
    ui.press = 'Create a merge commit';
    await expect(mergeFeat()).rejects.toThrow('has conflicts');
    git('merge', '--abort');
    // A file that isn't in git yet would be overwritten.
    git('reset', '--hard', 'HEAD~1');
    writeFileSync(join(dir, 'b.txt'), 'not saved in git');
    await expect(mergeFeat()).rejects.toThrow('Nothing was changed');
  });
});

const read = (file: string) => readFileSync(join(dir, file), 'utf8');
const act = (kind: 'cherryPick' | 'revert' | 'stashApply' | 'stashPop' | 'stashDrop', ref: string) => runAction('git', dir, { kind, hash: git('rev-parse', ref) }, 'main');

describe('copying and undoing a commit', () => {
  it('asks first, then adds one commit on top', async () => {
    const before = git('rev-parse', 'HEAD');
    expect(await act('cherryPick', 'feat~1')).toBeUndefined();
    expect(ui.asked[0].title).toMatch(/^Copy .{7} onto main\?$/);
    expect(git('rev-parse', 'HEAD')).toBe(before);

    ui.press = 'Copy commit';
    expect(await act('cherryPick', 'feat~1')).toMatch(/^Copied .{7} onto main$/);
    expect(read('b.txt')).toBe('two');
    expect(git('rev-parse', 'HEAD~1')).toBe(before);

    ui.press = 'Undo commit';
    expect(await act('revert', 'HEAD')).toMatch(/^Undid .{7} on main$/);
    expect(existsSync(join(dir, 'b.txt'))).toBe(false);
  });

  it('undoes everything a merge brought in', async () => {
    commit('c.txt', 'mine');
    git('merge', '--no-ff', '-m', 'merge', 'feat');
    ui.press = 'Undo commit';
    await act('revert', 'HEAD');
    expect(ui.asked[0].detail).toContain('everything this merge brought in');
    expect(existsSync(join(dir, 'b.txt'))).toBe(false);
    expect(read('c.txt')).toBe('mine');
  });

  it('says when there is nothing left to do, and leaves nothing half done', async () => {
    ui.press = 'Copy commit';
    await act('cherryPick', 'feat~1');
    const at = git('rev-parse', 'HEAD');
    expect(await act('cherryPick', 'feat~1')).toBeUndefined();
    expect(ui.told[0]).toBe('main already has these changes.');
    expect(git('rev-parse', 'HEAD')).toBe(at);
    expect(() => git('rev-parse', '--verify', 'CHERRY_PICK_HEAD')).toThrow();
  });

  it('leaves conflicts for you, and starts nothing else until they are gone', async () => {
    commit('b.txt', 'mine');
    ui.press = 'Copy commit';
    await expect(act('cherryPick', 'feat')).rejects.toThrow('has conflicts. Fix them in Source Control');
    await expect(act('cherryPick', 'feat~1')).rejects.toThrow('A cherry-pick is still in progress');
  });

  it('changes nothing when your own edits are in the way', async () => {
    commit('b.txt', 'two');
    writeFileSync(join(dir, 'b.txt'), 'not saved in git');
    ui.press = 'Copy commit';
    await expect(act('cherryPick', 'feat')).rejects.toThrow('Nothing was changed');
    expect(read('b.txt')).toBe('not saved in git');
  });
});

describe('stashes', () => {
  const putAside = (text: string) => {
    writeFileSync(join(dir, 'a.txt'), text);
    git('stash', 'push', '-m', text);
  };
  const left = () => git('stash', 'list', '--format=%gs').split('\n').filter(Boolean);

  it('brings back the right one, also when it is not the last', async () => {
    putAside('first');
    putAside('second');
    expect(await act('stashApply', 'stash@{1}')).toBe('Applied the stash');
    expect(read('a.txt')).toBe('first');
    expect(left()).toHaveLength(2);
    git('checkout', '--', 'a.txt');
    expect(await act('stashPop', 'stash@{1}')).toBe('Applied and deleted the stash');
    expect(left()).toEqual(['On main: second']);
  });

  it('only deletes after asking', async () => {
    putAside('first');
    expect(await act('stashDrop', 'stash@{0}')).toBeUndefined();
    expect(ui.asked[0].title).toBe('Delete the stash “first”?');
    expect(left()).toHaveLength(1);
    ui.press = 'Delete';
    const hash = git('rev-parse', 'stash@{0}');
    expect(await act('stashDrop', 'stash@{0}')).toBe('Deleted the stash');
    expect(left()).toEqual([]);
    await expect(runAction('git', dir, { kind: 'stashPop', hash }, 'main')).rejects.toThrow('This stash is gone');
  });

  it('keeps the stash when it has conflicts', async () => {
    putAside('first');
    commit('a.txt', 'something else');
    await expect(act('stashPop', 'stash@{0}')).rejects.toThrow('The stash is still there');
    expect(left()).toHaveLength(1);
  });
});

describe('push and pull', () => {
  let far = '';
  /** Like VS Code's git: it runs the real thing, on a remote that is just a folder. */
  const repo = {
    push: vi.fn((remote?: string, ref?: string, up?: boolean) => Promise.resolve(void git('push', ...(up ? ['-u'] : []), remote!, ref!))),
    fetch: vi.fn((o?: unknown) => Promise.resolve(void git('fetch', String(o)))),
  };
  const sync = (way: 'push' | 'pull') => runSync('git', dir, repo as never, way, 'main');
  const there = () => execFileSync('git', ['rev-parse', 'main'], { cwd: far, encoding: 'utf8' }).trim();
  /** Someone else pushes a commit. */
  const theirs = (file: string) => {
    const at = git('rev-parse', 'HEAD');
    commit(file, 'theirs');
    git('push', 'origin', 'HEAD:main');
    git('update-ref', 'refs/remotes/origin/main', at);
    git('reset', '--hard', at);
  };
  beforeEach(() => {
    vi.clearAllMocks();
    far = mkdtempSync(join(tmpdir(), 'ggm-far-'));
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main'], { cwd: far });
    git('remote', 'add', 'origin', far);
  });
  afterEach(() => rmSync(far, { recursive: true, force: true, maxRetries: 5 }));

  it('publishes a new branch, then pushes to it, and always asks', async () => {
    expect(await sync('push')).toBeUndefined();
    expect(repo.push).not.toHaveBeenCalled();
    ui.press = 'Publish';
    expect(await sync('push')).toBe('Published main');
    expect(there()).toBe(git('rev-parse', 'main'));

    commit('c.txt', 'mine');
    expect(await sync('push')).toBeUndefined();
    expect(there()).not.toBe(git('rev-parse', 'main'));
    ui.press = 'Push';
    expect(await sync('push')).toBe('Pushed 1 commit to origin/main');
    expect(there()).toBe(git('rev-parse', 'main'));
    expect(repo.push).toHaveBeenLastCalledWith('origin', 'refs/heads/main:refs/heads/main', false);
  });

  it('pulls by moving forward, and asks when both have new commits', async () => {
    git('push', '-u', 'origin', 'main');
    expect(await sync('pull')).toBe('main is up to date');
    theirs('t.txt');
    expect(await sync('pull')).toBe('Pulled 1 commit');
    expect(git('rev-parse', 'HEAD')).toBe(there());

    theirs('u.txt');
    commit('mine.txt', 'mine');
    ui.press = 'Create a merge commit';
    expect(await sync('pull')).toBe('Merged origin/main into main');
    expect(ui.asked).toHaveLength(1);
    expect(parentsOfHead()).toBe(2);
    expect(read('u.txt')).toBe('theirs');
  });

  it('never pushes over commits you have not seen', async () => {
    git('push', '-u', 'origin', 'main');
    theirs('t.txt');
    git('fetch', 'origin');
    commit('mine.txt', 'mine');
    ui.press = 'Push';
    await expect(sync('push')).rejects.toThrow('origin/main has 1 commit you don’t have yet. Pull first');
    expect(repo.push).not.toHaveBeenCalled();
  });
});
