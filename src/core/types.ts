/**
 * Shared data shapes. Everything here is plain JSON so it can cross from the
 * extension host to the webview with postMessage.
 */

/** One commit as read from `git log`, before layout. */
export interface RawCommit {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  /** Author time, unix seconds. */
  time: number;
  subject: string;
}

export type RefKind = 'branch' | 'remote' | 'tag' | 'head';

/** A branch, remote branch, or tag, using its short name ("main", "origin/main", "v1.2"). */
export interface RawRef {
  name: string;
  kind: RefKind;
  /** The commit it points to (annotated tags are already peeled). */
  hash: string;
}

/** Changes put aside with `git stash`. */
export interface Stash {
  hash: string;
  /** The commit they were made on. */
  base: string;
  /** What the person called it. Empty when they didn't say. */
  message: string;
  /** Where HEAD was. Null when it wasn't on a branch. */
  branch: string | null;
  /** Unix seconds. */
  time: number;
}

/** How the branch you are on compares with its copy on a remote, as of the last fetch. */
export interface Sync {
  /** Like "origin/main". Null when the branch was never pushed. */
  upstream: string | null;
  /** Where it goes, like "origin". */
  remote: string;
  /** Its full name over there, like "refs/heads/main". */
  ref: string;
  /** Commits to push and to pull. */
  ahead: number;
  behind: number;
}

/** What the tests on GitHub said about a commit. */
export type Check = 'passed' | 'failed' | 'running';

/** Everything read from the repository in one go. */
export interface RepoSnapshot {
  /** Newest first, children always before parents (`git log --date-order`). */
  commits: RawCommit[];
  refs: RawRef[];
  /** HEAD commit hash, or null in an empty repository. */
  head: string | null;
  /** Short name of the checked-out branch, or null when HEAD is detached. */
  headBranch: string | null;
  /** True when the log hit the commit limit, so older history is missing. */
  truncated: boolean;
}

/** The history, and what is around it. */
export interface RepoState extends RepoSnapshot {
  /** Newest first. */
  stashes: Stash[];
  /** Null without a remote, or without a branch to push. */
  sync: Sync | null;
}

/** A commit placed on the map. */
export interface GraphCommit {
  hash: string;
  /** Indices of the parents that were loaded. First parent first. */
  parents: number[];
  author: string;
  email: string;
  time: number;
  subject: string;
  /** Index into `GraphData.chains`. */
  chain: number;
  /**
   * Generation: one more than the newest parent (or, for history that isn't
   * connected to main, next to main's commits of that time). Commits in different lanes
   * can share a generation, which keeps the map compact. The map draws
   * generation `maxGen` on the left (newest) and 0 on the right (oldest).
   */
  gen: number;
}

/**
 * A chain is a run of commits linked by first parent, which is what people
 * usually mean by "a branch". Each chain gets its own lane (row) on the map.
 */
export interface GraphChain {
  name: string;
  /** Where the name came from: a live ref, a merge commit message, or nothing. */
  nameSource: 'ref' | 'merge' | 'none';
  kind: RefKind | 'anon';
  /** 0 = main line, negative = above, positive = below. */
  lane: number;
  /** Oldest and newest generation this chain's lane is reserved for. */
  start: number;
  end: number;
  /** Index of the oldest and newest commit in the chain. */
  first: number;
  tip: number;
  /** Number of commits in the chain. */
  size: number;
  isMain: boolean;
  /** HEAD is on this chain. */
  isHead: boolean;
  /** The chain was merged into another one. */
  merged: boolean;
}

/** A line between two lanes: a fork (new branch) or a merge. */
export interface GraphEdge {
  /** Parent and child commit indices. */
  p: number;
  c: number;
  merge: boolean;
  /**
   * The gap was too long, so instead of a line across the map there are two
   * short stubs, one at each end, and the lane in between is free.
   */
  cut: boolean;
}

export interface GraphRef {
  name: string;
  kind: RefKind;
  /** Index of the commit it points to. */
  commit: number;
}

