/**
 * Owns the map: input, camera, frame loop. The Preact UI drives it through a few
 * methods and hears back through callbacks, so drawing never goes through its
 * render cycle.
 *
 * It fills its host with a canvas and, on top of that at the right edge, the names
 * the branches end at. The overview under the map belongs to it too.
 */
import { DEFAULT_LOOK, type Density, type Look } from '../../core/settings';
import type { Overlap } from '../../core/overlap';
import type { AvatarRequest, Check, PullCommit, Stash } from '../../core/types';
import { plural, relTime } from '../ui/format';
import type { Person } from '../ui/People';
import { Camera, MAX_COL, type View } from './camera';
import { recolor, type Model } from './model';
import { Names, namesOf, type Kind } from './names';
import { Overview } from './overview';
import { Photos } from './photos';
import { HEAD_H, NOW_W, Painter, STRIP_H, WORK_W, type Bead, type Hits, type Lanes, type MapState, type Rect } from './render';
import { branchRows, isFinished, peopleRows } from './rows';
import { readTheme, type Theme } from './theme';
import { OVER, dayAt, firstAfter, posAt, stretches, timeAxis, type Stretch, type TimeAxis } from './time';

export type { MapState } from './render';

/** Space on the left of the oldest commit, and right of the names. */
const LEFT = 10;
const RIGHT = 8;
/** How wide the names are, at least and at most. */
const NAMES_MIN = 124;
const NAMES_MAX = 244;
/** Pixels per step when the map opens: close enough for faces. */
const START_COL = 30;
/** How close a short history gets when all of it shows. */
const MAX_FIT = 96;
/** How much higher rows are than usual. Lower than this, there would be no room for a message. */
const SPACE: Record<Density, number> = { compact: 0.86, normal: 1, roomy: 1.35 };
/** People with a row of their own. The others share the last one. */
export const MOST_PEOPLE = 150;

const inside = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export type Hover =
  | { kind: 'commit'; index: number; x: number; y: number }
  /** `left` puts it on the left of x, so it doesn't cover the names. */
  | { kind: 'branch'; index: number; x: number; y: number; left?: boolean }
  | { kind: 'moon'; commit: PullCommit; x: number; y: number }
  | { kind: 'work'; x: number; y: number }
  /** A short text of its own. */
  | { kind: 'note'; title: string; meta: string; x: number; y: number };

/** What was right-clicked. */
export type ContextTarget = { kind: 'commit'; index: number } | { kind: 'chain'; index: number } | { kind: 'map' };

export interface MapCallbacks {
  onSelect(commit: number): void;
  /** Ctrl/Cmd or Shift + click: compare this commit with the selected one. */
  onCompare(commit: number): void;
  onContext(target: ContextTarget, x: number, y: number): void;
  onFocus(chain: number): void;
  onHover(h: Hover | null): void;
  onOpenChanges(): void;
}

export interface FlatMapCallbacks extends MapCallbacks {
  /** Photos of people on screen that weren't asked for yet. */
  onNeedPhotos(people: AvatarRequest[]): void;
  /** Show only this person's commits, or everyone's again. */
  onPerson(key: string | null): void;
  /** Show or hide a kind of branch. */
  onKind(kind: Kind): void;
  personKey(name: string, email: string): string;
}

export interface FlatMapState extends MapState {
  look: Look;
  /** A row for each person instead of each branch. */
  byPeople: boolean;
  /** Who committed most comes first. */
  people: Person[];
  /** Whose commits show, or null for everyone's. */
  author: string | null;
  /** Kinds of branches that are off. */
  off: string[];
  /** For each branch, the others that changed the same files. */
  overlaps: ReadonlyMap<number, Overlap[]>;
  /** What the tests said, per commit hash. */
  checks: Map<string, Check | null>;
  /** What was put aside, by the commit it was made on. */
  stashes: Map<number, Stash[]>;
}

const EMPTY: FlatMapState = {
  look: DEFAULT_LOOK,
  focus: -1,
  selected: -1,
  compare: -1,
  hidden: new Set(),
  dimMerged: true,
  uncommitted: 0,
  authorMask: null,
  chainMask: null,
  fresh: null,
  pulls: new Map(),
  byPeople: false,
  people: [],
  author: null,
  off: [],
  overlaps: new Map(),
  checks: new Map(),
  stashes: new Map(),
};
const NOTHING = { row: -1, commit: -1, card: -1 };
type Who = Map<string, { name: string; count: number }>;

