/**
 * Reads a repository by running the git CLI. Uses only Node, not the vscode
 * module, so the dev preview can use it too.
 */
import { execFile } from 'node:child_process';
import { LOG_FORMAT, REF_FORMAT, parseLog, parseNumstatZ, parseRefs } from '../core/parse';
import { isSideFile, mainFolder } from '../core/pullStars';
import type { CommitArea, CommitDetails, CompareResult, FileChange, Me, RepoSnapshot } from '../core/types';

export interface ReadOptions {
  maxCommits: number;
  includeRemotes: boolean;
}

/** `input` is what git reads from stdin. */
export function runGit(gitPath: string, cwd: string, args: string[], input?: string, env?: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      gitPath,
      // With this setting on, git adds signature lines that would break the parsing.
      ['-c', 'log.showSignature=false', ...args],
      { cwd, maxBuffer: 256 * 1024 * 1024, windowsHide: true, encoding: 'utf8', env: env && { ...process.env, ...env } },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error((stderr || err.message).trim()));
        } else {
          resolve(stdout);
        }
      },
    );
    if (input !== undefined) {
      // Git may stop reading early when it fails; the callback above reports why.
      child.stdin?.on('error', () => {});
      child.stdin?.end(input);
    }
  });
}

async function tryGit(gitPath: string, cwd: string, args: string[]): Promise<string | null> {
  try {
    return await runGit(gitPath, cwd, args);
  } catch {
    return null;
  }
}

/** Where HEAD and all branches and tags are. */
export type RefState = Pick<RepoSnapshot, 'head' | 'headBranch' | 'refs'>;

/** The same text for as long as no commit, checkout, fetch, branch or tag changed anything. */
export const refKey = ({ head, headBranch, refs }: RefState): string =>
  JSON.stringify([head, headBranch, refs.map((r) => [r.kind, r.name, r.hash])]);

/** Quick to read, so it can tell whether the history needs to load again. */
export async function readRefs(gitPath: string, cwd: string, includeRemotes: boolean): Promise<RefState> {
  const [headOut, branchOut, refsOut] = await Promise.all([
    tryGit(gitPath, cwd, ['rev-parse', '--verify', '-q', 'HEAD']),
    tryGit(gitPath, cwd, ['symbolic-ref', '-q', '--short', 'HEAD']),
    runGit(gitPath, cwd, ['for-each-ref', `--format=${REF_FORMAT}`, 'refs/heads', 'refs/remotes', 'refs/tags']),
  ]);
  const refs = parseRefs(refsOut).filter((r) => includeRemotes || r.kind !== 'remote');
  return { head: headOut?.trim() || null, headBranch: branchOut?.trim() || null, refs };
}

