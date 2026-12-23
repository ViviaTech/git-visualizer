/**
 * The list view: one commit per row, newest at the top. Branch names on the
 * left, joined by a line to the tip of their branch; the graph with each
 * author's photo as the commit dot; then a card per day (or week, month...)
 * with the message, the author, a green/red bar of lines added and removed,
 * and the time. The heading of a card stays on top while you scroll past it.
 *
 * Everything is drawn on one canvas that sticks to the top of a scrolling
 * box, so the scrollbar and trackpad scrolling are the browser's own and
 * only the rows on screen are drawn.
 */
import { columnsBetween, computeListLayout, type ListLayout } from '../../core/listLayout';
import type { Look } from '../../core/settings';
import type { AvatarRequest, Check, GraphData, GraphRef, Stash } from '../../core/types';
import { blend, changeColors, inkOn, openPlate, quietInk, quietLine, quietPlate, readTheme, withAlpha, type Theme } from '../map/theme';
import { drawCard, drawCheck, drawCommit, drawDot, drawPerson, drawRing, drawStash, fit, roundRect, withAlphaAny } from '../paint';
import { CHECK_TEXT, fullDate, plural, relTime, stashName } from '../ui/format';
import { RowActions } from './actions';
import { Ground } from './backdrop';
import { NARROW, changeBar, columnsFor, graphSize, shortCount, type Columns, type GraphSize } from './columns';
import { groupRows, rowDate, type DateGroup, type DateGroups } from './groups';
import { ListRows, describeCommit, type Row as TextRow } from './rows';

const ROW_H: Record<Look['rows'], number> = { compact: 26, normal: 32, roomy: 40 };
/** The heading of a card. The stylesheet has the same number. */
const HEAD_H = 38;
/** Space above the first card, between cards, and under the last row of a card. */
const GAP = 12;
const CARD_PAD = 6;
/** The buttons at the end of a row. The stylesheet has the same number. */
const ACTIONS_H = 26;
/** Room at the end for a line about where the history starts. */
const FOOT_H = 64;
/** From the graph to the cards, and from the cards to the right edge. */
const CARD_LEFT = 8;
const CARD_RIGHT = 10;
/** From the edge of a card to its text. */
const TEXT = 24;
const R = 10;
/** Without a face, and then of a merge. */
const DOT = 5.5;
const SMALL_DOT = 3.5;
const TAG_H = 20;
/** Faces next to a heading. */
const FACES = 5;
/** Text that covers other rows waits until you mean it. */
const TIP_MS = 350;
/** Rows a screen reader can reach above and below the ones on screen. */
const MORE_ROWS = 6;
/** The graph only gives room back this long after you stop scrolling, so the text stays still. */
const SETTLE_MS = 220;

/** What the mouse is on, for the text next to it. */
export type ListHover = { kind: 'commit' | 'branch'; index: number } | { kind: 'note'; title: string; meta: string };

export type ListTarget = { kind: 'commit'; index: number } | { kind: 'chain'; index: number };

export interface ListCallbacks {
  onSelect(commit: number): void;
  onCompare(commit: number): void;
  onFocus(chain: number): void;
  onContext(target: ListTarget, x: number, y: number): void;
  onOpenChanges(): void;
  onCopy(commit: number): void;
  onHover(h: (ListHover & { x: number; y: number }) | null): void;
  /** Rows on screen whose line counts or photos aren't known yet. */
  onNeed(hashes: string[], people: AvatarRequest[]): void;
  /** Commits that show for the first time. */
  onSee(hashes: string[]): void;
  /** The mark of what was put aside at this commit. */
  onStash(commit: number): void;
}

export interface ListState {
  data: GraphData | null;
  colors: string[];
  hidden: Set<number>;
  focus: number;
  selected: number;
  compare: number;
  dimMerged: boolean;
  look: Look;
  uncommitted: number;
  authorMask: Uint8Array | null;
  /** 1 for commits that are new since the last visit. */
  fresh: Uint8Array | null;
  chainMask: Uint8Array | null;
  pulls: Map<number, number>;
  stats: Map<string, [number, number]>;
  /** Photo URL per person key; null means none, so initials are drawn. */
  avatars: Map<string, string | null>;
  /** What the tests said, per commit hash. */
  checks: Map<string, Check | null>;
  /** What was put aside, by the commit it was made on. */
  stashes: Map<number, Stash[]>;
  personKey(name: string, email: string): string;
}

interface Tag {
  text: string;
  chain: number;
  kind: GraphRef['kind'] | 'merged' | 'stash';
}

interface Person {
  key: string;
  name: string;
  email: string;
  hash: string;
  count: number;
}

/** A date heading with its rows, and where they are from the top of the list. */
interface Card extends DateGroup {
  top: number;
  bottom: number;
  /** Who made these commits, most first. Found when the card first shows. */
  people?: Person[];
}

/** A row on screen: its commit, and the middle of its dot. */
interface RowAt {
  r: number;
  i: number;
  y: number;
  x: number;
  tags: Tag[];
}