export class MapController {
  readonly cam = new Camera();
  private readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private readonly painter = new Painter(this.ctx);
  private readonly names: Names;
  private readonly overview: Overview;
  private readonly photos: Photos;
  private readonly dpr = Math.min(window.devicePixelRatio || 1, 2);
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly disposers: (() => void)[] = [];
  private theme: Theme = readTheme();
  private model: Model | null = null;
  private state = EMPTY;
  private axis: TimeAxis = { pos: new Float64Array(), length: 0, days: [] };
  private lanes: Lanes = { people: false, rows: peopleRows(0), rowOf: () => -1, commits: [] };
  /** Commits that are new since the last visit, per row. */
  private news = new Map<number, number>();
  private W = 0;
  private H = 0;
  /** Where the names start. */
  private edge = 0;
  /** Extra space above the rows, when they don't fill the map. */
  private lift = 0;
  /** The camera still has to go to where the map opens. */
  private opening = true;
  /** The branch it went to last, and when. */
  private aim = { chain: -1, at: 0 };
  private hover = NOTHING;
  private hits: Hits = { unit: 'day', labels: [], tags: [], beads: [], work: null };
  private background = '';
  private hoverSent = false;
  private stale = true;
  private namesStale = true;
  private overviewStale = true;
  private paused = false;
  private raf = 0;
  private drag: { x: number; y: number; moved: number } | null = null;

  constructor(
    private readonly host: HTMLElement,
    strip: HTMLElement,
    private readonly cb: FlatMapCallbacks,
  ) {
    this.canvas.className = 'map';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Map of the git history. The newest commits are on the right, next to the names of their branches. The list view has the same commits as text.');
    host.append(this.canvas);
    this.photos = new Photos(
      () => (this.dirty = true),
      (people) => cb.onNeedPhotos(people),
    );
    this.names = new Names(host, {
      onPick: (row) => {
        this.pick(row);
        if (this.state.focus !== row && !this.shows(row)) this.flyToChain(row);
      },
      onContext: (row, x, y) => !this.lanes.people && cb.onContext({ kind: 'chain', index: row }, x, y),
      onHover: (row, y) => this.hoverName(row, y),
      onScroll: (top) => {
        if (this.cam.flying || Math.abs(top - this.cam.top) < 1) return;
        this.cam.top = top;
        this.dirty = true;
      },
      onWheel: (e) => {
        e.preventDefault();
        if (e.ctrlKey) this.wheel(e, this.edge);
        else this.pan(0, -this.wheelBy(e, e.deltaY || e.deltaX));
      },
      onKind: cb.onKind,
    });
    this.overview = new Overview(
      strip,
      {
        onRange: ({ from, to }) => this.showDays(from, to),
        onJump: (day) => this.fly({ ...this.cam.view, tx: this.edge / 2 - posAt(this.axis, day) * this.cam.col }),
        onHover: (h) => {
          const r = host.getBoundingClientRect();
          this.emitHover(h && { kind: 'note', title: h.title, meta: h.meta, x: h.x - r.left, y: h.y - r.top });
        },
      },
      () => (this.dirty = true),
    );
    this.bindInput();
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(host);
    const mo = new MutationObserver(() => this.refreshTheme());
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    this.disposers.push(
      () => ro.disconnect(),
      () => mo.disconnect(),
    );
    this.resize();
  }

  /** Setting it asks for a frame. Without one to draw, nothing runs at all. */
  private set dirty(on: boolean) {
    this.stale = on;
    if (!on || this.raf || this.paused) return;
    this.raf = requestAnimationFrame((now) => {
      this.raf = 0;
      this.frame(now);
    });
  }

  private emitHover(h: Hover | null): void {
    if (!h && !this.hoverSent) return;
    this.hoverSent = !!h;
    this.cb.onHover(h);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.disposers.forEach((d) => d());
    this.names.dispose();
    this.overview.dispose();
    this.canvas.remove();
  }

  // --- Data and state ------------------------------------------------------------

  /** `state` belongs to the new graph: what is hidden decides where everything goes. */
  setModel(m: Model, keepView: boolean, state: FlatMapState): void {
    const before = this.model;
    this.model = m;
    this.state = state;
    recolor(m, this.theme.dark);
    if (!before || !keepView) this.opening = true;
    if (!before) return this.arrange(() => -1);
    const at = new Map(m.data.commits.map((c, i) => [c.hash, i]));
    this.arrange((i) => at.get(before.data.commits[i].hash) ?? -1);
  }

  setState(s: Partial<FlatMapState>): void {
    const before = this.state;
    const next = (this.state = { ...before, ...s });
    if (next.hidden !== before.hidden || next.byPeople !== before.byPeople || (next.byPeople && next.people !== before.people)) this.arrange((i) => i);
    else if (next.look.mapSpace !== before.look.mapSpace) this.respace();
    else if (next.uncommitted > 0 !== before.uncommitted > 0) this.settle();
    if (next.fresh !== before.fresh) this.countNews();
    if (next.authorMask !== before.authorMask || next.fresh !== before.fresh || next.focus !== before.focus) this.overviewStale = true;
    if ((next.selected !== before.selected && next.selected >= 0) || next.focus !== before.focus) this.keepSelected();
    this.namesStale = true;
    this.dirty = true;
  }

  /** Photo URL per person, or null for people without one. */
  setPhotos(urls: Map<string, string | null>): void {
    this.photos.urls = urls;
    this.namesStale = true;
    this.dirty = true;
  }

