/** What the person chose, and where each choice is kept. */

export type Density = 'compact' | 'normal' | 'roomy';

/** A branch can have a colour you picked. It gets stronger with the vivid palette, like the others. */
export const HUES = ['violet', 'teal', 'orange', 'pink', 'blue', 'green', 'yellow', 'purple', 'sky', 'red', 'lime'] as const;
export type Hue = (typeof HUES)[number];

/** How it all looks: what the Appearance panel changes. */
export interface Look {
  /** How much of the branch's colour lies around everything, from 0 (none) to 100. */
  glow: number;
  /** The set of colours the branches get theirs from. `clear` also works for people who are colour-blind. */
  palette: 'soft' | 'vivid' | 'clear' | 'grey';
  /** Whoever made a commit is on its dot. Without it, commits are plain dots. */
  faces: boolean;
  dimMerged: boolean;
  /** How high the rows of the list are. */
  rows: Density;
  /** The space between branches on the map. */
  mapSpace: Density;
  /** Columns of the list, when there is room for them. */
  authors: boolean;
  changes: boolean;
}

/** The same in every repository. Kept by VS Code for this computer. */
export interface Preferences extends Look {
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
  /** Colours you gave to branches, by name. See `colorKey`. */
  colors: Record<string, Hue>;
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

export const DEFAULT_LOOK: Look = {
  glow: 25,
  palette: 'soft',
  faces: true,
  dimMerged: true,
  rows: 'normal',
  mapSpace: 'normal',
  authors: true,
  changes: true,
};

/** Ready-made looks. They leave the space between rows alone, which depends on your screen and not on taste. */
export const THEMES: { id: string; name: string; look: Omit<Look, 'rows' | 'mapSpace'> }[] = [
  { id: 'calm', name: 'Calm', look: { glow: 25, palette: 'soft', faces: true, dimMerged: true, authors: true, changes: true } },
  { id: 'neon', name: 'Neon', look: { glow: 90, palette: 'vivid', faces: true, dimMerged: false, authors: true, changes: true } },
  { id: 'minimal', name: 'Minimal', look: { glow: 0, palette: 'soft', faces: false, dimMerged: true, authors: false, changes: false } },
  { id: 'grey', name: 'Greyscale', look: { glow: 0, palette: 'grey', faces: false, dimMerged: true, authors: true, changes: true } },
];

/** The same branch here and on a remote has the same colour. */
export const colorKey = (branch: string): string => branch.replace(/^(origin|upstream)\//, '');
export const DEFAULT_PREFS: Preferences = {
  ...DEFAULT_LOOK,
  sidebar: true,
  sideWidth: 288,
  folded: ['done', 'merged', 'tags'],
  view: 'list',
  galaxyKnown: false,
  mapOff: [],
  mapRows: 'branches',
  starColor: 'folder',
};
export const DEFAULT_REPO: RepoSettings = { hidden: [], colors: {}, author: null };

/** Splits all settings into the two parts that are kept in different places. */
export function splitSettings(s: Settings): { prefs: Preferences; repo: RepoSettings } {
  const { hidden, colors, author, ...prefs } = s;
  return { prefs, repo: { hidden, colors, author } };
}
