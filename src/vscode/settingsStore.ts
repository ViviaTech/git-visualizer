/**
 * Keeps settings after the tab closes. A webview's own state is thrown away with
 * its panel, so preferences go to VS Code's global storage, and what belongs to
 * one repository (like hidden branches) to the workspace's.
 */
import type * as vscode from 'vscode';
import type { Preferences, RepoSettings, SavedSettings } from '../core/settings';

const PREFS = 'preferences';
const repoKey = (root: string) => `repo:${root}`;

export class SettingsStore {
  constructor(private readonly context: Pick<vscode.ExtensionContext, 'globalState' | 'workspaceState'>) {}

  load(root: string): SavedSettings {
    return {
      root,
      prefs: this.context.globalState.get<Partial<Preferences>>(PREFS, {}),
      repo: this.context.workspaceState.get<Partial<RepoSettings>>(repoKey(root), {}),
    };
  }

  savePrefs(prefs: Preferences): Thenable<void> {
    return this.context.globalState.update(PREFS, prefs);
  }

  saveRepo(root: string, settings: RepoSettings): Thenable<void> {
    return this.context.workspaceState.update(repoKey(root), settings);
  }
}
