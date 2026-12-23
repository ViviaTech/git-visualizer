/**
 * Keeps settings after the tab closes. A webview's own state is thrown away with
 * its panel, so preferences go to VS Code's global storage, and what belongs to
 * one repository (like hidden branches) to the workspace's.
 */
import type * as vscode from 'vscode';
import type { Preferences, RepoSettings, SavedSettings } from '../core/settings';
import type { Visits } from '../core/visits';

const PREFS = 'preferences';
const repoKey = (root: string) => `repo:${root}`;
const visitsKey = (root: string) => `visits:${root}`;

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

  loadVisits(root: string): Visits | null {
    return this.context.workspaceState.get<Visits | null>(visitsKey(root), null);
  }

  saveVisits(root: string, visits: Visits): Thenable<void> {
    return this.context.workspaceState.update(visitsKey(root), visits);
  }
}
