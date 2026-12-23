/** The VS Code webview API, plus settings that survive closing the tab. */
import type { WebviewMessage } from '../../core/protocol';

interface VsCodeApi {
  postMessage(msg: WebviewMessage): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;
const api = acquireVsCodeApi();

export const post = (m: WebviewMessage) => api.postMessage(m);

export interface Settings {
  shorten: boolean;
  dimMerged: boolean;
  sidebar: boolean;
  /** Branch names hidden from the map. */
  hidden: string[];
  /** Sidebar sections that are folded. */
  folded: string[];
  /** Only this person's commits are bright (see personKey), or null for everyone. */
  author: string | null;
  /** Which view shows: the list (one commit per row), the flat map or the 3D galaxy. */
  view: 'list' | 'map' | 'galaxy';
  /** The person has moved around the galaxy, so it no longer explains how. */
  galaxyKnown: boolean;
}

const DEFAULTS: Settings = { shorten: true, dimMerged: true, sidebar: true, hidden: [], folded: ['merged', 'tags'], author: null, view: 'list', galaxyKnown: false };

export function loadSettings(): Settings {
  const s = (api.getState() as Partial<Settings> | undefined) ?? {};
  return { ...DEFAULTS, ...s };
}

export function saveSettings(s: Settings): void {
  api.setState(s);
}