export interface GraphData {
  repoName: string;
  /** Oldest first. */
  commits: GraphCommit[];
  chains: GraphChain[];
  edges: GraphEdge[];
  refs: GraphRef[];
  /** Index of HEAD, or -1. */
  head: number;
  headBranch: string | null;
  truncated: boolean;
  maxGen: number;
  /** For each generation, main's newest commit time up to it (never goes down). Feeds the timeline. */
  genTime: number[];
  minLane: number;
  maxLane: number;
}

export interface LayoutOptions {
  /** Cut lines whose ends are more than `longGap` generations apart. */
  shorten: boolean;
  longGap?: number;
  /** Generations a cut line still shows next to its commit. */
  stub?: number;
  /** Put each chain in the free lane nearest the chains it forks from and merges into (default true). */
  nearNeighbours?: boolean;
}

export interface FileChange {
  path: string;
  /** Set when the file was renamed. */
  oldPath?: string;
  /** null for binary files. */
  added: number | null;
  deleted: number | null;
  /** The commit that has the file, when that is another one. Stashes keep new files apart. */
  at?: string;
}

export interface CommitDetails {
  hash: string;
  /** Full commit message, subject and body. */
  message: string;
  files: FileChange[];
}

/** What the extension sends: the raw history plus a little live state. */
export interface RepoPayload {
  repoName: string;
  snapshot: RepoState;
  /** Files changed but not committed yet. */
  uncommitted: number;
  /** You, from git config, when set. */
  me?: Me | null;
}

/** The person whose commits "Only mine" shows, from git config. */
export interface Me {
  name: string;
  email: string;
}

/** The changes between two commits. `from` is the older one. */
export interface CompareResult {
  from: string;
  to: string;
  files: FileChange[];
}

/** An open pull request whose branch lives in this repository. */
export interface PullRequest {
  number: number;
  title: string;
  /** Branch name in the GitHub repository, e.g. "feat/login". */
  branch: string;
  url: string;
  draft: boolean;
  author: string;
}

export interface PullsInfo {
  /** ok: loaded. signin: GitHub refused without a sign-in. none: not a GitHub repository. */
  state: 'ok' | 'signin' | 'none' | 'error';
  /** The local name of the GitHub remote, e.g. "origin". */
  remote?: string;
  /** "owner/repo". */
  repo?: string;
  items: PullRequest[];
}

/** Something the map asks git to do. Names are refs as the map shows them. */
export type GitAction =
  | { kind: 'checkout'; target: RefTarget }
  | { kind: 'createBranch'; hash: string }
  | { kind: 'createTag'; hash: string }
  | { kind: 'merge'; target: RefTarget }
  | { kind: 'deleteBranch'; name: string }
  | { kind: 'cherryPick' | 'revert'; hash: string }
  /** `pop` also deletes it, once its changes are back. */
  | { kind: 'stashApply' | 'stashPop' | 'stashDrop'; hash: string };

export interface RefTarget {
  kind: 'branch' | 'remote' | 'tag' | 'commit';
  /** Branch, remote branch or tag name; the hash for a commit. */
  name: string;
  hash: string;
}

/** Asks for one person's photo. `hash` is one of their commits, for GitHub to look up. */
export interface AvatarRequest {
  key: string;
  email: string;
  hash: string;
}

/** What the files of a commit say about it, without looking inside them. */
export interface CommitArea {
  /** The folder most of its files are in, up to three levels deep. See `mainFolder`. */
  folder: string | null;
  files: number;
}

/** One of the commits a pull request had before it was squashed. */
export interface PullCommit {
  hash: string;
  subject: string;
  author: string;
  time: number;
  url: string;
}

export interface PullCommits {
  /**
   * ok: loaded. none: GitHub has no such pull request. signin: GitHub refused without
   * a sign-in. limit: too many requests for now. off: turned off, or not on GitHub.
   */
  state: 'ok' | 'none' | 'signin' | 'limit' | 'error' | 'off';
  /** "owner/repo", when it's on GitHub. */
  repo?: string;
  /** Oldest first. */
  commits: PullCommit[];
  /** There are more than were loaded. */
  more?: boolean;
}
