/**
 * Push and pull. Whatever uses the network goes through VS Code's own git, which knows
 * how to sign in. Pushing asks first, because others see it right away.
 */
import * as vscode from 'vscode';
import type { Sync } from '../core/types';
import type { Repository } from '../git/gitApi';
import { readSync, runGit } from '../git/repoReader';
import { confirm, merge } from './actions';

type Remote = Pick<Repository, 'fetch' | 'push'>;

const commits = (n: number) => `${n} ${n === 1 ? 'commit' : 'commits'}`;
/** What git said. VS Code keeps that apart from its own message. */
const said = (err: unknown) => (err as { stderr?: string }).stderr?.trim() || (err instanceof Error ? err.message : String(err));

/** Returns a short text for a toast, or undefined if nothing happened. */
export async function runSync(gitPath: string, cwd: string, repo: Remote, way: 'push' | 'pull', branch: string | null): Promise<string | undefined> {
  const sync = await readSync(gitPath, cwd);
  if (!sync || !branch) throw new Error('There is no branch and remote to sync here.');
  return way === 'push' ? push(repo, sync, branch) : pull(gitPath, cwd, repo, sync, branch);
}

async function push(repo: Remote, s: Sync, branch: string): Promise<string | undefined> {
  if (!s.upstream) {
    if (!(await confirm(`Publish ${branch} to ${s.remote}?`, 'Everyone who can see that repository will see this branch and its commits.', 'Publish'))) return undefined;
    await send(repo, s, branch, true);
    return `Published ${branch}`;
  }
  if (s.behind) throw new Error(`${s.upstream} has ${commits(s.behind)} you don’t have yet. Pull first, then push.`);
  if (!s.ahead) {
    void vscode.window.showInformationMessage(`${s.upstream} already has everything from ${branch}.`);
    return undefined;
  }
  if (!(await confirm(`Push ${commits(s.ahead)} to ${s.upstream}?`, 'Everyone who can see that repository will see them.', 'Push'))) return undefined;
  await send(repo, s, branch, false);
  return `Pushed ${commits(s.ahead)} to ${s.upstream}`;
}

async function send(repo: Remote, s: Sync, branch: string, first: boolean): Promise<void> {
  try {
    // Says exactly what goes where, whatever `push.default` is set to.
    await repo.push(s.remote, `refs/heads/${branch}:${s.ref}`, first);
  } catch (err) {
    if ((err as { gitErrorCode?: string }).gitErrorCode === 'PushRejected') throw new Error(`${s.upstream ?? s.remote} has commits you don’t have yet. Pull first, then push.`);
    throw new Error(`Couldn’t push ${branch}. ${said(err)}`);
  }
}

async function pull(gitPath: string, cwd: string, repo: Remote, before: Sync, branch: string): Promise<string | undefined> {
  if (!before.upstream) throw new Error(`${branch} isn’t on ${before.remote} yet, so there is nothing to pull.`);
  try {
    await repo.fetch(before.remote);
  } catch (err) {
    throw new Error(`Couldn’t reach ${before.remote}. ${said(err)}`);
  }
  const s = await readSync(gitPath, cwd);
  if (!s?.upstream) throw new Error(`${before.upstream} doesn’t exist any more.`);
  if (!s.behind) return `${branch} is up to date`;
  // Both have new commits: how to bring them together is up to the person.
  if (s.ahead) return merge(gitPath, cwd, { kind: 'remote', name: s.upstream, hash: '' }, branch);
  try {
    await runGit(gitPath, cwd, ['merge', '--ff-only', s.upstream]);
  } catch (err) {
    throw new Error(`Couldn’t pull ${s.upstream}. Your files weren’t changed.\n${said(err)}`);
  }
  return `Pulled ${commits(s.behind)}`;
}
