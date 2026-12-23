/**
 * Git actions started from the map (right-click). Anything that changes the
 * repository asks first, and names come from VS Code's own input box.
 */
import * as vscode from 'vscode';
import type { GitAction, RefTarget } from '../core/types';
import { readStashes, runGit } from '../git/repoReader';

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

export const confirm = async (message: string, detail: string, button: string): Promise<boolean> => (await choose(message, detail, button)) === button;

const succeeds = (gitPath: string, cwd: string, args: string[]) => runGit(gitPath, cwd, args).then(() => true, () => false);
const refExists = (gitPath: string, cwd: string, ref: string) => succeeds(gitPath, cwd, ['rev-parse', '--verify', '-q', ref]);
/** Files with a conflict that isn't solved yet. */
const inConflict = async (gitPath: string, cwd: string) => !!(await runGit(gitPath, cwd, ['diff', '--name-only', '--diff-filter=U'])).trim();

/** Git is in the middle of something that would get lost, or in the way. */
async function checkNothingRuns(gitPath: string, cwd: string): Promise<void> {
  for (const [ref, what] of [['MERGE_HEAD', 'merge'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert'], ['REBASE_HEAD', 'rebase']]) {
    if (await refExists(gitPath, cwd, ref)) throw new Error(`A ${what} is still in progress. Finish it in Source Control first.`);
  }
}

/** Puts a copy of a commit, or its opposite, on top of the branch you are on. */
async function replay(gitPath: string, cwd: string, kind: 'cherryPick' | 'revert', hash: string, into: string): Promise<string | undefined> {
  const git = (args: string[]) => runGit(gitPath, cwd, args);
  const [parents, subject] = (await git(['show', '-s', '--format=%P%n%s', hash, '--'])).split(/\r?\n/);
  const isMerge = parents.trim().includes(' ');
  const [short, pick] = [hash.slice(0, 7), kind === 'cherryPick'];
  const what = isMerge ? 'everything this merge brought in' : 'this commit';
  const ok = await confirm(
    pick ? `Copy ${short} onto ${into}?` : `Undo ${short} on ${into}?`,
    pick
      ? `“${subject}”\n\nThis creates a new commit on ${into} with ${what} (a “cherry-pick”). The original stays where it is.`
      : `“${subject}”\n\nThis creates a new commit on ${into} that takes back ${what} (a “revert”). Nothing is removed from the history.`,
    pick ? 'Copy commit' : 'Undo commit',
  );
  if (!ok) return undefined;
  await checkNothingRuns(gitPath, cwd);
  const command = pick ? 'cherry-pick' : 'revert';
  try {
    // For a merge, git wants to know which side to compare with: the branch it went into.
    await git([command, ...(pick ? [] : ['--no-edit']), ...(isMerge ? ['-m', '1'] : []), hash]);
  } catch (err) {
    const { message } = err as Error;
    if (!(await refExists(gitPath, cwd, pick ? 'CHERRY_PICK_HEAD' : 'REVERT_HEAD'))) throw new Error(`Couldn’t ${pick ? 'copy' : 'undo'} ${short}. Nothing was changed.\n${message}`);
    if (await inConflict(gitPath, cwd)) {
      void vscode.commands.executeCommand('workbench.view.scm');
      throw new Error(`${pick ? 'Copying' : 'Undoing'} ${short} has conflicts. Fix them in Source Control, then commit.`);
    }
    const empty = await succeeds(gitPath, cwd, ['diff', '--cached', '--quiet']);
    await git([command, '--abort']);
    if (!empty) throw new Error(`Couldn’t ${pick ? 'copy' : 'undo'} ${short}. Nothing was changed.\n${message}`);
    void vscode.window.showInformationMessage(pick ? `${into} already has these changes.` : `These changes aren’t on ${into} any more.`);
    return undefined;
  }
  return pick ? `Copied ${short} onto ${into}` : `Undid ${short} on ${into}`;
}

/** Brings back a stash, or deletes it. Its number can change at any time, so it goes by hash. */
async function stash(gitPath: string, cwd: string, kind: 'stashApply' | 'stashPop' | 'stashDrop', hash: string): Promise<string | undefined> {
  const git = (args: string[]) => runGit(gitPath, cwd, args);
  const find = async () => {
    const list = await readStashes(gitPath, cwd);
    const at = list.findIndex((s) => s.hash === hash);
    if (at < 0) throw new Error('This stash is gone.');
    return { at, name: list[at].message || 'Unnamed stash' };
  };
  const { name } = await find();
  if (kind === 'stashDrop') {
    if (!(await confirm(`Delete the stash “${name}”?`, 'Its changes will be lost. This can’t be undone from here.', 'Delete'))) return undefined;
  } else {
    if (await inConflict(gitPath, cwd)) throw new Error('There are conflicts to fix first. They are in Source Control.');
    try {
      await git(['stash', 'apply', hash]);
    } catch (err) {
      if (!(await inConflict(gitPath, cwd))) throw new Error(`Couldn’t apply the stash. It’s still there.\n${(err as Error).message}`);
      void vscode.commands.executeCommand('workbench.view.scm');
      throw new Error('The stash has conflicts with your files. Fix them in Source Control. The stash is still there.');
    }
    if (kind === 'stashApply') return 'Applied the stash';
  }
  await git(['stash', 'drop', `stash@{${(await find()).at}}`]);
  return kind === 'stashDrop' ? 'Deleted the stash' : 'Applied and deleted the stash';
}

/** Says beforehand what the merge will do, and does exactly that, whatever `merge.ff` is set to. */
export async function merge(gitPath: string, cwd: string, t: RefTarget, into: string): Promise<string | undefined> {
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

    case 'cherryPick':
    case 'revert':
      return replay(gitPath, cwd, a.kind, a.hash, headBranch ?? 'HEAD');

    case 'stashApply':
    case 'stashPop':
    case 'stashDrop':
      return stash(gitPath, cwd, a.kind, a.hash);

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