  /** The setting for photos changed. */
  askPhotosAgain(): void {
    this.photos.reset();
    this.dirty = true;
  }

  /** Stops drawing while another view covers the map. */
  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) this.hover = NOTHING;
    this.dirty = true;
  }

  private refreshTheme(): void {
    this.theme = readTheme();
    if (this.model) recolor(this.model, this.theme.dark);
    this.namesStale = true;
    this.dirty = true;
  }

  // --- Where everything goes --------------------------------------------------------

  /**
   * Gives everything its place. What you were looking at stays where it is on screen:
   * `follow` says which commit an old one is now, or -1.
   */
  private arrange(follow: (commit: number) => number): void {
    const m = this.model;
    if (!m) return;
    const { state: s, cam, axis: old, lanes: before } = this;
    const { commits, chains } = m.data;
    const { col, tx, top } = cam.goal;
    const shows = (i: number) => i >= 0 && !s.hidden.has(commits[i].chain);

    let rowOf = (i: number) => commits[i].chain;
    let list = m.commitsOf;
    if (s.byPeople) {
      const row = new Map(s.people.map((p, i) => [p.key, Math.min(i, MOST_PEOPLE)]));
      rowOf = (i) => row.get(this.cb.personKey(commits[i].author, commits[i].email)) ?? MOST_PEOPLE;
      list = Array.from({ length: Math.min(s.people.length, MOST_PEOPLE + 1) }, () => []);
      commits.forEach((_, i) => shows(i) && list[rowOf(i)]?.push(i));
    }
    this.axis = timeAxis(m.data, { skip: s.hidden, rowOf: s.byPeople ? rowOf : undefined });
    this.lanes = { people: s.byPeople, rowOf, commits: list, rows: before.rows };
    this.painter.reset();
    this.hover = NOTHING;
    this.setRows();
    this.countNews();
    this.overviewStale = true;
    if (this.opening) return this.open();

    // Next to the names it stays there, also when there are newer commits now.
    if (tx <= this.edge - NOW_W - old.length * col + 1) cam.set({ col, tx: -Infinity, top });
    else {
      const middle = (this.edge * 0.6 - tx) / col;
      let was = -1;
      let is = -1;
      let best = Infinity;
      old.pos.forEach((p, i) => {
        const d = Math.abs(p - middle);
        if (!(d < best)) return;
        const now = follow(i);
        if (!shows(now)) return;
        best = d;
        was = i;
        is = now;
      });
      if (is >= 0) cam.set({ col, tx: (old.pos[was] - this.axis.pos[is]) * col + tx, top });
    }
    // Main stays at its height, whatever is above it now.
    const main = chains.findIndex((c) => c.isMain);
    if (before.people !== s.byPeople) cam.top = this.topFor(s.byPeople ? 0 : main);
    else if (!s.byPeople && main >= 0) {
      const y = before.rows.y[before.rows.named[0]] - top;
      if (y > 0 && y < this.room) cam.top = this.lanes.rows.y[main] - y;
    }
    this.settle();
  }

  /** Rows get another height. The one in the middle of the map stays there. */
  private respace(): void {
    const { cam, room } = this;
    const { y } = this.lanes.rows;
    const middle = cam.goal.top + room / 2;
    let row = -1;
    y.forEach((at, i) => {
      if (!Number.isNaN(at) && (row < 0 || Math.abs(at - middle) < Math.abs(y[row] - middle))) row = i;
    });
    const from = row < 0 ? 0 : y[row] - cam.goal.top;
    this.setRows();
    // At the top it stays at the top.
    if (row >= 0 && cam.goal.top > 0) cam.set({ ...cam.goal, top: this.lanes.rows.y[row] - from });
    this.settle();
  }

  /** A few rows get more room than many. */
  private setRows(): void {
    const { model: m, state: s, axis, lanes } = this;
    if (!m) return;
    const space = SPACE[s.look.mapSpace];
    const make = (roomy: number) => (s.byPeople ? peopleRows(lanes.commits.length, roomy) : branchRows(m.data, m.states, axis, m.ends, s.hidden, roomy, space));
    let rows = make(space);
    // Who asks for compact rows doesn't want them higher.
    if (this.H && space >= 1) {
      const roomy = clamp(Math.floor(((this.room * 0.7) / rows.height) * space * 4) / 4, space, 1.5);
      if (roomy > space) rows = make(roomy);
    }
    this.lanes = { ...lanes, rows };
    this.namesStale = true;
    this.dirty = true;
  }

  private countNews(): void {
    this.news = new Map();
    this.state.fresh?.forEach((on, i) => {
      if (!on || Number.isNaN(this.axis.pos[i])) return;
      const row = this.lanes.rowOf(i);
      this.news.set(row, (this.news.get(row) ?? 0) + 1);
    });
    this.namesStale = true;
  }

  private resize(): void {
    const { clientWidth: W, clientHeight: H } = this.host;
    // Without a size, another view covers the map.
    if (!W || !H || (W === this.W && H === this.H)) return;
    const smaller = W < this.W || H < this.H;
    const edge = W - RIGHT - Math.round(clamp(W * 0.3, NAMES_MIN, NAMES_MAX));
    const moved = edge - this.edge;
    this.W = W;
    this.H = H;
    this.edge = edge;
    this.canvas.width = Math.round(W * this.dpr);
    this.canvas.height = Math.round(H * this.dpr);
    this.canvas.style.width = `${W}px`;
    this.canvas.style.height = `${H}px`;
    this.names.place(edge, W - RIGHT - edge, STRIP_H, HEAD_H - STRIP_H);
    this.setRows();
    if (this.opening) return this.open();
    // What was next to the names stays there.
    const { flying, view, goal } = this.cam;
    this.cam.set({ ...view, tx: view.tx + moved });
    this.settle();
    // The panel that opens with a branch takes some of the room it was going to have.
    if (performance.now() - this.aim.at < 400) this.flyToChain(this.aim.chain);
    else if (flying) this.fly({ ...goal, tx: goal.tx + moved });
    if (smaller) this.keepSelected();
  }

  // --- Views ---------------------------------------------------------------------------

  /** Height below the dates. */
  private get room(): number {
    return this.H - HEAD_H;
  }

  /** Right of the newest commit. */
  private get nowW(): number {
    const { model: m, state: s } = this;
    return m && s.uncommitted > 0 && !s.byPeople && m.data.head >= 0 ? WORK_W : NOW_W;
  }

  /** So wide is a step when all of history shows. */
  private get fitCol(): number {
    return Math.min(MAX_FIT, (this.edge - this.nowW - LEFT) / Math.max(1, this.axis.length));
  }

  /** `tx` when the newest commit is next to the names. */
  private endAt(col: number): number {
    return this.edge - this.nowW - this.axis.length * col;
  }

  /** The closest view that doesn't leave the history, so you can't get lost. */
  private hold(v: View): View {
    const col = clamp(v.col, this.fitCol, Math.max(this.fitCol, MAX_COL));
    return { col, tx: Math.max(this.endAt(col), Math.min(LEFT, v.tx)), top: clamp(v.top, 0, Math.max(0, this.lanes.rows.height - this.room)) };
  }

  private settle(): void {
    // Rows that don't fill the map are a little above the middle.
    this.lift = Math.round(Math.max(0, (this.room - this.lanes.rows.height) * 0.42));
    if (this.cam.flying) this.fly(this.cam.goal);
    else this.cam.set(this.hold(this.cam.view));
    this.namesStale = true;
    this.dirty = true;
  }

  /** Opens at the newest commits, or a little further back when that's where you are. */
  private open(): void {
    const m = this.model;
    if (!m || !this.W || !this.axis.days.length) return;
    this.opening = false;
    this.cam.stop();
    this.settle();
    let col = Math.max(this.fitCol, START_COL);
    let tx = this.endAt(col);
    const at = m.data.head >= 0 ? this.axis.pos[m.data.head] : NaN;
    if (at * col + tx < 60) {
      const wide = (this.edge - this.nowW - 60) / (this.axis.length - at);
      if (wide >= START_COL / 3) {
        col = Math.max(this.fitCol, wide);
        tx = this.endAt(col);
      } else tx = this.edge * 0.4 - at * col;
    }
    this.cam.set(this.hold({ col, tx, top: this.topFor(this.firstRow) }));
  }

  /** Main, or whoever did most. */
  private get firstRow(): number {
    return this.lanes.people ? 0 : this.model!.data.chains.findIndex((c) => c.isMain);
  }

  /** Scrolls a row to where you look first, with room for what is above it. */
  private topFor(row: number): number {
    const y = this.lanes.rows.y[row];
    return y > this.room * 0.45 ? y - this.room * 0.45 : 0;
  }

  private fly(v: View): void {
    this.cam.fly(this.hold(v), performance.now(), this.reducedMotion);
    this.dirty = true;
  }

  fitAll(): void {
    if (this.model) this.fly({ col: this.fitCol, tx: -Infinity, top: this.topFor(this.firstRow) });
  }

  zoom(f: number): void {
    const { cam, edge, state: s } = this;
    // Pressing it twice goes twice as far, also while the first is on its way.
    cam.set(cam.goal);
    // Around what you are looking at.
    const chosen = s.selected >= 0 ? this.axis.pos[s.selected] * cam.col + cam.tx : NaN;
    const x = chosen > 0 && chosen < edge ? chosen : cam.tx <= this.endAt(cam.col) + 1 ? edge - this.nowW : edge / 2;
    this.fly(cam.zoomedAt(x, f, this.fitCol));
  }

  pan(dx: number, dy: number): void {
    const v = this.cam.view;
    this.cam.set(this.hold({ ...v, tx: v.tx + dx, top: v.top - dy }));
    this.dirty = true;
  }

  /** Shows a part of the history as wide as the map. */
  private showSteps(x0: number, x1: number, most: number): void {
    const room = this.edge - this.nowW - LEFT;
    const col = clamp(room / Math.max(1, x1 - x0), this.fitCol, Math.max(most, this.fitCol));
    this.fly({ ...this.cam.view, col, tx: LEFT + (room - (x1 - x0) * col) / 2 - x0 * col });
  }

  /** From the overview: another part, or more or less of it when only one edge is given. */
  private showDays(from?: number, to?: number): void {
    const v = this.cam.view;
    if (from !== undefined && to !== undefined) this.cam.set(this.hold({ ...v, tx: -posAt(this.axis, from) * v.col }));
    else {
      const a = from !== undefined ? posAt(this.axis, from) : -v.tx / v.col;
      const b = to !== undefined ? posAt(this.axis, to) : (this.edge - v.tx) / v.col;
      const col = clamp(this.edge / Math.max(0.5, b - a), this.fitCol, Math.max(this.fitCol, MAX_COL));
      this.cam.set(this.hold({ ...v, col, tx: from !== undefined ? this.edge - b * col : -a * col }));
    }
    this.dirty = true;
  }

  /** The step and the height of a commit, or null when it isn't on the map. */
  private place(i: number): { pos: number; y: number } | null {
    const pos = this.axis.pos[i] ?? NaN;
    const y = Number.isNaN(pos) ? NaN : (this.lanes.rows.y[this.lanes.rowOf(i)] ?? NaN);
    return Number.isNaN(y) ? null : { pos, y };
  }

  flyToCommit(i: number): void {
    const p = this.place(i);
    if (!p) return;
    const col = Math.max(this.cam.goal.col, START_COL);
    this.fly({ col, tx: this.edge * 0.5 - p.pos * col, top: p.y - this.room * 0.42 });
  }

  /** Moves only as far as it takes to have a commit in view, or only its row. */
  reveal(i: number, onlyRow = false): void {
    const p = this.place(i);
    if (!p) return;
    const v = this.cam.goal;
    const x = p.pos * v.col + v.tx;
    const y = p.y + this.lift - v.top;
    const dx = onlyRow ? 0 : x < 40 ? this.edge * 0.35 - x : x > this.edge - 12 ? this.edge * 0.65 - x : 0;
    const dy = y < 30 ? y - 30 : y > this.room - 60 ? y - this.room + 60 : 0;
    if (dx || dy) this.fly({ ...v, tx: v.tx + dx, top: v.top + dy });
  }

  /** The panel that opens takes room from the map. Moves it when that would cover what you chose. */
  private keepSelected(): void {
    if (this.paused || this.opening) return;
    const { selected, focus } = this.state;
    if (selected >= 0) this.reveal(selected);
    else if (focus >= 0 && !this.lanes.people) this.reveal(this.model!.data.chains[focus].tip, true);
  }

  /** The newest commit of a row is in view, and so is more than a speck of the rest. */
  private shows(row: number): boolean {
    const { cam, axis } = this;
    const list = this.lanes.commits[row] ?? [];
    const last = axis.pos[list[list.length - 1]];
    const x = last * cam.col + cam.tx;
    return x > 20 && x < this.edge && (cam.col >= 9 || (last - axis.pos[list[0]]) * cam.col > 40);
  }

  flyToChain(i: number): void {
    const m = this.model;
    if (!m || i < 0) return;
    this.aim = { chain: i, at: performance.now() };
    // With people it has no row, but its commits are somewhere.
    if (this.lanes.people) return this.flyToCommit(m.data.chains[i].tip);
    const [x0, x1] = this.spanOf(i);
    const y = this.lanes.rows.y[i];
    if (Number.isNaN(x0 + x1 + y)) return;
    const room = this.edge - 100;
    const col = clamp(room / Math.max(1, x1 - x0), Math.max(9, this.fitCol), Math.max(56, this.fitCol));
    // A branch too long for the map shows its newest part.
    const width = Math.min(room, (x1 - x0) * col);
    this.fly({ col, tx: 50 + (room + width) / 2 - x1 * col, top: y - this.room * 0.42 });
  }

  /** Where a branch starts and ends, in steps. */
  private spanOf(i: number): [number, number] {
    const { data, ends, states } = this.model!;
    const { pos } = this.axis;
    const or = (end: number, own: number) => (Number.isNaN(pos[end] ?? NaN) ? pos[own] : pos[end]);
    return [or(ends.from[i], data.chains[i].first), or(isFinished(states[i]) ? ends.into[i] : -1, data.chains[i].tip)];
  }

  /** The commit an arrow key goes to: along the branch, or to the row above or below. */
  neighbour(from: number, dir: 'newer' | 'older' | 'up' | 'down'): number {
    const m = this.model;
    const p = m && this.place(from);
    if (!m || !p) return -1;
    const { lanes, axis } = this;
    const { commits } = m.data;
    if (dir === 'older' || dir === 'newer') {
      const row = lanes.commits[lanes.rowOf(from)];
      const next = row[row.indexOf(from) + (dir === 'newer' ? 1 : -1)] ?? -1;
      if (next >= 0 || lanes.people) return next;
      // At the end of a branch, on to where it came from or went.
      if (dir === 'older') return commits[from].parents.find((i) => this.place(i)) ?? -1;
      return commits.findIndex((c, i) => c.parents.includes(from) && !!this.place(i));
    }
    const sign = dir === 'up' ? -1 : 1;
    let best = -1;
    let least = Infinity;
    lanes.commits.forEach((list, row) => {
      const rows = ((lanes.rows.y[row] - p.y) * sign) / lanes.rows.rowH;
      const i = rows > 0.01 ? nearest(axis.pos, list, p.pos) : -1;
      if (i < 0) return;
      const cost = rows * 6 + Math.abs(axis.pos[i] - p.pos);
      if (cost >= least) return;
      least = cost;
      best = i;
    });
    return best;
  }

  // --- What is where -------------------------------------------------------------------------

  private rowY(row: number): number {
    return HEAD_H + this.lift + this.lanes.rows.y[row] - this.cam.top;
  }

  private commitAt(x: number, y: number): number {
    // From far away there are only beads.
    if (this.hits.beads.length) return -1;
    const { col, tx } = this.cam;
    let best = -1;
    let least = 13;
    this.lanes.commits.forEach((list, row) => {
      const dy = Math.abs(this.rowY(row) - y);
      const i = dy < least ? nearest(this.axis.pos, list, (x - tx) / col) : -1;
      if (i < 0) return;
      const d = Math.hypot(this.axis.pos[i] * col + tx - x, dy);
      if (d >= least) return;
      least = d;
      best = i;
    });
    return best;
  }

  private beadAt(x: number, y: number): Bead | undefined {
    return this.hits.beads.find((b) => Math.hypot(b.x - x, b.y - y) < Math.max(9, b.r + 3));
  }

  private tagAt(x: number, y: number): Hits['tags'][number] | undefined {
    return this.hits.tags.find((t) => inside(t.box, x, y));
  }

  /** A branch by its name or its line. */
  private branchAt(x: number, y: number): number {
    const label = this.hits.labels.find((l) => inside(l.box, x, y));
    const m = this.model;
    if (label || !m || this.lanes.people) return label?.chain ?? -1;
    const at = (x - this.cam.tx) / this.cam.col;
    let best = -1;
    let least = 9;
    m.states.forEach((state, i) => {
      const d = Math.abs(this.rowY(i) - y);
      if (!(d < least)) return;
      const [from, to] = this.spanOf(i);
      // Open branches go on to their name.
      if (at < from || (at > to && isFinished(state))) return;
      least = d;
      best = i;
    });
    return best;
  }

  /** The card, or the month above it, whose heading is here. */
  private cardAt(x: number, y: number): { card: Stretch; at: number } | null {
    const { unit } = this.hits;
    const over = y < STRIP_H ? OVER[unit] : unit;
    if (y >= HEAD_H || x >= this.edge || !over) return null;
    const list = stretches(this.axis, over);
    const pos = (x - this.cam.tx) / this.cam.col;
    const at = firstAfter(list, pos);
    return list[at] && pos >= list[at].x0 ? { card: list[at], at: over === unit ? at : -1 } : null;
  }

  // --- Input ------------------------------------------------------------------------

  private pick(row: number): void {
    const { state: s, lanes } = this;
    if (!lanes.people) return this.cb.onFocus(s.focus === row ? -1 : row);
    const person = row < MOST_PEOPLE ? s.people[row] : undefined;
    if (person) this.cb.onPerson(s.author === person.key ? null : person.key);
  }

  private wheelBy(e: WheelEvent, delta: number): number {
    return delta * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.H : 1);
  }

  private wheel(e: WheelEvent, x: number): void {
    // Pinching on a touchpad arrives as Ctrl + scroll, in small steps.
    const f = Math.exp(-this.wheelBy(e, e.deltaY) * (e.ctrlKey ? 0.01 : 0.0016));
    this.cam.set(this.hold(this.cam.zoomedAt(x, f, this.fitCol)));
    this.dirty = true;
  }

  private bindInput(): void {
    const c = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      c.addEventListener(type, fn as EventListener, opts);
      this.disposers.push(() => c.removeEventListener(type, fn as EventListener, opts));
    };

    on('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.drag = { x: e.clientX, y: e.clientY, moved: 0 };
      this.cam.stop();
      c.setPointerCapture(e.pointerId);
    });

    on('pointermove', (e) => {
      const d = this.drag;
      if (!d) return this.updateHover(e.offsetX, e.offsetY);
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      d.moved += Math.abs(dx) + Math.abs(dy);
      d.x = e.clientX;
      d.y = e.clientY;
      if (d.moved <= 4) return;
      this.host.classList.add('dragging');
      this.pan(dx, dy);
      this.emitHover(null);
    });

    on('pointerleave', () => {
      if (!this.drag) this.setHover(NOTHING, null);
    });

    const stop = () => {
      this.host.classList.remove('dragging');
      this.drag = null;
    };
    on('pointercancel', stop);
    on('pointerup', (e) => {
      const d = this.drag;
      stop();
      if (d && d.moved <= 4) this.click(e);
    });

    on('contextmenu', (e) => {
      e.preventDefault();
      const { offsetX: x, offsetY: y } = e;
      if (y < HEAD_H) return;
      const bead = this.beadAt(x, y);
      const hit = this.tagAt(x, y)?.commit ?? (bead?.commits.length === 1 ? bead.commits[0] : this.commitAt(x, y));
      const branch = hit >= 0 ? -1 : bead && !this.lanes.people ? bead.row : this.branchAt(x, y);
      this.emitHover(null);
      this.cb.onContext(hit >= 0 ? { kind: 'commit', index: hit } : branch >= 0 ? { kind: 'chain', index: branch } : { kind: 'map' }, e.clientX, e.clientY);
    });

    on('dblclick', ({ offsetX: x, offsetY: y }) => {
      if (y < HEAD_H || this.tagAt(x, y) || this.beadAt(x, y) || this.commitAt(x, y) >= 0 || this.branchAt(x, y) >= 0) return;
      this.fly(this.cam.zoomedAt(x, 2, this.fitCol));
    });

    on(
      'wheel',
      (e) => {
        e.preventDefault();
        // Shift, or two fingers sideways on a touchpad.
        if (e.shiftKey) this.pan(-this.wheelBy(e, e.deltaY + e.deltaX), 0);
        else if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.pan(-this.wheelBy(e, e.deltaX), 0);
        else this.wheel(e, Math.min(e.offsetX, this.edge));
        this.emitHover(null);
      },
      { passive: false },
    );
  }

  private click(e: PointerEvent): void {
    const { offsetX: x, offsetY: y } = e;
    if (this.hits.work && inside(this.hits.work, x, y)) return this.cb.onOpenChanges();
    const heading = this.cardAt(x, y);
    if (heading) return this.showSteps(heading.card.x0, heading.card.x1, MAX_FIT);
    const tag = this.tagAt(x, y);
    const bead = tag ? undefined : this.beadAt(x, y);
    if (bead && bead.commits.length > 1) {
      this.setHover(NOTHING, null);
      return this.showSteps(bead.card.x0, bead.card.x1, 60);
    }
    const hit = tag?.commit ?? bead?.commits[0] ?? this.commitAt(x, y);
    if (hit >= 0) return e.ctrlKey || e.metaKey || e.shiftKey ? this.cb.onCompare(hit) : this.cb.onSelect(hit);
    // A click on the line of a branch is a click on the branch.
    const branch = this.branchAt(x, y);
    if (branch >= 0) this.pick(branch);
    else this.cb.onSelect(-1);
  }

  private setHover(next: typeof NOTHING, tip: Hover | null): void {
    const h = this.hover;
    if (h.row !== next.row || h.commit !== next.commit || h.card !== next.card) this.dirty = true;
    this.hover = next;
    this.names.highlight(next.row);
    this.emitHover(tip);
  }

  private hoverName(row: number, clientY: number): void {
    const branch = row >= 0 && !this.lanes.people;
    this.setHover({ ...NOTHING, row }, branch ? { kind: 'branch', index: row, x: this.edge, y: clientY - this.host.getBoundingClientRect().top, left: true } : null);
  }

  private updateHover(x: number, y: number): void {
    const m = this.model;
    if (!m || this.cam.flying) return;
    const { lanes, hits } = this;
    const show = (cursor: string, over: Partial<typeof NOTHING>, tip: Hover | null) => {
      this.canvas.style.cursor = cursor;
      this.setHover({ ...NOTHING, ...over }, tip);
    };
    const heading = this.cardAt(x, y);
    if (heading) return show('zoom-in', { card: heading.at }, { kind: 'note', ...this.whoIn(heading.card), x, y });
    if (y < HEAD_H || x >= this.edge) return show('', {}, null);
    if (hits.work && inside(hits.work, x, y)) return show('pointer', { row: m.data.commits[m.data.head].chain }, { kind: 'work', x, y });
    const tag = this.tagAt(x, y);
    if (tag) {
      const { subject, time } = m.data.commits[tag.commit];
      return show('pointer', { row: lanes.rowOf(tag.commit), commit: tag.commit }, { kind: 'note', title: tag.names.join(', '), meta: `On “${subject || '(no message)'}”, ${relTime(time)}`, x, y });
    }
    const bead = this.beadAt(x, y);
    if (bead && bead.commits.length > 1) return show('zoom-in', { row: bead.row, commit: bead.commits[0] }, { kind: 'note', ...this.about(bead), x, y });
    const hit = bead?.commits[0] ?? this.commitAt(x, y);
    if (hit >= 0) return show('pointer', { row: lanes.rowOf(hit), commit: hit }, { kind: 'commit', index: hit, x, y });
    const branch = this.branchAt(x, y);
    if (branch >= 0) return show('pointer', { row: branch }, { kind: 'branch', index: branch, x, y });
    show('', {}, null);
  }

  /** "7 commits by 3 people", and who. */
  private whoIn(s: Stretch): { title: string; meta: string } {
    const who: Who = new Map();
    for (let i = s.first; i <= s.last; i++) if (!Number.isNaN(this.axis.pos[i])) this.countPerson(who, i);
    const by = who.size === 1 ? [...who.values()][0].name : plural(who.size, 'person', 'people');
    return { title: `${plural(s.count, 'commit')} by ${by}`, meta: who.size > 1 ? `${sayWho(who)}. Click to zoom in.` : 'Click to zoom in' };
  }

  private about({ row, commits: list }: Bead): { title: string; meta: string } {
    const { commits, chains } = this.model!.data;
    const who: Who = new Map();
    for (const i of list) {
      if (this.lanes.people) count(who, String(commits[i].chain), chains[commits[i].chain].name);
      else this.countPerson(who, i);
    }
    const where = this.lanes.people ? `by ${this.state.people[row]?.name ?? 'others'}` : `on ${chains[row].name}`;
    return { title: `${plural(list.length, 'commit')} ${where}`, meta: `${sayWho(who)}. Click to zoom in.` };
  }

  private countPerson(who: Who, commit: number): void {
    const { author, email } = this.model!.data.commits[commit];
    count(who, this.cb.personKey(author, email), author);
  }

  // --- Frame ------------------------------------------------------------------------------

  private frame(now: number): void {
    const { model, cam, W, H, edge } = this;
    if (this.paused || !model || !W) return;
    const moving = cam.step(now);
    if (!moving && !this.stale) return;
    if (this.namesStale) this.showNames();
    const top = this.names.scrollTo(cam.top);
    // The names are where the browser puts them, which may be half a pixel off.
    if (!moving) cam.top = top;
    const { theme, state, axis, lanes, lift, hover } = this;
    const { commits, chains } = model.data;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const { hits, background } = this.painter.draw({
      W,
      H,
      edge,
      cam,
      lift,
      theme,
      model,
      axis,
      lanes,
      state,
      look: state.look,
      checks: state.checks,
      stashes: state.stashes,
      hover,
      photo: (i) => {
        const c = commits[i];
        return this.photos.of({ key: this.cb.personKey(c.author, c.email), email: c.email, hash: c.hash });
      },
      personKey: this.cb.personKey,
    });
    this.hits = hits;
    if (background !== this.background) this.host.style.background = this.background = background;
    this.photos.ask();
    if (axis.days.length) {
      // The same colour as the frame: the branch you look at, or else the one you are on.
      const here = commits[model.data.head]?.chain ?? Math.max(0, chains.findIndex((c) => c.isMain));
      const lead = state.focus >= 0 ? state.focus : here;
      if (this.overviewStale) {
        this.overview.set({
          from: Math.floor(dayAt(axis, 0)),
          to: Math.ceil(dayAt(axis, axis.length)),
          days: axis.pos.map((p) => (Number.isNaN(p) ? NaN : dayAt(axis, p))),
          match: state.focus >= 0 ? Uint8Array.from(commits, (c, i) => Number(c.chain === lead && (state.authorMask?.[i] ?? 1))) : state.authorMask,
          fresh: state.fresh,
        });
        this.overviewStale = false;
      }
      this.overview.draw(theme, model.colors[lead], dayAt(axis, -cam.tx / cam.col), dayAt(axis, (edge - cam.tx) / cam.col));
    }
    this.dirty = moving;
  }

  private showNames(): void {
    this.namesStale = false;
    const { model, state, lanes, theme, lift, news } = this;
    const width = this.W - RIGHT - this.edge;
    this.names.show(namesOf({ model: model!, state, lanes, theme, lift, news, width, photos: this.photos.urls, mostPeople: MOST_PEOPLE }));
  }
}

/** The commit of a row (oldest first) that is closest to a step, or -1. */
function nearest(pos: Float64Array, row: number[], x: number): number {
  let lo = 0;
  let hi = row.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pos[row[mid]] < x) lo = mid + 1;
    else hi = mid;
  }
  if (!lo || lo === row.length) return row[Math.max(0, lo - 1)] ?? -1;
  return x - pos[row[lo - 1]] < pos[row[lo]] - x ? row[lo - 1] : row[lo];
}

function count(who: Who, key: string, name: string): void {
  const hit = who.get(key);
  if (hit) hit.count++;
  else who.set(key, { name, count: 1 });
}

/** "Ana 3, Rui 2 and 4 more". */
function sayWho(who: Who): string {
  const list = [...who.values()].sort((a, b) => b.count - a.count);
  if (list.length === 1) return list[0].name;
  const text = list.slice(0, 6).map((p) => `${p.name} ${p.count}`).join(', ');
  return list.length > 6 ? `${text} and ${list.length - 6} more` : text;
}