/** Everything the parts of one frame share. */
interface Frame {
  d: GraphData;
  l: ListLayout;
  rows: RowAt[];
  /** First and last row that shows. The first may be -1, for uncommitted changes. */
  r0: number;
  r1: number;
  cards: Card[];
  graphW: number;
  cardX: number;
  cardR: number;
  /** Where the message has to stop, and where the author's name starts. */
  msgEnd: number;
  authorX: number;
  /** Rows slide under the heading that stays on top. This is its bottom. */
  under: number;
  /** What is behind it all. */
  ground: Ground;
  /** Photos to ask for. */
  want: Map<string, AvatarRequest>;
  needStats: string[];
  /** Commits that show for the first time. */
  seen: string[];
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const inside = (b: Box, x: number, y: number) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

/** "fix(list): keep the dates (#12)" in its three parts. The middle one is what you read. */
const SUBJECT = /^((?:[a-z]+)(?:\([^)]*\))?!?:\s+)?(.*?)(\s+\(#\d+\))?$/i;

export class ListView {
  private scroller: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private spacer: HTMLDivElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private theme: Theme = readTheme();
  private W = 0;
  private H = 0;
  private columns: Columns = columnsFor(1000);
  /** Room for the graph right now, on its way to what the rows on screen need. Null before the first frame. */
  private graph: GraphSize | null = null;
  private easedAt = 0;
  private scrolledAt = 0;
  private settleTimer = 0;
  /** The same rows as text, for screen readers. */
  private rows: ListRows;
  private rowsTimer = 0;
  private state: ListState;
  private layout: ListLayout | null = null;
  private tagsAt = new Map<number, Tag[]>();
  private wip = 0;
  private dates: DateGroups | null = null;
  private cards: Card[] = [];
  /** Where each row starts, from the top of the list. The first one may be the uncommitted changes. */
  private tops = new Float64Array(0);
  private total = 0;
  /** Room for the longest branch name. */
  private names = Infinity;
  /** The CSS background it has now. */
  private behind = '';
  private actions: RowActions;
  private hoverRow = -2;
  private hoverChain = -1;
  private pointer: { x: number; y: number } | null = null;
  private labelHits: (Box & { chain: number })[] = [];
  private stashHits: (Box & { commit: number })[] = [];
  private tipHits: (Box & { tip: ListHover })[] = [];
  private tipTimer = 0;
  private tipKey = '';
  private images = new Map<string, HTMLImageElement>();
  private askedStats = new Set<string>();
  private askedPeople = new Set<string>();
  private seen = new Set<string>();
  /** Some commit has tests. */
  private hasChecks = false;

  /** The setting for photos changed: forget who was asked about. New state must follow. */
  askPhotosAgain(): void {
    this.askedPeople.clear();
  }

  /** Tells about the commits on screen once more. */
  seeAgain(): void {
    this.seen.clear();
    this.dirty = true;
  }

  private needTimer = 0;
  private stale = true;
  private raf = 0;
  private disposers: (() => void)[] = [];

  constructor(
    private host: HTMLElement,
    private cb: ListCallbacks,
    initial: ListState,
  ) {
    this.state = initial;
    this.scroller = document.createElement('div');
    this.scroller.className = 'list-scroll';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'list-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.spacer = document.createElement('div');
    this.rows = new ListRows(
      () => this.rowH,
      (row) => this.tops[row],
      (row) => (row < this.wip ? this.cb.onOpenChanges() : this.cb.onSelect(this.layout!.rows[row - this.wip])),
      (row, x, y) => row >= this.wip && this.cb.onContext({ kind: 'commit', index: this.layout!.rows[row - this.wip] }, x, y),
    );
    this.actions = new RowActions({
      onCopy: (i) => this.cb.onCopy(i),
      onCompare: (i) => this.cb.onCompare(i),
      onMore: (i, x, y) => this.cb.onContext({ kind: 'commit', index: i }, x, y),
    });
    this.scroller.append(this.canvas, this.spacer, this.rows.el, this.actions.el);
    host.append(this.scroller);
    this.ctx = this.canvas.getContext('2d')!;

    const ro = new ResizeObserver(() => this.resize());
    ro.observe(host);
    const mo = new MutationObserver(() => {
      this.theme = readTheme();
      this.dirty = true;
    });
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    const onScroll = () => {
      this.scrolledAt = performance.now();
      this.tip(null);
      // Another row is under the mouse now.
      if (this.pointer) this.hoverRow = this.rowAt(this.pointer.y);
      this.dirty = true;
    };
    this.scroller.addEventListener('scroll', onScroll, { passive: true });
    this.disposers.push(
      () => ro.disconnect(),
      () => mo.disconnect(),
      () => this.scroller.removeEventListener('scroll', onScroll),
      () => this.tip(null),
      () => this.actions.dispose(),
      () => this.scroller.remove(),
    );
    this.bindInput();
    this.rebuild();
    this.resize();
  }

  /** Setting it asks for a frame. Without one to draw, nothing runs at all. */
  private get dirty(): boolean {
    return this.stale;
  }
  private set dirty(on: boolean) {
    this.stale = on;
    if (!on || this.raf) return;
    this.raf = requestAnimationFrame((now) => {
      this.raf = 0;
      this.draw(now);
    });
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.needTimer);
    clearTimeout(this.settleTimer);
    clearTimeout(this.rowsTimer);
    clearTimeout(this.tipTimer);
    this.disposers.forEach((d) => d());
  }

  set(s: Partial<ListState>): void {
    const relayout = (s.data !== undefined && s.data !== this.state.data) || (s.hidden !== undefined && s.hidden !== this.state.hidden) || (s.stashes !== undefined && s.stashes !== this.state.stashes);
    const wipChanged = s.uncommitted !== undefined && (s.uncommitted > 0) !== (this.state.uncommitted > 0);
    const pulls = this.state.pulls;
    const hash = this.selectedHash;
    const { look } = this.state;
    const next = s.look ?? look;
    const restore = next.rows !== look.rows && !relayout ? this.holdPlace() : null;
    const had = this.hasChecks;
    if (s.checks && s.checks !== this.state.checks) this.hasChecks = [...s.checks.values()].some(Boolean);
    this.state = { ...this.state, ...s };
    if (relayout || wipChanged || restore) {
      this.rebuild();
      restore?.();
    } else if (next.authors !== look.authors || next.changes !== look.changes || this.hasChecks !== had) this.measureNames();
    else if (this.state.pulls !== pulls) this.measureNames();
    // A screen reader reads the selected row as soon as it changes.
    if (this.selectedHash !== hash) {
      this.writeRows();
      // The details that open may cover the row you clicked.
      this.scrollToCommit(this.state.selected);
    }
    this.dirty = true;
  }

  /** Remembers the first row below the heading. What it gives puts that row back there, once the rows have another height. */
  private holdPlace(): (() => void) | null {
    if (!this.layout?.rows.length) return null;
    const top = this.scroller.scrollTop;
    const row = Math.min(this.layout.rows.length - 1, this.rowBelow(top + HEAD_H));
    const from = this.tops[row + this.wip] - top;
    return () => {
      if (top > 0) this.scroller.scrollTop = this.tops[row + this.wip] - from;
    };
  }

  private get rowH(): number {
    return ROW_H[this.state.look.rows];
  }

  private get selectedHash(): string | undefined {
    return this.state.data?.commits[this.state.selected]?.hash;
  }

  // --- Layout ------------------------------------------------------------------------

  private rebuild(): void {
    const d = this.state.data;
    this.tagsAt.clear();
    if (!d) {
      this.layout = null;
      this.cards = [];
      this.total = 0;
      this.sizeSpacer();
      return;
    }
    this.layout = computeListLayout(d, this.state.hidden);
    const headHidden = d.head < 0 || this.layout.rowOf[d.head] < 0;
    this.wip = this.state.uncommitted > 0 && !headHidden ? 1 : 0;

    // Tags per commit: the branch that ends here first, then other refs.
    const rank = (t: Tag) => (t.kind === 'branch' ? 0 : t.kind === 'head' ? 0 : t.kind === 'remote' ? 1 : t.kind === 'merged' ? 2 : t.kind === 'stash' ? 4 : 3);
    for (const r of d.refs) {
      const list = this.tagsAt.get(r.commit) ?? [];
      list.push({ text: r.name, chain: d.commits[r.commit].chain, kind: r.kind });
      this.tagsAt.set(r.commit, list);
    }
    d.chains.forEach((ch, i) => {
      if (ch.nameSource === 'merge') {
        const list = this.tagsAt.get(ch.tip) ?? [];
        list.push({ text: ch.name, chain: i, kind: 'merged' });
        this.tagsAt.set(ch.tip, list);
      }
    });
    if (d.head >= 0 && !d.headBranch) {
      const list = this.tagsAt.get(d.head) ?? [];
      list.unshift({ text: 'HEAD', chain: d.commits[d.head].chain, kind: 'head' });
      this.tagsAt.set(d.head, list);
    }
    for (const [i, stashes] of this.state.stashes) {
      const list = this.tagsAt.get(i) ?? [];
      list.push({ text: plural(stashes.length, 'stash', 'stashes'), chain: d.commits[i].chain, kind: 'stash' });
      this.tagsAt.set(i, list);
    }
    for (const [i, list] of this.tagsAt) {
      const ch = d.chains[d.commits[i].chain];
      list.sort((a, b) => {
        const own = (t: Tag) => (t.text === ch.name && ch.tip === i ? -1 : 0);
        const head = (t: Tag) => (t.text === d.headBranch ? -2 : 0);
        return head(a) - head(b) || own(a) - own(b) || rank(a) - rank(b);
      });
    }
    this.dates = groupRows(this.layout.rows.map((i) => d.commits[i].time));
    this.place();
    this.measureNames();
    this.sizeSpacer();
  }

  /** Puts the cards and their rows under each other. */
  private place(): void {
    const { groups } = this.dates!;
    this.tops = new Float64Array(this.rowCount);
    let y = GAP;
    if (this.wip) {
      this.tops[0] = y;
      y += this.rowH + GAP;
    }
    this.cards = groups.map((g) => {
      const top = y;
      y += HEAD_H;
      for (let r = g.first; r <= g.last; r++, y += this.rowH) this.tops[r + this.wip] = y;
      y += CARD_PAD;
      const card = { ...g, top, bottom: y };
      y += GAP;
      return card;
    });
    this.total = y - GAP + FOOT_H;
  }

  /** The column with branch names is only as wide as the longest one. */
  private measureNames(): void {
    const ctx = this.ctx;
    const d = this.state.data;
    ctx.font = `600 11px ${this.theme.font}`;
    let most = 0;
    for (const [i, tags] of this.tagsAt) if (this.layout!.rowOf[i] >= 0) most = Math.max(most, this.labelWidth(tags[0], tags.length - 1, !!d && this.isHeadTag(tags[0], i)).all);
    this.names = Math.ceil(most) + 22;
    this.columns = columnsFor(this.W, this.names, { ...this.state.look, checks: this.hasChecks });
    this.graph = null;
  }

  private isHeadTag(tag: Tag, commit: number): boolean {
    const d = this.state.data!;
    return tag.text === d.headBranch && commit === d.head;
  }

  /** The label itself, and with what stands in front of it. The font must be set. */
  private labelWidth(tag: Tag, more: number, head: boolean): { label: number; pull: number; all: number } {
    const pr = this.pullOf(tag);
    const pull = pr ? this.ctx.measureText(`#${pr}`).width + 8 : 0;
    const label = this.ctx.measureText(tag.text).width + 16 + (head ? 38 : 0) + (tag.kind === 'tag' ? 12 : tag.kind === 'stash' ? 14 : 0);
    return { label, pull, all: label + pull + (more ? 28 : 0) };
  }

  private pullOf(tag: Tag): number | undefined {
    return tag.kind === 'branch' || tag.kind === 'remote' ? this.state.pulls.get(tag.chain) : undefined;
  }

  private get rowCount(): number {
    return (this.layout?.rows.length ?? 0) + this.wip;
  }

  private sizeSpacer(): void {
    this.spacer.style.height = `${Math.max(0, this.total - this.H)}px`;
  }

  private resize(): void {
    // The scrollbar takes room on the right, so measure inside it.
    this.W = this.scroller.clientWidth || this.host.clientWidth;
    this.columns = columnsFor(this.W, this.names, { ...this.state.look, checks: this.hasChecks });
    this.graph = null;
    const before = this.H;
    this.H = this.host.clientHeight;
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    this.canvas.style.width = `${this.W}px`;
    this.canvas.style.height = `${this.H}px`;
    this.sizeSpacer();
    const row = this.state.selected >= 0 && this.layout ? this.layout.rowOf[this.state.selected] : -1;
    if (row >= 0 && this.rowY(row) < before && this.rowY(row) > HEAD_H) this.scrollToCommit(this.state.selected, false);
    this.dirty = true;
  }

  /** Screen y of a row's centre. Row -1 is the "uncommitted changes" row when there is one. */
  private rowY(row: number): number {
    return this.tops[row + this.wip] + this.rowH / 2 - this.scroller.scrollTop;
  }

  /** The first row that ends below `y`, from the top of the list. One past the last when there is none. */
  private rowBelow(y: number): number {
    let lo = 0;
    let hi = this.tops.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.tops[mid] + this.rowH > y) hi = mid;
      else lo = mid + 1;
    }
    return lo - this.wip;
  }

  /** The row under a point on screen, or -3 between cards and on headings. */
  private rowAt(y: number): number {
    const at = y + this.scroller.scrollTop;
    const r = this.rowBelow(at);
    if (r >= (this.layout?.rows.length ?? 0) || this.tops[r + this.wip] > at) return -3;
    const stuck = this.stuckHead();
    return y < stuck ? -3 : r;
  }

  /** The bottom of the heading that stays on top, or 0 when none covers rows. */
  private stuckHead(): number {
    const scroll = this.scroller.scrollTop;
    const card = this.cards.find((c) => c.bottom > scroll);
    return card && card.top < scroll ? Math.min(0, card.bottom - scroll - HEAD_H) + HEAD_H : 0;
  }

  private get LW(): number {
    return this.columns.label;
  }

  private colX(col: number): number {
    return this.LW + 16 + col * this.graph!.gap;
  }

  /** Moves the graph's width towards what rows `first` to `last` need. */
  private fitGraph(first: number, last: number, now: number): void {
    const goal = graphSize(columnsBetween(this.layout!, first, last), this.W, this.columns);
    const g = this.graph;
    const near = g && Math.abs(goal.width - g.width) < 0.5 && Math.abs(goal.gap - g.gap) < 0.1;
    if (!g || near || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.graph = goal;
      this.easedAt = 0;
      return;
    }
    const wait = this.scrolledAt + SETTLE_MS - performance.now();
    if (goal.width < g.width && wait > 0) {
      clearTimeout(this.settleTimer);
      this.settleTimer = window.setTimeout(() => (this.dirty = true), wait + 10);
      this.easedAt = 0;
      return;
    }
    const dt = this.easedAt ? Math.min(50, now - this.easedAt) : 16;
    this.easedAt = now;
    const part = 1 - Math.exp(-dt / 55);
    this.graph = { width: g.width + (goal.width - g.width) * part, gap: g.gap + (goal.gap - g.gap) * part };
    this.dirty = true;
  }

  /** Writes the rows on screen, and the selected one, as text for screen readers. */
  private writeRows(): void {
    clearTimeout(this.rowsTimer);
    this.rowsTimer = 0;
    const { data: d, selected, stats, pulls, uncommitted, fresh } = this.state;
    const l = this.layout;
    if (!d || !l) return;
    const top = this.scroller.scrollTop;
    const first = Math.max(-this.wip, this.rowBelow(top) - MORE_ROWS);
    const last = Math.min(l.rows.length - 1, this.rowBelow(top + this.H) + MORE_ROWS);
    const at = selected >= 0 ? l.rowOf[selected] : -1;
    const list: TextRow[] = [];
    const add = (r: number) => {
      const i = l.rows[r];
      const text =
        r < 0
          ? `${uncommitted} uncommitted ${uncommitted === 1 ? 'change' : 'changes'}. Opens Source Control`
          : describeCommit(d, i, { check: this.state.checks.get(d.commits[i].hash), stashes: this.state.stashes.get(i)?.length, fresh: !!fresh?.[i], stats: stats.get(d.commits[i].hash), pull: pulls.get(d.commits[i].chain) });
      list.push({ row: r + this.wip, text, selected: i !== undefined && i === selected });
    };
    if (at >= 0 && at < first) add(at);
    for (let r = first; r <= last; r++) add(r);
    if (at > last) add(at);
    this.rows.show(list, this.rowCount, this.total);
  }

  // --- Scrolling ------------------------------------------------------------------------

  scrollToCommit(i: number, smooth = true): void {
    const l = this.layout;
    if (!l || i < 0 || l.rowOf[i] < 0) return;
    const y = this.tops[l.rowOf[i] + this.wip];
    const top = this.scroller.scrollTop;
    if (y >= top + HEAD_H && y + this.rowH <= top + this.H) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.scroller.scrollTo({ top: Math.max(0, y - this.H / 3), behavior: smooth && !reduce ? 'smooth' : 'auto' });
  }

  scrollToTop(): void {
    this.scroller.scrollTo({ top: 0 });
  }

  /** The commit `delta` rows away from `from` (or the first row), for the arrow keys. */
  neighbour(from: number, delta: number): number {
    const l = this.layout;
    if (!l || !l.rows.length) return -1;
    const r = (from >= 0 ? l.rowOf[from] : -1) + delta;
    return l.rows[Math.max(0, Math.min(l.rows.length - 1, r))];
  }

  /** Rows that fit on screen, for Page Up and Page Down. */
  get page(): number {
    return Math.max(1, Math.floor((this.H - HEAD_H) / this.rowH) - 1);
  }

  // --- Input ---------------------------------------------------------------------------------

  private local(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private labelAt(x: number, y: number): number {
    return this.labelHits.find((b) => inside(b, x, y))?.chain ?? -1;
  }

  /** Shows the text for what is under the mouse, or takes it away. */
  private tip(at: { x: number; y: number } | null): void {
    const hit = at ? this.tipHits.find((b) => inside(b, at.x, at.y)) : undefined;
    const key = hit ? JSON.stringify(hit.tip) : '';
    if (key === this.tipKey) return;
    clearTimeout(this.tipTimer);
    if (this.tipKey) this.cb.onHover(null);
    this.tipKey = key;
    if (!hit) return;
    const show = () => this.pointer && this.cb.onHover({ ...hit.tip, ...this.pointer });
    // The card of a branch waits by itself.
    this.tipTimer = window.setTimeout(show, hit.tip.kind === 'branch' ? 0 : TIP_MS);
  }

  private leave(): void {
    this.pointer = null;
    this.hoverRow = -2;
    this.hoverChain = -1;
    this.tip(null);
    this.dirty = true;
  }

  private bindInput(): void {
    const c = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void) => {
      c.addEventListener(type, fn as EventListener);
      this.disposers.push(() => c.removeEventListener(type, fn as EventListener));
    };
    on('pointermove', (e) => {
      const p = this.local(e);
      this.pointer = p;
      this.tip(p);
      const row = this.rowAt(p.y);
      const chain = this.labelAt(p.x, p.y);
      if (row !== this.hoverRow || chain !== this.hoverChain) this.dirty = true;
      this.hoverRow = row;
      this.hoverChain = chain;
      c.style.cursor = row >= -1 ? 'pointer' : '';
    });
    on('pointerleave', (e) => {
      // The buttons on a row belong to it.
      if (this.actions.el.contains(e.relatedTarget as Node | null)) this.tip(null);
      else this.leave();
    });
    this.actions.el.addEventListener('pointerleave', (e) => e.relatedTarget !== c && this.leave());
    on('click', (e) => {
      const p = this.local(e);
      const row = this.rowAt(p.y);
      if (row === -1 && this.wip) {
        this.cb.onOpenChanges();
        return;
      }
      if (row < 0 || !this.layout) return;
      const stash = this.stashHits.find((b) => inside(b, p.x, p.y));
      if (stash) return this.cb.onStash(stash.commit);
      const chain = this.labelAt(p.x, p.y);
      if (chain >= 0) {
        this.cb.onFocus(this.state.focus === chain ? -1 : chain);
        return;
      }
      const i = this.layout.rows[row];
      if (e.ctrlKey || e.metaKey || e.shiftKey) this.cb.onCompare(i);
      else this.cb.onSelect(this.state.selected === i ? -1 : i);
    });
    on('contextmenu', (e) => {
      e.preventDefault();
      this.tip(null);
      const p = this.local(e);
      const chain = this.labelAt(p.x, p.y);
      if (chain >= 0) {
        this.cb.onContext({ kind: 'chain', index: chain }, e.clientX, e.clientY);
        return;
      }
      const row = this.rowAt(p.y);
      if (row >= 0 && this.layout) this.cb.onContext({ kind: 'commit', index: this.layout.rows[row] }, e.clientX, e.clientY);
    });
  }

  // --- Drawing -------------------------------------------------------------------------------

  /** Merged branches step back: greyer, fainter lines and dots, and quieter text that is still easy to read. */
  private isQuiet(i: number): boolean {
    const ch = this.state.data!.chains[i];
    return this.state.dimMerged && ch.merged && !ch.isMain;
  }

  private chainAlpha(i: number): number {
    const s = this.state;
    let a = 1;
    if (s.focus >= 0) a = i === s.focus ? 1 : 0.18;
    else if (this.hoverChain >= 0) a = i === this.hoverChain ? 1 : 0.4;
    else if (this.isQuiet(i)) a = 0.75;
    if (s.chainMask && !s.chainMask[i]) a *= 0.35;
    return a;
  }

  /** The colour of a branch. A quiet one is mostly grey. */
  private chainColor(i: number): string {
    const col = this.state.colors[i];
    return this.isQuiet(i) && this.state.focus !== i && this.hoverChain !== i ? quietLine(col, this.theme) : col;
  }

  private commitAlpha(i: number): number {
    const s = this.state;
    const a = this.chainAlpha(s.data!.commits[i].chain);
    return s.authorMask && !s.authorMask[i] ? Math.min(a, 0.28) : a;
  }

  /** For words: only what you filtered out yourself fades. */
  private textAlpha(i: number): number {
    const s = this.state;
    const { chain } = s.data!.commits[i];
    const out = (s.focus >= 0 && chain !== s.focus) || (s.authorMask && !s.authorMask[i]);
    return out ? 0.42 : 1;
  }

  private image(url: string): HTMLImageElement | null {
    let img = this.images.get(url);
    if (!img) {
      img = new Image();
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.onload = () => (this.dirty = true);
      img.onerror = () => (this.dirty = true);
      img.src = url;
      this.images.set(url, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  /** The photo of a person, when it's here. Asks for it the first time. */
  private photo(p: { key: string; email: string; hash: string }, want: Map<string, AvatarRequest>): HTMLImageElement | null {
    const url = this.state.avatars.get(p.key);
    if (url === undefined && !this.askedPeople.has(p.key)) want.set(p.key, { key: p.key, email: p.email, hash: p.hash });
    return url ? this.image(url) : null;
  }

  private draw(now: number): void {
    this.stale = false;
    const ctx = this.ctx;
    const d = this.state.data;
    const l = this.layout;
    const { W, H } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    this.labelHits = [];
    this.stashHits = [];
    this.tipHits = [];
    if (!d || !l) return;

    const scroll = this.scroller.scrollTop;
    const r0 = this.rowBelow(scroll);
    const r1 = Math.min(l.rows.length - 1, this.rowBelow(scroll + H));
    // Only the rows that really show decide how wide the graph is.
    this.fitGraph(Math.max(0, this.rowBelow(scroll + HEAD_H)), Math.max(0, r1), now);
    const graphW = this.graph!.width;
    const cardX = this.LW + graphW + CARD_LEFT;
    const cardR = W - CARD_RIGHT;
    const { author, check, changes, date } = this.columns;
    const rows: RowAt[] = [];
    for (let r = Math.max(0, r0); r <= r1; r++) {
      const i = l.rows[r];
      rows.push({ r, i, y: this.rowY(r), x: this.colX(l.colOf[d.commits[i].chain]), tags: this.tagsAt.get(i) ?? [] });
    }
    const f: Frame = {
      d,
      l,
      rows,
      r0,
      r1,
      cards: this.cards.filter((c) => c.bottom > scroll && c.top < scroll + H),
      graphW,
      cardX,
      cardR,
      msgEnd: cardR - date - changes - author - check - 12,
      authorX: cardR - date - changes - author,
      under: this.stuckHead(),
      ground: this.groundFor(d),
      want: new Map(),
      needStats: [],
      seen: [],
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.textBaseline = 'middle';

    this.drawCards(f);
    // Rows slide under the heading on top. The graph runs on beside it.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, cardX, H);
    ctx.rect(cardX, f.under, W - cardX, H);
    ctx.clip();
    this.drawRowFills(f);
    ctx.restore();
    this.drawGraph(f);
    this.drawLabels(f);
    ctx.save();
    ctx.beginPath();
    ctx.rect(cardX, f.under, W - cardX, H);
    ctx.clip();
    this.drawMessages(f);
    ctx.restore();
    this.drawHeadings(f);
    this.drawEnd(f);
    this.drawBehind(f);
    this.placeActions(f);

    // The text for screen readers follows, a moment after scrolling stops.
    clearTimeout(this.rowsTimer);
    this.rowsTimer = window.setTimeout(() => this.writeRows(), 120);

    // Ask for what's missing, a moment after scrolling stops.
    const { needStats, want, seen } = f;
    if (needStats.length || want.size || seen.length) {
      clearTimeout(this.needTimer);
      this.needTimer = window.setTimeout(() => {
        needStats.forEach((h) => this.askedStats.add(h));
        for (const key of want.keys()) this.askedPeople.add(key);
        if (needStats.length || want.size) this.cb.onNeed(needStats, [...want.values()]);
        seen.forEach((h) => this.seen.add(h));
        if (seen.length) this.cb.onSee(seen);
      }, 140);
    }
  }

  /** Lit by the branch you look at, or else the one you are on. */
  private groundFor(d: GraphData): Ground {
    const { colors, focus, look } = this.state;
    const here = d.commits[d.head]?.chain ?? Math.max(0, d.chains.findIndex((c) => c.isMain));
    // Not the real middle of the graph, which moves while it changes width.
    return new Ground(this.theme, { color: colors[focus >= 0 ? focus : here] ?? '#808080', x: this.LW + 60, width: this.W, glow: look.glow });
  }

  private drawCards(f: Frame): void {
    const ctx = this.ctx;
    const t = this.theme;
    const scroll = this.scroller.scrollTop;
    const card = (top: number, bottom: number) => drawCard(ctx, t, f.cardX, top, f.cardR - f.cardX, bottom - top);
    if (f.r0 < 0) card(this.tops[0] - scroll, this.tops[0] + this.rowH - scroll);
    // A card that started above the screen has no top edge.
    for (const c of f.cards) card(Math.max(-20, c.top - scroll), Math.min(this.H + 20, c.bottom - scroll));
  }

  private drawRowFills(f: Frame): void {
    const ctx = this.ctx;
    const s = this.state;
    const t = this.theme;
    const left = 6;
    const right = f.cardR - 4;
    for (let r = f.r0; r <= f.r1; r++) {
      const y = this.rowY(r) - this.rowH / 2 + 1;
      const i = r >= 0 ? f.l.rows[r] : -1;
      const col = this.chainColor(f.d.commits[i >= 0 ? i : f.d.head].chain);
      if (i >= 0 && i === f.d.head) {
        // Where you are: light that falls from its dot onto the message.
        const light = ctx.createLinearGradient(f.cardX, 0, f.cardX + (right - f.cardX) * 0.7, 0);
        light.addColorStop(0, withAlpha(col, t.dark ? 0.18 : 0.12));
        light.addColorStop(1, withAlpha(col, 0));
        ctx.globalAlpha = this.textAlpha(i);
        ctx.fillStyle = light;
        roundRect(ctx, f.cardX + 4, y, right - f.cardX - 4, this.rowH - 2, 6);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (i >= 0 && s.fresh?.[i]) {
        // New since your last visit: a tint, and a mark on the edge of the card.
        ctx.fillStyle = withAlphaAny(t.accent, t.dark ? 0.12 : 0.08);
        roundRect(ctx, f.cardX + 4, y, right - f.cardX - 4, this.rowH - 2, 6);
        ctx.fill();
        ctx.fillStyle = t.accent;
        ctx.fillRect(f.cardX, y - 1, 3, this.rowH);
      }
      const chosen = i >= 0 && (i === s.selected || i === s.compare);
      if (!chosen && r !== this.hoverRow) continue;
      // Grey under the mouse. Colour is for what you chose.
      ctx.fillStyle = chosen ? withAlpha(col, i === s.selected ? (t.dark ? 0.2 : 0.14) : 0.1) : withAlphaAny(t.fg, t.dark ? 0.06 : 0.05);
      roundRect(ctx, left, y, right - left, this.rowH - 2, 6);
      ctx.fill();
      if (chosen || t.plain) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = withAlpha(col, t.plain ? 0.9 : 0.5);
        if (i === s.compare) ctx.setLineDash([4, 3]);
        roundRect(ctx, left + 0.5, y + 0.5, right - left - 1, this.rowH - 3, 6);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  /** The branches as lines. */
  private drawLines(f: Frame): void {
    const { ctx } = this;
    const { d, l } = f;
    const inView = (ra: number, rb: number) => Math.max(ra, rb) >= f.r0 - 3 && Math.min(ra, rb) <= f.r1 + 3;
    const style = (chain: number) => {
      ctx.globalAlpha = this.chainAlpha(chain);
      ctx.strokeStyle = this.chainColor(chain);
      ctx.lineWidth = d.chains[chain].isMain ? 2.6 : this.isQuiet(chain) ? 1.6 : 2;
    };
    d.chains.forEach((ch, i) => {
      const col = l.colOf[i];
      if (col < 0 || ch.size < 2) return;
      const ra = l.rowOf[ch.tip];
      const rb = l.rowOf[ch.first];
      if (!inView(ra, rb)) return;
      style(i);
      ctx.beginPath();
      ctx.moveTo(this.colX(col), Math.max(-60, this.rowY(ra)));
      ctx.lineTo(this.colX(col), Math.min(this.H + 60, this.rowY(rb)));
      ctx.stroke();
    });
    const turn = this.rowH * 0.7;
    for (const e of d.edges) {
      const rp = l.rowOf[e.p];
      const rc = l.rowOf[e.c];
      if (rp < 0 || rc < 0 || !inView(rp, rc)) continue;
      const owner = e.merge ? d.commits[e.p].chain : d.commits[e.c].chain;
      const xo = this.colX(l.colOf[owner]);
      style(owner);
      ctx.beginPath();
      if (e.merge) {
        // Up the merged branch's column, then across into the merge commit.
        const xc = this.colX(l.colOf[d.commits[e.c].chain]);
        const yc = this.rowY(rc);
        const dir = Math.sign(xc - xo) || 1;
        ctx.moveTo(xo, this.rowY(rp));
        ctx.lineTo(xo, yc + turn);
        ctx.quadraticCurveTo(xo, yc, xo + dir * Math.min(turn, Math.abs(xc - xo)), yc);
        ctx.lineTo(xc, yc);
      } else {
        // Down the new branch's column, then across into the commit it came from.
        const xp = this.colX(l.colOf[d.commits[e.p].chain]);
        const yp = this.rowY(rp);
        const dir = Math.sign(xp - xo) || 1;
        ctx.moveTo(xo, this.rowY(rc));
        ctx.lineTo(xo, yp - turn);
        ctx.quadraticCurveTo(xo, yp, xo + dir * Math.min(turn, Math.abs(xp - xo)), yp);
        ctx.lineTo(xp, yp);
      }
      ctx.stroke();
    }
  }

  private drawGraph(f: Frame): void {
    const ctx = this.ctx;
    const { d, l } = f;
    const s = this.state;
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.LW, 0, f.graphW, this.H);
    ctx.clip();
    this.drawLines(f);

    // Uncommitted changes: a dashed ring, with a line to HEAD when nothing is in between.
    if (this.wip) {
      const chain = d.commits[d.head].chain;
      const x = this.colX(l.colOf[chain]);
      const y = this.rowY(-1);
      const head = l.rowOf[d.head];
      const free = l.top[chain] === head && !l.colOf.some((c, i) => c === l.colOf[chain] && i !== chain && l.top[i] < head);
      ctx.globalAlpha = 1;
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = s.colors[chain];
      ctx.lineWidth = 2;
      if (free) {
        ctx.beginPath();
        ctx.moveTo(x, y + R);
        ctx.lineTo(x, this.rowY(head) - R);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x, y, R - 1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    // From each label to its commit.
    for (const row of f.rows) {
      if (!row.tags.length) continue;
      const { chain } = row.tags[0];
      ctx.globalAlpha = this.commitAlpha(row.i) * (this.isHeadTag(row.tags[0], row.i) ? 0.8 : 0.3);
      ctx.strokeStyle = this.chainColor(chain);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(this.LW - 8, row.y);
      ctx.lineTo(Math.min(this.LW + f.graphW, row.x - this.dotR(d.commits[row.i].parents.length > 1) - 2), row.y);
      ctx.stroke();
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(this.LW, 0, f.graphW, this.H);
    ctx.clip();
    for (const row of f.rows) this.drawDot(f, row);
    ctx.restore();
  }

  /** The size of a commit's dot. */
  private dotR(merge: boolean): number {
    if (!this.state.look.faces) return merge ? SMALL_DOT : DOT;
    return merge ? R / 2 : R;
  }

  private drawDot(f: Frame, row: RowAt): void {
    const ctx = this.ctx;
    const s = this.state;
    const c = f.d.commits[row.i];
    const a = this.commitAlpha(row.i);
    const merge = c.parents.length > 1;
    const { x, y } = row;
    const ground = f.ground.behind(x, y);
    const color = blend(this.chainColor(c.chain), ground, a);
    const head = row.i === f.d.head;
    if (s.look.faces) {
      const photo = merge ? null : this.photo({ key: s.personKey(c.author, c.email), email: c.email, hash: c.hash }, f.want);
      drawCommit(ctx, this.theme.font, { x, y, r: R, color, ground, alpha: a, author: c.author, photo, merge, head });
    } else drawDot(ctx, x, y, this.dotR(merge), color, ground, head);
    if (row.i === s.selected || row.i === s.compare) drawRing(ctx, this.theme, x, y, this.dotR(merge), row.i === s.compare);
    this.tipHits.push({ x: x - R, y: y - R, w: R * 2, h: R * 2, tip: { kind: 'commit', index: row.i } });
  }

  private drawLabels(f: Frame): void {
    const ctx = this.ctx;
    const t = this.theme;
    const s = this.state;
    for (const row of f.rows) {
      if (!row.tags.length) continue;
      const tag = row.tags[0];
      const more = row.tags.length - 1;
      const head = this.isHeadTag(tag, row.i);
      ctx.font = `600 11px ${t.font}`;
      const size = this.labelWidth(tag, more, head);
      const w = Math.min(this.LW - 14 - (size.all - size.label), size.label);
      const x = this.LW - 8 - w;
      const y = row.y - TAG_H / 2;
      const col = s.colors[tag.chain];
      const quiet = this.isQuiet(tag.chain) && !head;
      const on = { bg: f.ground.behind(x + w / 2, row.y), dark: t.dark };
      const bare = tag.kind === 'tag' || tag.kind === 'stash';
      const plate = head ? col : bare ? on.bg : quiet ? quietPlate(col, on) : openPlate(col, on);
      ctx.globalAlpha = this.textAlpha(row.i);
      roundRect(ctx, x + 0.5, y + 0.5, w - 1, TAG_H - 1, 6);
      ctx.fillStyle = plate;
      ctx.fill();
      // The plate says enough. Only a tag and a stash have an outline, because they have no plate.
      const lit = tag.chain === s.focus || tag.chain === this.hoverChain;
      if (lit || t.plain || bare) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = lit ? t.fg : withAlpha(col, !t.plain ? 0.45 : quiet ? 0.5 : 0.8);
        if (tag.kind === 'stash') ctx.setLineDash([3, 2.5]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const ink = head ? inkOn(col) : quiet ? quietInk(t) : t.fg;
      let tx = x + 8;
      if (tag.kind === 'tag') {
        ctx.fillStyle = col;
        ctx.fillText('◆', tx, row.y + 0.5);
        tx += 12;
      } else if (tag.kind === 'stash') {
        drawStash(ctx, tx, row.y + 0.5, col);
        tx += 14;
      }
      ctx.fillStyle = ink;
      // The name matters more than the word HEAD: the solid colour says that too.
      const word = head && w >= size.label;
      ctx.fillText(fit(ctx, tag.text, w - (tx - x) - 7 - (word ? 38 : 0)), tx, row.y + 0.5);
      if (word) {
        ctx.font = `700 9px ${t.font}`;
        ctx.fillText('HEAD', x + w - 34, row.y + 0.5);
      }
      const box = { x, y, w, h: TAG_H };
      const stashes = s.stashes.get(row.i) ?? [];
      if (tag.kind === 'stash') {
        this.stashHits.push({ ...box, commit: row.i });
        this.tipHits.push({ ...box, tip: { kind: 'note', title: stashes.map(stashName).join(', '), meta: 'Put aside with git stash. Click to see what is in it.' } });
      } else {
        this.labelHits.push({ ...box, chain: tag.chain });
        this.tipHits.push({ ...box, tip: { kind: 'branch', index: tag.chain } });
      }

      let left = x;
      if (more) {
        left = x - 28;
        roundRect(ctx, left, y + 1, 24, TAG_H - 2, 6);
        ctx.fillStyle = withAlphaAny(t.fg, 0.12);
        ctx.fill();
        ctx.font = `600 10px ${t.font}`;
        ctx.fillStyle = t.fg;
        ctx.textAlign = 'center';
        ctx.fillText(`+${more}`, left + 12, row.y + 0.5);
        ctx.textAlign = 'left';
        const others = row.tags.slice(1).map((o) => o.text);
        this.tipHits.push({ x: left, y, w: 24, h: TAG_H, tip: { kind: 'note', title: others.join(', '), meta: `Also on this commit, with ${tag.text}` } });
      }
      const pr = this.pullOf(tag);
      if (pr) {
        ctx.font = `600 11px ${t.font}`;
        ctx.fillStyle = t.dark ? '#3fd16a' : '#1a7f37';
        ctx.textAlign = 'right';
        ctx.fillText(`#${pr}`, left - 5, row.y + 0.5);
        ctx.textAlign = 'left';
      }
    }
  }

  private drawMessages(f: Frame): void {
    const ctx = this.ctx;
    const t = this.theme;
    const s = this.state;
    const textX = f.cardX + TEXT;
    const right = f.cardR - 12;
    const { author, changes, count, date, shortDate } = this.columns;
    const chgX = f.cardR - date - changes;
    const { add: addInk, del: delInk } = changeColors(s.look.palette, t.dark);
    for (const row of f.rows) {
      const c = f.d.commits[row.i];
      const a = this.commitAlpha(row.i);
      const words = this.textAlpha(row.i);
      const mid = row.y + 0.5;
      ctx.globalAlpha = a;
      ctx.fillStyle = this.chainColor(c.chain);
      roundRect(ctx, f.cardX + 12, row.y - 6, 3, 12, 1.5);
      ctx.fill();

      ctx.globalAlpha = words;
      const quiet = this.isQuiet(c.chain) && s.focus !== c.chain;
      const ink = row.i === f.d.head ? t.fg : c.parents.length > 1 ? t.muted : quiet ? quietInk(t) : t.fg;
      const max = f.msgEnd - textX;
      ctx.font = `${row.i === f.d.head ? 600 : 400} 13px ${t.font}`;
      if (this.drawSubject(c.subject || '(no message)', textX, mid, max, ink)) {
        this.addRowTip(f, row, textX, max, { kind: 'commit', index: row.i });
      }

      ctx.font = `12px ${t.font}`;
      ctx.fillStyle = t.muted;
      if (author) ctx.fillText(fit(ctx, c.author, author - 24), f.authorX, mid);

      const check = s.checks.get(c.hash);
      if (check) {
        const x = f.authorX - 12 - this.columns.check / 2;
        // Most tests pass. The ones that didn't have to stand out.
        const before = ctx.globalAlpha;
        if (check === 'passed' && !t.plain) ctx.globalAlpha = before * 0.55;
        drawCheck(ctx, t, x, row.y, 4, check);
        ctx.globalAlpha = before;
        this.addRowTip(f, row, x - 10, 20, { kind: 'note', title: CHECK_TEXT[check], meta: 'On GitHub, for this commit' });
      }
      if (!this.seen.has(c.hash)) f.seen.push(c.hash);

      const st = s.stats.get(c.hash);
      if (st && changes) {
        const [add, del] = st;
        const bw = count ? Math.min(46, changes - 54) : 44;
        const bx = count ? chgX + 40 : chgX;
        if (count) {
          ctx.textAlign = 'right';
          ctx.fillText(shortCount(add + del), chgX + 32, mid);
          ctx.textAlign = 'left';
        }
        ctx.globalAlpha = a;
        ctx.save();
        const [green, red] = changeBar(add, del, bw);
        roundRect(ctx, bx, row.y - 2, green + red, 5, 2.5);
        ctx.clip();
        ctx.fillStyle = addInk;
        ctx.fillRect(bx, row.y - 2, green, 5);
        ctx.fillStyle = delInk;
        ctx.fillRect(bx + green, row.y - 2, red, 5);
        ctx.restore();
        ctx.globalAlpha = words;
        this.addRowTip(f, row, chgX, changes - 14, { kind: 'note', title: `${plural(add, 'line')} added`, meta: `${plural(del, 'line')} deleted` });
      } else if (!st && !this.askedStats.has(c.hash)) f.needStats.push(c.hash);

      ctx.fillStyle = t.muted;
      ctx.textAlign = 'right';
      ctx.fillText(rowDate(c.time, this.dates!.landed[row.r], this.dates!.unit, shortDate), right, mid);
      ctx.textAlign = 'left';
      this.addRowTip(f, row, right - 60, 60, { kind: 'note', title: relTime(c.time), meta: fullDate(c.time) });
    }

    if (f.r0 < 0) {
      const n = s.uncommitted;
      const y = this.rowY(-1) + 0.5;
      ctx.globalAlpha = 1;
      ctx.font = `600 13px ${t.font}`;
      ctx.fillStyle = t.fg;
      const text = fit(ctx, plural(n, 'uncommitted change'), f.cardR - 12 - textX);
      ctx.fillText(text, textX, y);
      const x = textX + ctx.measureText(text).width + 10;
      ctx.font = `12px ${t.font}`;
      ctx.fillStyle = t.muted;
      ctx.fillText(fit(ctx, 'Open Source Control', f.cardR - 12 - x), x, y);
    }
  }

  /** Not where the heading on top covers the row. */
  private addRowTip(f: Frame, row: RowAt, x: number, w: number, tip: ListHover): void {
    if (row.y - this.rowH / 2 >= f.under) this.tipHits.push({ x, y: row.y - this.rowH / 2, w, h: this.rowH, tip });
  }

  /** The subject, with "feat:" and "(#12)" quieter than what it says. True when it had to be cut. */
  private drawSubject(subject: string, x: number, y: number, max: number, ink: string): boolean {
    const ctx = this.ctx;
    const quiet = this.theme.muted;
    const [, type = '', text = subject, pull = ''] = SUBJECT.exec(subject) ?? [];
    let at = x;
    const write = (part: string, color: string) => {
      const shown = fit(ctx, part, x + max - at);
      ctx.fillStyle = color;
      ctx.fillText(shown, at, y);
      at += ctx.measureText(shown).width;
      return shown !== part;
    };
    return (type !== '' && write(type, quiet)) || write(text, ink) || (pull !== '' && write(pull, quiet));
  }

  private peopleOf(card: Card): Person[] {
    if (card.people) return card.people;
    const { commits } = this.state.data!;
    const found = new Map<string, Person>();
    for (let r = card.first; r <= card.last; r++) {
      const c = commits[this.layout!.rows[r]];
      const key = this.state.personKey(c.author, c.email);
      const p = found.get(key);
      if (p) p.count++;
      else found.set(key, { key, name: c.author, email: c.email, hash: c.hash, count: 1 });
    }
    return (card.people = [...found.values()].sort((a, b) => b.count - a.count));
  }

  /** The date, how many commits, and whose. */
  private drawHeadings(f: Frame): void {
    const ctx = this.ctx;
    const t = this.theme;
    const scroll = this.scroller.scrollTop;
    ctx.globalAlpha = 1;
    for (const card of f.cards) {
      const top = Math.max(card.top - scroll, Math.min(0, card.bottom - scroll - HEAD_H));
      const y = top + HEAD_H / 2 + 1;
      const x = f.cardX + 12;
      const right = f.cardR - 12;
      const people = this.peopleOf(card);
      const step = 16;
      const faces = Math.min(f.cardR - f.cardX < 340 ? 3 : FACES, people.length);
      const facesW = 18 + (faces - 1) * step;
      ctx.font = `600 13px ${t.font}`;
      ctx.fillStyle = t.fg;
      const room = right - facesW - 12 - x;
      // Without the day of the week when that doesn't fit.
      const label = fit(ctx, ctx.measureText(card.label).width <= room ? card.label : card.label.replace(/^\w+, /, ''), room);
      ctx.fillText(label, x, y);
      const after = x + ctx.measureText(label).width + 10;
      ctx.font = `12px ${t.font}`;
      ctx.fillStyle = t.muted;
      const n = card.last - card.first + 1;
      const count = plural(n, 'commit');
      if (after + ctx.measureText(count).width < right - facesW - 12) ctx.fillText(count, after, y);

      // Whoever did most is on the left, on top of the others.
      const ground = f.ground.card(right, y);
      for (let k = faces - 1; k >= 0; k--) drawPerson(ctx, t, ground, people[k], this.photo(people[k], f.want), right - facesW + 9 + k * step, y);
      const by = people.slice(0, 8).map((p) => `${p.name} ${p.count}`);
      if (people.length > 8) by.push(`and ${people.length - 8} more`);
      this.tipHits.push({ x: right - facesW, y: y - 9, w: facesW, h: 18, tip: { kind: 'note', title: `${count} by ${plural(people.length, 'person', 'people')}`, meta: by.join(' · ') } });

      // Rows are under this one.
      if (card.top < scroll) {
        ctx.strokeStyle = withAlphaAny(t.fg, 0.14);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(f.cardX + 1, top + HEAD_H - 0.5);
        ctx.lineTo(f.cardR - 1, top + HEAD_H - 0.5);
        ctx.stroke();
      }
    }
  }

  /** Under the last card: this is all, or why there is no more. */
  private drawEnd(f: Frame): void {
    const last = this.cards[this.cards.length - 1];
    if (!last) return;
    const y = last.bottom - this.scroller.scrollTop + 24;
    if (y > this.H + 20) return;
    const ctx = this.ctx;
    const n = f.l.rows.length;
    const oldest = f.d.commits[f.l.rows[n - 1]].time;
    const text = f.d.truncated
      ? `Only the newest ${plural(f.d.commits.length, 'commit')} are loaded. Raise “maxCommits” in the settings to see more.`
      : `That’s everything: ${plural(n, 'commit')} since ${new Date(oldest * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`;
    ctx.globalAlpha = 1;
    ctx.font = `12px ${this.theme.font}`;
    ctx.fillStyle = this.theme.muted;
    ctx.fillText(fit(ctx, text, f.cardR - f.cardX - 24), f.cardX + 12, y);
  }

  /** What is behind everything. */
  private drawBehind(f: Frame): void {
    const ctx = this.ctx;
    // The graph fades out at the top, next to the heading that stays there.
    const gone = Math.min(1, this.scroller.scrollTop / HEAD_H);
    if (gone > 0) {
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'destination-out';
      const fade = ctx.createLinearGradient(0, 0, 0, HEAD_H);
      fade.addColorStop(0, `rgba(0,0,0,${gone})`);
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, f.cardX, HEAD_H);
      ctx.restore();
    }
    if (f.ground.css !== this.behind) this.host.style.background = this.behind = f.ground.css;
  }

  /** The buttons at the end of the row under the mouse. */
  private placeActions(f: Frame): void {
    const r = this.hoverRow;
    const covered = r >= 0 && this.rowY(r) - this.rowH / 2 < f.under;
    if (r < 0 || r > f.r1 || covered || !this.pointer || this.W < NARROW) return this.actions.show(null);
    const commit = f.l.rows[r];
    const { selected } = this.state;
    // Over the end of the message, or over the numbers when the message is short of room.
    const right = this.W - (f.msgEnd - f.cardX > 380 ? f.msgEnd : f.cardR - 4);
    this.actions.show({ top: this.tops[r + this.wip] + (this.rowH - ACTIONS_H) / 2, right, commit, hash: f.d.commits[commit].hash, canCompare: selected >= 0 && selected !== commit });
  }
}
