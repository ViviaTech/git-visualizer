/**
 * Git actions started from the map (right-click). Anything that changes the
 * repository asks first, and names come from VS Code's own input box.
 */
import * as vscode from 'vscode';
import type { GitAction, RefTarget } from '../core/types';
import { runGit } from '../git/repoReader';

/** Refs never start with "-", so a name can't be mistaken for a git option. */
const SAFE = /^[^-\s][^\s]*$/;
const HASH = /^[0-9a-f]{7,64}$/;

async function validName(gitPath: string, cwd: string, name: string, kind: 'branch' | 'tag'): Promise<string | undefined> {
  if (!name.trim()) return 'Type a name.';
  if (!SAFE.test(name)) return 'Names can’t contain spaces or start with "-".';
  try {
    await runGit(gitPath, cwd, kind === 'branch' ? ['check-ref-format', '--branch', name] : ['check-ref-format', `refs/tags/${name}`]);
  } catch {
    return `“${name}” isn’t a valid ${kind} name.`;
  }
  return undefined;
}

async function localBranches(gitPath: string, cwd: string): Promise<Set<string>> {
  const out = await runGit(gitPath, cwd, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']);
  return new Set(out.split(/\r?\n/).filter(Boolean));
}

/** Asks before doing something. Returns the button, or undefined when cancelled. */
async function choose(message: string, detail: string, ...buttons: string[]): Promise<string | undefined> {
  return vscode.window.showWarningMessage(message, { modal: true, detail }, ...buttons);
}

const confirm = async (message: string, detail: string, button: string): Promise<boolean> => (await choose(message, detail, button)) === button;

/** Says beforehand what the merge will do, and does exactly that, whatever `merge.ff` is set to. */
async function merge(gitPath: string, cwd: string, t: RefTarget, into: string): Promise<string | undefined> {
  if (!SAFE.test(t.name)) throw new Error('Invalid branch name');
  const git = (args: string[]) => runGit(gitPath, cwd, args);
  const [ours, theirs] = (await git(['rev-list', '--left-right', '--count', `HEAD...${t.name}`])).trim().split(/\s+/).map(Number);
  if (theirs === 0) {
    void vscode.window.showInformationMessage(`${into} already has everything from ${t.name}. There is nothing to merge.`);
    return undefined;
  }
  const FORWARD = `Move ${into} forward`;
  const COMMIT = 'Create a merge commit';
  const question = `Merge ${t.name} into ${into}?`;
  const pick =
    ours === 0
      ? await choose(
          question,
          `${into} has no commits that ${t.name} doesn’t have, so git can just move it forward by ${theirs} ${theirs === 1 ? 'commit' : 'commits'} (a “fast-forward”). A merge commit isn’t needed, but it keeps the branch visible in the history.`,
          FORWARD,
          COMMIT,
        )
      : await choose(question, `Both have new commits, so this creates a merge commit on ${into}. If there are conflicts, you can fix them in Source Control.`, COMMIT);
  if (!pick) return undefined;
  try {
    await git(['merge', '--no-edit', pick === FORWARD ? '--ff-only' : '--no-ff', t.name]);
  } catch (err) {
    const started = await git(['rev-parse', '--verify', '-q', 'MERGE_HEAD']).catch(() => '');
    if (!started) throw new Error(`Couldn’t merge ${t.name}. Nothing was changed.\n${(err as Error).message}`);
    void vscode.commands.executeCommand('workbench.view.scm');
    throw new Error(`The merge of ${t.name} has conflicts. Fix them in Source Control, then commit.`);
  }
  return pick === FORWARD ? `Moved ${into} forward to ${t.name}` : `Merged ${t.name} into ${into}`;
}

/** Runs an action. Returns a short text for a toast, or undefined if nothing happened. */
export async function runAction(gitPath: string, cwd: string, a: GitAction, headBranch: string | null): Promise<string | undefined> {
  const hash = 'hash' in a ? a.hash : 'target' in a ? a.target.hash : '';
  if (hash && !HASH.test(hash)) throw new Error('Invalid commit hash');
  const git = (args: string[]) => runGit(gitPath, cwd, args);
  const short = (h: string) => h.slice(0, 7);

  switch (a.kind) {
    case 'checkout':
      return checkout(gitPath, cwd, a.target);

    case 'createBranch': {
      const name = await vscode.window.showInputBox({
        title: `New branch at ${short(a.hash)}`,
        prompt: 'Branch name',
        placeHolder: 'feature/my-change',
        validateInput: (v) => validName(gitPath, cwd, v.trim(), 'branch'),
      });
      if (!name) return undefined;
      await git(['branch', name.trim(), a.hash]);
      const pick = await vscode.window.showInformationMessage(`Created branch ${name.trim()}.`, 'Switch to it');
      if (pick) {
        await git(['checkout', name.trim(), '--']);
        return `Switched to ${name.trim()}`;
      }
      return `Created ${name.trim()}`;
    }

    case 'createTag': {
      const name = await vscode.window.showInputBox({
        title: `New tag at ${short(a.hash)}`,
        prompt: 'Tag name',
        placeHolder: 'v1.0.0',
        validateInput: (v) => validName(gitPath, cwd, v.trim(), 'tag'),
      });
      if (!name) return undefined;
      await git(['tag', name.trim(), a.hash]);
      return `Created tag ${name.trim()}`;
    }

    case 'merge':
      return merge(gitPath, cwd, a.target, headBranch ?? 'HEAD');

    case 'deleteBranch': {
      if (!SAFE.test(a.name)) throw new Error('Invalid branch name');
      if (a.name === headBranch) throw new Error('You can’t delete the branch you are on. Switch to another branch first.');
      const ok = await confirm(`Delete branch ${a.name}?`, 'Only the local branch is deleted. Its commits stay if another branch or a remote has them.', 'Delete');
      if (!ok) return undefined;
      try {
        await git(['branch', '-d', a.name]);
      } catch (err) {
        if (!/not fully merged/i.test((err as Error).message)) throw err;
        const force = await confirm(
          `${a.name} isn’t merged. Delete it anyway?`,
          'Its commits that are on no other branch will be lost, apart from git’s reflog. This can’t be undone from here.',
          'Delete anyway',
        );
        if (!force) return undefined;
        await git(['branch', '-D', a.name]);
      }
      return `Deleted ${a.name}`;
    }
  }
}

async function checkout(gitPath: string, cwd: string, t: RefTarget): Promise<string | undefined> {
  const git = (args: string[]) => runGit(gitPath, cwd, args);
  if (!SAFE.test(t.name)) throw new Error('Invalid name');
  if (t.kind === 'branch') {
    await git(['checkout', t.name, '--']);
    return `Switched to ${t.name}`;
  }
  if (t.kind === 'remote') {
    // origin/feat/x → a local feat/x that tracks it.
    const local = t.name.slice(t.name.indexOf('/') + 1);
    if ((await localBranches(gitPath, cwd)).has(local)) {
      await git(['checkout', local, '--']);
      return `Switched to ${local}`;
    }
    await git(['checkout', '--track', t.name]);
    return `Switched to new branch ${local}, tracking ${t.name}`;
  }
  const ok = await confirm(
    `Check out ${t.kind === 'tag' ? t.name : t.hash.slice(0, 7)}?`,
    'You’ll be on this commit without a branch ("detached HEAD"). New commits here are easy to lose unless you create a branch.',
    'Check out',
  );
  if (!ok) return undefined;
  await git(['checkout', '--detach', t.hash]);
  return `Checked out ${t.kind === 'tag' ? t.name : t.hash.slice(0, 7)}`;
}
