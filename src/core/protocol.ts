/** Messages between the extension host and the webview. */
import type { AvatarRequest, CommitDetails, CompareResult, GitAction, PullsInfo, RepoPayload } from './types';

export type HostMessage =
  | { type: 'loading' }
  | { type: 'repo'; payload: RepoPayload; keepView: boolean }
  | { type: 'uncommitted'; count: number }
  | { type: 'details'; details: CommitDetails }
  | { type: 'compare'; result: CompareResult }
  | { type: 'pulls'; pulls: PullsInfo }
  /** Lines added and removed, per commit hash. */
  | { type: 'stats'; stats: Record<string, [number, number]> }
  /** Photo URL per person key, or null when there is none. */
  | { type: 'avatars'; urls: Record<string, string | null> }
  | { type: 'error'; message: string }
  | { type: 'toast'; text: string };

export type WebviewMessage =
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'details'; hash: string; firstParent?: string }
  /** `from` is the older commit. */
  | { type: 'compare'; from: string; to: string }
  | { type: 'copy'; text: string; label: string }
  | { type: 'openDiff'; hash: string; firstParent?: string; path: string; oldPath?: string }
  | { type: 'openChanges' }
  | { type: 'openUrl'; url: string }
  | { type: 'signInGitHub' }
  | { type: 'action'; action: GitAction }
  | { type: 'stats'; hashes: string[] }
  | { type: 'avatars'; people: AvatarRequest[] };
