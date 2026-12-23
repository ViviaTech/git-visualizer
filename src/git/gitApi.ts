/**
 * Subset of the built-in git extension API (extensions/git/src/api/git.d.ts in microsoft/vscode).
 * Only what Git Graph Map uses is declared here.
 */
import type * as vscode from 'vscode';

export interface Branch {
  readonly name?: string;
  readonly commit?: string;
}

export interface RepositoryState {
  readonly HEAD: Branch | undefined;
  readonly mergeChanges: readonly unknown[];
  readonly indexChanges: readonly unknown[];
  readonly workingTreeChanges: readonly unknown[];
  readonly untrackedChanges?: readonly unknown[];
  readonly onDidChange: vscode.Event<void>;
}

export interface Repository {
  readonly rootUri: vscode.Uri;
  readonly state: RepositoryState;
  /** Runs `git fetch`, with VS Code's own sign-in for private repositories. */
  fetch(remote?: string, ref?: string, depth?: number): Promise<void>;
  /** `ref` may say where it goes: "main:refs/heads/main". */
  push(remote?: string, ref?: string, setUpstream?: boolean): Promise<void>;
}

export interface API {
  readonly git: { readonly path: string };
  readonly repositories: Repository[];
  readonly onDidOpenRepository: vscode.Event<Repository>;
  readonly onDidCloseRepository: vscode.Event<Repository>;
  getRepository(uri: vscode.Uri): Repository | null;
  toGitUri(uri: vscode.Uri, ref: string): vscode.Uri;
}

export interface GitExtension {
  readonly enabled: boolean;
  readonly onDidChangeEnablement: vscode.Event<boolean>;
  getAPI(version: 1): API;
}
