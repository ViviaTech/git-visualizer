/**
 * Pure parsers for git's machine-readable output. No I/O here, so it is easy to test.
 */
import type { FileChange, RawCommit, RawRef, RefKind, Stash } from './types';

const FIELD = '\x1f';
const RECORD = '\x1e';

/** `--format` for `git log` that matches `parseLog`. */
export const LOG_FORMAT = ['%H', '%P', '%an', '%ae', '%at', '%s'].join('%x1f') + '%x1e';

/** `--format` for `git for-each-ref` that matches `parseRefs`. */
export const REF_FORMAT = '%(refname)%1f%(objectname)%1f%(*objectname)';

export function parseLog(out: string): RawCommit[] {
  const commits: RawCommit[] = [];
  for (const rec of out.split(RECORD)) {
    const trimmed = rec.replace(/^\s+/, '');
    if (!trimmed) continue;
    const [hash, parents, author, email, time, ...subject] = trimmed.split(FIELD);
    if (!hash || !/^[0-9a-f]{7,64}$/.test(hash)) continue;
    commits.push({
      hash,
      parents: parents ? parents.split(' ').filter(Boolean) : [],
      author: author ?? '',
      email: email ?? '',
      time: Number(time) || 0,
      // A subject never contains the field separator, but join just in case.
      subject: subject.join(FIELD).trim(),
    });
  }
  return commits;
}

export function parseRefs(out: string): RawRef[] {
  const refs: RawRef[] = [];
  for (const line of out.split(/\r?\n/)) {
    if (!line) continue;
    const [full, obj, peeled] = line.split(FIELD);
    if (!full || !obj) continue;
    let kind: RefKind;
    let name: string;
    if (full.startsWith('refs/heads/')) {
      kind = 'branch';
      name = full.slice('refs/heads/'.length);
    } else if (full.startsWith('refs/remotes/')) {
      name = full.slice('refs/remotes/'.length);
      // origin/HEAD is just a pointer to the default branch.
      if (name.endsWith('/HEAD')) continue;
      kind = 'remote';
    } else if (full.startsWith('refs/tags/')) {
      kind = 'tag';
      name = full.slice('refs/tags/'.length);
    } else {
      continue;
    }
    refs.push({ name, kind, hash: peeled || obj });
  }
  return refs;
}

/** `--format` for `git stash list` that matches `parseStashes`. */
export const STASH_FORMAT = ['%H', '%P', '%ct', '%gs'].join('%x1f') + '%x1e';

export function parseStashes(out: string): Stash[] {
  const stashes: Stash[] = [];
  for (const rec of out.split(RECORD)) {
    const [hash, parents, time, ...said] = rec.trim().split(FIELD);
    if (!hash || !parents) continue;
    // "On main: what you typed", or "WIP on main: 1a2b3c4 The last commit" when you typed nothing.
    const [, wip, branch, message] = /^(WIP on|On) (.+?): (.*)$/s.exec(said.join(FIELD)) ?? [, , , said.join(FIELD)];
    stashes.push({
      hash,
      base: parents.split(' ')[0],
      message: wip === 'WIP on' ? '' : (message ?? '').trim(),
      branch: !branch || branch === '(no branch)' ? null : branch,
      time: Number(time) || 0,
    });
  }
  return stashes;
}

/**
 * Parses `git diff --numstat -z` output.
 * Normal entry: "<added>\t<deleted>\t<path>\0".
 * Rename entry: "<added>\t<deleted>\t\0<old>\0<new>\0".
 */
export function parseNumstatZ(out: string): FileChange[] {
  const parts = out.split('\0');
  const files: FileChange[] = [];
  let i = 0;
  while (i < parts.length) {
    const head = parts[i];
    if (!head) {
      i++;
      continue;
    }
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(head);
    if (!m) {
      i++;
      continue;
    }
    const added = m[1] === '-' ? null : Number(m[1]);
    const deleted = m[2] === '-' ? null : Number(m[2]);
    if (m[3] === '') {
      const oldPath = parts[i + 1] ?? '';
      const path = parts[i + 2] ?? '';
      files.push({ path, oldPath, added, deleted });
      i += 3;
    } else {
      files.push({ path: m[3], added, deleted });
      i += 1;
    }
  }
  return files;
}

/**
 * Tries to recover a branch name from a merge commit subject, so merged
 * branches that were deleted still get a useful label.
 */
export function branchNameFromMergeSubject(subject: string): string | null {
  const patterns = [
    /^Merge (?:remote-tracking )?branch '([^']+)'/,
    /^Merge pull request #\d+ from [^/\s]+\/(\S+)/,
    /^Merged? (?:in )?(?:branch )?'?([\w./-]+)'? into /,
    /^Merge branch "([^"]+)"/,
  ];
  for (const p of patterns) {
    const m = p.exec(subject);
    if (m?.[1]) return m[1];
  }
  return null;
}
