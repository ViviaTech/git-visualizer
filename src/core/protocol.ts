/** Messages between the extension host and the webview. */
import type { Preferences, RepoSettings } from './settings';
import type { News } from './visits';
import type { AvatarRequest, Check, CommitArea, CommitDetails, CompareResult, GitAction, PullCommits, PullsInfo, RepoPayload } from './types';

export type HostMessage =
  | { type: 'loading' }
  | { type: 'repo'; payload: RepoPayload; keepView: boolean }
  | { type: 'uncommitted'; count: number }
  /** Commits that arrived since your last visit. */
  | { type: 'news'; news: News }
  | { type: 'details'; details: CommitDetails }
  | { type: 'compare'; result: CompareResult }
  /** The files each range of commits changed, per "from..to". */
  | { type: 'touched'; files: Record<string, string[]> }
  /** Reading a commit (`key` is its hash) or a comparison ("from..to") didn't work. */
  | { type: 'failed'; key: string; message: string }
  | { type: 'pulls'; pulls: PullsInfo }
  /** A branch you asked for is here and the history was read again, or it didn't work. `remotesOff`: the setting hides remote branches. */
  | { type: 'fetched'; branch: string; ok: boolean; remotesOff?: boolean }
  /** Lines added and removed, per commit hash. */
  | { type: 'stats'; stats: Record<string, [number, number]> }
  /** Photo URL per person key, or null when there is none. */
  | { type: 'avatars'; urls: Record<string, string | null> }
  /** The setting for photos changed, so ask for all of them again. */
  | { type: 'photosChanged' }
  /** Saved settings of the repository that is about to show. */
  | { type: 'repoSettings'; root: string; settings: Partial<RepoSettings> }
  /** Per commit hash. `sizes` is false when counting lines would mean downloading files. */
  | { type: 'areas'; areas: Record<string, CommitArea>; sizes: boolean }
  /** Changed lines per commit hash, without lock files. */
  | { type: 'sizes'; sizes: Record<string, number> }
  /** Per pull request number. */
  | { type: 'pullCommits'; pulls: Record<number, PullCommits> }
  /** What the tests on GitHub said, per commit hash. Null when there are none. */
  | { type: 'checks'; checks: Record<string, Check | null> }
  /** Every commit that changed this file, also under older names. Null when it couldn't be read. */
  | { type: 'fileHistory'; path: string; hashes: string[] | null }
  /** The files git knows about, for the search. */
  | { type: 'files'; paths: string[] }
  /** Someone asked for the history of this file outside the tab. */
  | { type: 'showFile'; path: string }
  /** Pushing or pulling ended, whether it worked or not. */
  | { type: 'synced' }
  /** You signed in to GitHub, so what it refused before may work now. */
  | { type: 'signedIn' }
  | { type: 'error'; message: string }
  | { type: 'toast'; text: string };

export type WebviewMessage =
  | { type: 'ready' }
  | { type: 'refresh' }
  /** You have seen what's new. */
  | { type: 'markSeen' }
  | { type: 'details'; hash: string; firstParent?: string; stash?: boolean }
  /** `from` is the older commit. */
  | { type: 'compare'; from: string; to: string }
  /** Which files did these branches change? `from` is where each left main. */
  | { type: 'touched'; ranges: { from: string; to: string }[] }
  | { type: 'copy'; text: string; label: string }
  | { type: 'openDiff'; hash: string; firstParent?: string; path: string; oldPath?: string }
  | { type: 'openChanges' }
  | { type: 'openUrl'; url: string }
  | { type: 'signInGitHub' }
  /** Get the branch of a pull request from GitHub. */
  | { type: 'fetch'; branch: string }
  | { type: 'action'; action: GitAction }
  /** `push` also publishes a branch that isn't on the remote yet. */
  | { type: 'sync'; way: 'push' | 'pull' }
  | { type: 'checks'; hashes: string[] }
  /** `from`: a commit that has the file, when HEAD may not. */
  | { type: 'fileHistory'; path: string; from?: string }
  | { type: 'files' }
  | { type: 'stats'; hashes: string[] }
  | { type: 'avatars'; people: AvatarRequest[] }
  | { type: 'savePrefs'; prefs: Preferences }
  | { type: 'saveRepoSettings'; root: string; settings: RepoSettings }
  | { type: 'areas'; hashes: string[] }
  | { type: 'sizes'; hashes: string[] }
  /** The first one matters most; the others only load when you are signed in. */
  | { type: 'pullCommits'; numbers: number[] };
