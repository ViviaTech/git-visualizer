import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The dialogs: what they said, and the button to press. */
const ui = vi.hoisted(() => ({ press: '', asked: [] as { detail: string; buttons: string[] }[], told: [] as string[] }));
vi.mock('vscode', () => ({
  commands: { executeCommand: () => Promise.resolve() },
  window: {
    showWarningMessage: (_: string, { detail }: { detail: string }, ...buttons: string[]) => {
      ui.asked.push({ detail, buttons });
      return Promise.resolve(buttons.find((b) => b === ui.press));
    },
    showInformationMessage: (text: string) => Promise.resolve(void ui.told.push(text)),
  },
}));
import { runAction } from '../src/vscode/actions';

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
