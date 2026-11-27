/**
 * Reads a repository by running the git CLI. Uses only Node, not the vscode
 * module, so the dev preview can use it too.
 */
import { execFile } from 'node:child_process';
import { LOG_FORMAT, REF_FORMAT, parseLog, parseNumstatZ, parseRefs } from '../core/parse';
import type { CommitDetails, CompareResult, Me, RepoSnapshot } from '../core/types';

export interface ReadOptions {
  maxCommits: number;
  includeRemotes: boolean;
}

export function runGit(gitPath: string, cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      gitPath,
      args,
      { cwd, maxBuffer: 256 * 1024 * 1024, windowsHide: true, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error((stderr || err.message).trim()));
        } else {
          resolve(stdout);
        }
      },
    );
  });
}

async function tryGit(gitPath: string, cwd: string, args: string[]): Promise<string | null> {
  try {
    return await runGit(gitPath, cwd, args);
  } catch {
    return null;
  }
}

export async function readSnapshot(gitPath: string, cwd: string, opts: ReadOptions): Promise<RepoSnapshot> {
  const [headOut, branchOut, refsOut] = await Promise.all([
    tryGit(gitPath, cwd, ['rev-parse', '--verify', '-q', 'HEAD']),
    tryGit(gitPath, cwd, ['symbolic-ref', '-q', '--short', 'HEAD']),
    runGit(gitPath, cwd, ['for-each-ref', `--format=${REF_FORMAT}`, 'refs/heads', 'refs/remotes', 'refs/tags']),
  ]);
  const head = headOut?.trim() || null;
  const headBranch = branchOut?.trim() || null;
  let refs = parseRefs(refsOut);
  if (!opts.includeRemotes) refs = refs.filter((r) => r.kind !== 'remote');

  // An empty repository has no commits to show.
  if (!head && refs.length === 0) {
    return { commits: [], refs: [], head: null, headBranch, truncated: false };
  }

  const args = ['log', '--date-order', `--format=${LOG_FORMAT}`, `-n${opts.maxCommits}`, '--branches', '--tags'];
  if (opts.includeRemotes) args.push('--remotes');
  if (head) args.push('HEAD');
  args.push('--');
  const commits = parseLog(await runGit(gitPath, cwd, args));
  return { commits, refs, head, headBranch, truncated: commits.length >= opts.maxCommits };
}

const HASH = /^[0-9a-f]{7,64}$/;

/** The first parent of a commit, or undefined for a root commit. */
export async function firstParentOf(gitPath: string, cwd: string, hash: string): Promise<string | undefined> {
  if (!HASH.test(hash)) throw new Error('Invalid commit hash');
  const out = await tryGit(gitPath, cwd, ['rev-parse', '--verify', '-q', `${hash}^1`]);
  return out?.trim() || undefined;
}

export async function readCommitDetails(
  gitPath: string,
  cwd: string,
  hash: string,
  firstParent: string | undefined,
): Promise<CommitDetails> {
  if (!HASH.test(hash) || (firstParent && !HASH.test(firstParent))) {
    throw new Error('Invalid commit hash');
  }
  // The map may not have loaded the parent (history cut off), so ask git.
  firstParent ??= await firstParentOf(gitPath, cwd, hash);
  const diffArgs = firstParent
    ? ['diff', '--numstat', '-z', '-M', firstParent, hash, '--']
    : ['diff-tree', '--numstat', '-z', '-M', '-r', '--root', '--no-commit-id', hash, '--'];
  const [message, numstat] = await Promise.all([
    runGit(gitPath, cwd, ['show', '-s', '--format=%B', hash, '--']),
    runGit(gitPath, cwd, diffArgs),
  ]);
  return { hash, message: message.trim(), files: parseNumstatZ(numstat) };
}

/** Files that differ between two commits. `from` is the older one. */
export async function readCompare(gitPath: string, cwd: string, from: string, to: string): Promise<CompareResult> {
  if (!HASH.test(from) || !HASH.test(to)) throw new Error('Invalid commit hash');
  const out = await runGit(gitPath, cwd, ['diff', '--numstat', '-z', '-M', from, to, '--']);
  return { from, to, files: parseNumstatZ(out) };
}

/** Your name and email from git config, or null when they are not set. */
export async function readMe(gitPath: string, cwd: string): Promise<Me | null> {
  const [name, email] = await Promise.all([
    tryGit(gitPath, cwd, ['config', 'user.name']),
    tryGit(gitPath, cwd, ['config', 'user.email']),
  ]);
  if (!name?.trim() && !email?.trim()) return null;
  return { name: name?.trim() ?? '', email: email?.trim() ?? '' };
}

/** Remote names and their fetch URLs. */
export async function readRemotes(gitPath: string, cwd: string): Promise<{ name: string; url: string }[]> {
  const out = (await tryGit(gitPath, cwd, ['remote', '-v'])) ?? '';
  const seen = new Map<string, string>();
  for (const line of out.split(/\r?\n/)) {
    const m = /^(\S+)\s+(\S+)\s+\(fetch\)/.exec(line.trim());
    if (m && !seen.has(m[1])) seen.set(m[1], m[2]);
  }
  return [...seen].map(([name, url]) => ({ name, url }));
}

/** Lines added and removed by each commit (merges: against their first parent). */
export async function readStats(gitPath: string, cwd: string, hashes: string[]): Promise<Record<string, [number, number]>> {
  const list = hashes.filter((h) => HASH.test(h)).slice(0, 300);
  if (!list.length) return {};
  const base = ['log', '--no-walk=unsorted', '--numstat', '--format=%x1e%H'];
  let out: string;
  try {
    out = await runGit(gitPath, cwd, [...base.slice(0, 2), '--diff-merges=first-parent', ...base.slice(2), ...list, '--']);
  } catch {
    // Older git has no --diff-merges; merges then show no lines.
    out = await runGit(gitPath, cwd, [...base, ...list, '--']);
  }
  const stats: Record<string, [number, number]> = {};
  for (const rec of out.split('\x1e')) {
    const lines = rec.split(/\r?\n/);
    const hash = lines[0]?.trim();
    if (!hash || !HASH.test(hash)) continue;
    let a = 0;
    let d = 0;
    for (const line of lines.slice(1)) {
      const m = /^(\d+|-)\t(\d+|-)\t/.exec(line);
      if (!m) continue;
      if (m[1] !== '-') a += Number(m[1]);
      if (m[2] !== '-') d += Number(m[2]);
    }
    stats[hash] = [a, d];
  }
  for (const h of list) stats[h] ??= [0, 0];
  return stats;
}
