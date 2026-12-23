/** The VS Code webview API, plus settings that survive closing the tab. */
import type { WebviewMessage } from '../../core/protocol';
import { DEFAULT_PREFS, DEFAULT_REPO, splitSettings, type RepoSettings, type SavedSettings, type Settings } from '../../core/settings';

interface VsCodeApi {
  postMessage(msg: WebviewMessage): void;
}

declare function acquireVsCodeApi(): VsCodeApi;
const api = acquireVsCodeApi();

export const post = (m: WebviewMessage) => api.postMessage(m);

/** The repository the current settings belong to. */
let root = '';

/** The extension writes the saved settings into the page, so the right view shows from the first moment. */
export function loadSettings(): Settings {
  let saved: Partial<SavedSettings> = {};
  try {
    saved = JSON.parse(document.getElementById('app')?.dataset.settings ?? '{}') as Partial<SavedSettings>;
  } catch {
    /* Start with the defaults. */
  }
  root = saved.root ?? '';
  return { ...DEFAULT_PREFS, ...saved.prefs, ...DEFAULT_REPO, ...saved.repo };
}

/** Takes over the settings of another repository. */
export function openRepoSettings(newRoot: string, repo: Partial<RepoSettings>): RepoSettings {
  root = newRoot;
  return { ...DEFAULT_REPO, ...repo };
}

export function saveSettings(before: Settings, after: Settings): void {
  const a = splitSettings(before);
  const b = splitSettings(after);
  if (JSON.stringify(a.prefs) !== JSON.stringify(b.prefs)) post({ type: 'savePrefs', prefs: b.prefs });
  if (JSON.stringify(a.repo) !== JSON.stringify(b.repo)) post({ type: 'saveRepoSettings', root, settings: b.repo });
}
