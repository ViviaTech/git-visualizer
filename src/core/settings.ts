/** What the person chose, and where each choice is kept. */

/** The same in every repository. Kept by VS Code for this computer. */
export interface Preferences {
  dimMerged: boolean;
  sidebar: boolean;
  /** Width of the branch list, in pixels. */
  sideWidth: number;
  /** Sidebar sections that are folded. */
  folded: string[];
  /** Which view shows: the list (one commit per row), the flat map or the 3D galaxy. */
  view: 'list' | 'map' | 'galaxy';
  /** The person has moved around the galaxy, so it no longer explains how. */
  galaxyKnown: boolean;
  /** Kinds of branches left off the map: 'quiet' or 'merged'. */
  mapOff: string[];
  /** What has a row on the map: every branch, or everybody who committed. */
  mapRows: 'branches' | 'people';
  /** What the colour of a pull request's star means. */
  starColor: 'folder' | 'author';
}

/** Only makes sense in one repository. Kept with the workspace. */
export interface RepoSettings {
  /** Branch names hidden from the map. */
  hidden: string[];
  /** Only this person's commits are bright (see personKey), or null for everyone. */
  author: string | null;
}

export type Settings = Preferences & RepoSettings;

/** What the extension hands to the webview when it opens. */
export interface SavedSettings {
  /** The repository's folder, which `repo` belongs to. */
  root: string;
  prefs: Partial<Preferences>;
  repo: Partial<RepoSettings>;
}

export const DEFAULT_PREFS: Preferences = {
  dimMerged: true,
  sidebar: true,
  sideWidth: 288,
  folded: ['done', 'merged', 'tags'],
  view: 'list',
  galaxyKnown: false,
  mapOff: [],
  mapRows: 'branches',
  starColor: 'folder',
};
export const DEFAULT_REPO: RepoSettings = { hidden: [], author: null };

/** Splits all settings into the two parts that are kept in different places. */
export function splitSettings(s: Settings): { prefs: Preferences; repo: RepoSettings } {
  const { hidden, author, ...prefs } = s;
  return { prefs, repo: { hidden, author } };
}