export async function readSnapshot(gitPath: string, cwd: string, opts: ReadOptions): Promise<RepoSnapshot> {
  const { head, headBranch, refs } = await readRefs(gitPath, cwd, opts.includeRemotes);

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

/** The commits that all branches, tags and HEAD point to. In huge repositories, the most recent ones. */
export async function readTips(gitPath: string, cwd: string): Promise<string[]> {
  const [head, refs] = await Promise.all([
    tryGit(gitPath, cwd, ['rev-parse', '--verify', '-q', 'HEAD']),
    runGit(gitPath, cwd, ['for-each-ref', '--sort=-committerdate', '--count=5000', '--format=%(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)', 'refs/heads', 'refs/remotes', 'refs/tags']),
  ]);
  return [...new Set([head ?? '', ...refs.split(/\r?\n/)].map((h) => h.trim()).filter((h) => HASH.test(h)))];
}

/** Commits that `tips` reach and `seen` didn't, newest first. */
export async function readNewSince(gitPath: string, cwd: string, seen: string[], tips: string[], max: number): Promise<string[]> {
  if (!seen.length || !tips.length) return [];
  // In a partial clone, git would try to download commits that are gone.
  const offline = { GIT_NO_LAZY_FETCH: '1' };
  // After rewriting history, git throws old commits away in the end. Without any of them there is nothing to compare with.
  const found = await runGit(gitPath, cwd, ['cat-file', '--batch-check=%(objecttype)'], seen.join('\n') + '\n', offline);
  if (!/^(commit|tag)\r?$/m.test(found)) return [];
  const range = [...tips, ...seen.map((h) => `^${h}`)].join('\n') + '\n';
  const out = await runGit(gitPath, cwd, ['rev-list', '--date-order', '--ignore-missing', `-n${max}`, '--stdin'], range, offline);
  return out.split(/\r?\n/).filter(Boolean);
}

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

/** At most this many files per branch, and this many branches at once. */
const TOUCHED_FILES = 3000;
const TOUCHED_RANGES = 40;

/**
 * The files that each range of commits changed, per "from..to". Only names, so it's quick and
 * works offline. A range that can't be read is left out.
 */
export async function readTouched(gitPath: string, cwd: string, ranges: { from: string; to: string }[]): Promise<Record<string, string[]>> {
  const found: Record<string, string[]> = {};
  const todo = ranges.filter((r) => HASH.test(r.from) && HASH.test(r.to)).slice(0, TOUCHED_RANGES);
  const next = async (): Promise<void> => {
    for (let r = todo.shift(); r; r = todo.shift()) {
      const out = await tryGit(gitPath, cwd, ['diff', '--name-only', '--no-renames', '-z', r.from, r.to, '--']);
      if (out !== null) found[`${r.from}..${r.to}`] = out.split('\0').filter(Boolean).slice(0, TOUCHED_FILES);
    }
  };
  // A few at a time, so other work isn't held up.
  await Promise.all([next(), next(), next(), next()]);
  return found;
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

/**
 * Runs `git log` for exactly these commits and gives each one's output. Merges are
 * compared with their first parent.
 */
async function logEach(gitPath: string, cwd: string, hashes: string[], args: string[]): Promise<Map<string, string>> {
  const list = hashes.filter((h) => HASH.test(h));
  const found = new Map<string, string>();
  if (!list.length) return found;
  // Hashes go in through stdin: thousands of them don't fit on a command line.
  const run = (extra: string[]) =>
    runGit(gitPath, cwd, ['log', '--no-walk=unsorted', ...extra, ...args, '--format=%x1e%H%x1f', '--stdin'], list.join('\n') + '\n');
  // Older git has no --diff-merges; merges then show nothing.
  const out = await run(['--diff-merges=first-parent']).catch(() => run([]));
  for (const rec of out.split('\x1e')) {
    const cut = rec.indexOf('\x1f');
    if (cut > 0) found.set(rec.slice(0, cut), rec.slice(cut + 1));
  }
  return found;
}

/** With -z, git puts line breaks or NULs between the format and the files. */
const changes = (out: string): FileChange[] => parseNumstatZ(out.replace(/^[\0\r\n]+/, ''));

/** Lines added and removed by each commit (merges: against their first parent). */
export async function readStats(gitPath: string, cwd: string, hashes: string[]): Promise<Record<string, [number, number]>> {
  const list = hashes.slice(0, 300);
  const found = await logEach(gitPath, cwd, list, ['--numstat', '-z']);
  const stats: Record<string, [number, number]> = {};
  for (const h of list) {
    const files = changes(found.get(h) ?? '');
    stats[h] = [files.reduce((n, f) => n + (f.added ?? 0), 0), files.reduce((n, f) => n + (f.deleted ?? 0), 0)];
  }
  return stats;
}

/** Lines changed by each commit, without lock files and the like, which would drown the rest. */
export async function readSizes(gitPath: string, cwd: string, hashes: string[]): Promise<Record<string, number>> {
  const list = hashes.slice(0, 300);
  const found = await logEach(gitPath, cwd, list, ['--numstat', '-z']);
  const lines = (f: FileChange) => (isSideFile(f.path) ? 0 : (f.added ?? 0) + (f.deleted ?? 0));
  return Object.fromEntries(list.map((h) => [h, changes(found.get(h) ?? '').reduce((n, f) => n + lines(f), 0)]));
}

/** Which folder each commit changed. Only reads folder listings, so it's quick and works offline. */
export async function readAreas(gitPath: string, cwd: string, hashes: string[]): Promise<Record<string, CommitArea>> {
  const found = await logEach(gitPath, cwd, hashes, ['--name-only', '--no-renames', '-z']);
  const areas: Record<string, CommitArea> = {};
  found.forEach((out, hash) => {
    const files = out
      .split('\0')
      .map((f) => f.replace(/^[\r\n]+/, ''))
      .filter(Boolean);
    areas[hash] = { folder: mainFolder(files), files: files.length };
  });
  return areas;
}

/** A partial clone downloads file contents only when needed, so counting lines would use the network. */
export async function isPartialClone(gitPath: string, cwd: string): Promise<boolean> {
  const out = await tryGit(gitPath, cwd, ['config', '--get-regexp', '^remote\\..*\\.promisor$']);
  return /\btrue\s*$/m.test(out ?? '');
}
