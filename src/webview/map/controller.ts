/**
 * Owns the canvas: input, camera, frame loop. The Preact UI drives it through
 * a few methods and hears back through callbacks, so map drawing never goes
 * through React's render cycle.
 */
import type { AvatarRequest, PullCommit } from '../../core/types';
import { Camera, type View } from './camera';
import { Minimap } from './minimap';
import { COL_W, ROW_OPEN, arrange, recolor, type Model } from './model';
import { Photos } from './photos';
import { MESSAGES_AT, drawFrame, headerHeight, pickBranch, pickCommit, type FrameResult, type Rect, type Stub } from './render';
import { readTheme, type Theme } from './theme';
import { TIMELINE_H } from './timeline';

/** Radius of the glow element in the stylesheet, in pixels. */
const GLOW_R = 12;
/** The legend lies over the bottom of the map. */
const FOOT_H = 52;
/** Room for the names in front of the newest commits. */
const NAMES_W = 270;
/** How close a short history gets when all of it is shown. */
const MAX_FIT = 5;
/** How long branches take to move to another row. */
const MOVE_MS = 280;

const inside = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

export type Hover =
  | { kind: 'commit'; index: number; x: number; y: number }
  | { kind: 'branch'; index: number; x: number; y: number }
  | { kind: 'stub'; stub: Stub; x: number; y: number }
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
  personKey(name: string, email: string): string;
}

export interface MapState {
  focus: number;
  selected: number;
  hidden: Set<number>;
  dimMerged: boolean;
  uncommitted: number;
  compare: number;
  authorMask: Uint8Array | null;
  /** 1 for commits that are new since the last visit. */
  fresh: Uint8Array | null;
  chainMask: Uint8Array | null;
  pulls: Map<number, number>;
}

export class MapController {
  readonly cam = new Camera();
  private ctx: CanvasRenderingContext2D;
  private minimap: Minimap;
  private theme: Theme = readTheme();
  private model: Model | null = null;
  private W = 0;
  private H = 0;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private state: MapState = {
    focus: -1,
    selected: -1,
    hidden: new Set(),
    dimMerged: true,
    uncommitted: 0,
    compare: -1,
    authorMask: null,
    fresh: null,
    chainMask: null,
    pulls: new Map(),
  };
  private hoverChain = -1;
  private hover = -1;
  private hoverStub: Stub | null = null;
  private hoverTag = -1;
  private axisHover = false;
  private hits: Omit<FrameResult, 'head'> = { labels: [], stubs: [], tags: [], work: null };
  private readonly photos: Photos;
  /** The zoom the rows were arranged for, as a power of two. */
  private zoomStep = 0;
  /** Branches on their way to another row. */
  private move: { from: Float64Array; to: Float64Array; t0: number; anchor: number } | null = null;
  private pointer: { x: number; y: number } | null = null;
  private stale = true;
  private paused = false;
  private raf = 0;
  private drag: { x: number; y: number; moved: number; axis: boolean } | null = null;
  private disposers: (() => void)[] = [];
  private hoverSent = false;

  private emitHover(h: Hover | null): void {
    if (!h && !this.hoverSent) return;
    this.hoverSent = !!h;
    this.cb.onHover(h);
  }

  constructor(
    private stage: HTMLElement,
    private canvas: HTMLCanvasElement,
    mini: HTMLCanvasElement,
    /** The glow behind HEAD. CSS makes it pulse. */
    private glow: HTMLElement,
    private cb: FlatMapCallbacks,
  ) {
    this.photos = new Photos(
      () => (this.dirty = true),
      (people) => cb.onNeedPhotos(people),
    );
    this.ctx = canvas.getContext('2d')!;
    this.minimap = new Minimap(mini, this.dpr);
    this.bindInput(mini);
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(stage);
    const mo = new MutationObserver(() => this.refreshTheme());
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    this.disposers.push(
      () => ro.disconnect(),
      () => mo.disconnect(),
    );
    this.resize();
  }

  /** Setting it asks for a frame. Without one to draw, nothing runs at all. */
  private get dirty(): boolean {
    return this.stale;
  }
  private set dirty(on: boolean) {
    this.stale = on;
    if (on) this.wake();
  }

  private wake(): void {
    if (this.raf || this.paused) return;
    this.raf = requestAnimationFrame((now) => {
      this.raf = 0;
      this.frame(now);
    });
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.disposers.forEach((d) => d());
  }

  // --- Data and state ------------------------------------------------------------

  /** `state` belongs to the new graph: what is hidden decides where everything goes. */
  setModel(m: Model, keepView: boolean, state: MapState): void {
    const first = !this.model;
    this.model = m;
    this.state = state;
    recolor(m, this.theme.dark);
    this.move = null;
    if (first || !keepView) this.cam.set(this.startView());
    else this.settle(this.cam.kx, false);
    this.dirty = true;
  }

  /** Photo URL per person, or null for people without one. */
  setPhotos(urls: Map<string, string | null>): void {
    this.photos.urls = urls;
    this.dirty = true;
  }

  /** The setting for photos changed. */
  askPhotosAgain(): void {
    this.photos.reset();
    this.dirty = true;
  }

  setState(s: Partial<MapState>): void {
    const before = this.state;
    const hash = this.selectedHash;
    this.state = { ...before, ...s };
    if (this.state.hidden !== before.hidden || this.state.pulls !== before.pulls) this.settle(this.cam.kx, !this.paused);
    else if (this.state.focus !== before.focus) this.rebuildMinimap();
    if (this.selectedHash !== hash) this.keepSelected();
    this.dirty = true;
  }

  private get selectedHash(): string | undefined {
    return this.model?.data.commits[this.state.selected]?.hash;
  }

  /** The details that open take room from the map. Moves it when they would cover the selected commit. */
  private keepSelected(): void {
    const m = this.model;
    const c = m?.data.commits[this.state.selected];
    if (!m || !c || this.paused || this.cam.flying) return;
    const x = m.X(c.gen) * this.cam.kx + this.cam.tx;
    const y = this.yOf(c.chain) * this.cam.ky + this.cam.ty;
    const dx = Math.min(0, this.W - 40 - x);
    const dy = Math.min(0, this.H - 60 - y);
    if (dx || dy) this.fly({ ...this.cam.snapshot(), tx: this.cam.tx + dx, ty: this.cam.ty + dy });
  }

  private rebuildMinimap(): void {
    if (this.model) this.minimap.rebuild(this.model, this.move?.to ?? this.model.y, this.state.focus, this.state.hidden, this.theme);
  }

  // --- Rows ------------------------------------------------------------------------

  /** World y a branch has, or will have once it stops moving. */
  private yOf(chain: number): number {
    return (this.move?.to ?? this.model!.y)[chain];
  }

  /** Arranges the rows for a zoom. Branches glide to their new row. */
  private settle(kx: number, glide: boolean): void {
    const m = this.model;
    if (!m) return;
    this.zoomStep = Math.round(Math.log2(kx) * 2) / 2;
    const to = arrange(m, 2 ** this.zoomStep, this.state.hidden, this.state.pulls);
    if (glide && !this.reducedMotion) this.move = { from: m.y.slice(), to, t0: performance.now(), anchor: this.anchor() };
    else {
      const a = this.anchor();
      if (glide && a >= 0) this.cam.ty -= (to[a] - m.y[a]) * this.cam.ky;
      m.y = to;
      this.move = null;
    }
    this.rebuildMinimap();
    this.dirty = true;
  }

  /** The branch that must stay where it is on screen while the others move: the one you are looking at. */
  private anchor(): number {
    const m = this.model!;
    const { focus, selected, hidden } = this.state;
    const on = (i: number) => {
      const y = m.y[i] * this.cam.ky + this.cam.ty;
      return !hidden.has(i) && y > TIMELINE_H && y < this.H;
    };
    const chosen = selected >= 0 ? m.data.commits[selected].chain : focus;
    if (chosen >= 0 && on(chosen)) return chosen;
    if (this.pointer) {
      const near = pickBranch(m, this.cam, hidden, this.pointer.x, this.pointer.y);
      if (near >= 0) return near;
    }
    const main = m.data.chains.findIndex((c) => c.isMain);
    return main >= 0 && on(main) ? main : -1;
  }

  /** Moves branches a step further. Returns true while they are still on their way. */
  private glide(now: number): boolean {
    const g = this.move;
    const m = this.model;
    if (!g || !m) return false;
    const p = Math.max(0, Math.min(1, (now - g.t0) / MOVE_MS));
    const e = 1 - Math.pow(1 - p, 3);
    const y = g.from.map((v, i) => v + (g.to[i] - v) * e);
    if (g.anchor >= 0 && !this.cam.flying) this.cam.ty -= (y[g.anchor] - m.y[g.anchor]) * this.cam.ky;
    m.y = y;
    if (p < 1) return true;
    m.y = g.to;
    this.move = null;
    return false;
  }

  private refreshTheme(): void {
    this.theme = readTheme();
    if (this.model) recolor(this.model, this.theme.dark);
    this.rebuildMinimap();
    this.dirty = true;
  }

  private resize(): void {
    const { W, H } = this;
    this.W = this.stage.clientWidth;
    this.H = this.stage.clientHeight;
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    this.canvas.style.width = `${this.W}px`;
    this.canvas.style.height = `${this.H}px`;
    if (this.W < W || this.H < H) this.keepSelected();
    this.dirty = true;
  }

  /** Stops drawing while another view covers the map. */
  setPaused(paused: boolean): void {
    this.paused = paused;
    this.dirty = true;
  }

  // --- Views -----------------------------------------------------------------------

  /** Screen y between the dates and the legend. */
  private get middle(): number {
    const top = this.model ? headerHeight(this.model) : TIMELINE_H;
    return top + (this.H - top - FOOT_H) / 2;
  }

  /** Room on the left for the names of the newest branches. */
  private get lead(): number {
    return Math.min(NAMES_W, this.W * 0.42);
  }

  /** Opens at the newest commits, with main as high as what is above it needs. */
  private startView(): View {
    const m = this.model!;
    const d = m.data;
    if (!d.commits.length) return this.cam.snapshot();
    const kx = Math.max(1, Math.min(MAX_FIT, (this.W - this.lead - 60) / Math.max(COL_W, m.X(0))));
    this.settle(kx, false);
    const top = headerHeight(m) + 34;
    const height = this.H - FOOT_H - top;
    // Everything fits: put it in the middle. Otherwise the open work gets most of the room.
    const ky = kx >= MESSAGES_AT ? Math.max(1, Math.min(1.6, height / (m.bottom - m.top + ROW_OPEN))) : 1;
    const spare = height - (m.bottom - m.top) * ky - ROW_OPEN / 2;
    const y = spare >= 0 ? top + spare / 2 - m.top * ky : top + Math.min(-m.top * ky, height * 0.36);
    // Where you are must be in view, also when that isn't the newest commit.
    const head = d.head >= 0 ? m.X(d.commits[d.head].gen) * kx : 0;
    const x = head + this.lead > this.W - 120 ? this.W * 0.45 - head : this.lead;
    return this.cam.viewAt(0, 0, kx, ky, x, y);
  }

  private fly(v: View): void {
    this.cam.fly(v, performance.now(), this.reducedMotion);
    this.dirty = true;
  }

  fitAll(): void {
    const m = this.model;
    if (!m) return;
    const kx = Math.min(MAX_FIT, (this.W - this.lead - 60) / Math.max(COL_W, m.X(0)));
    this.settle(kx, true);
    const top = headerHeight(m) + 20;
    const height = this.H - FOOT_H - top;
    const ky = Math.min(kx >= MESSAGES_AT ? 1.6 : 1.1, height / (m.bottom - m.top + ROW_OPEN));
    const v = this.cam.viewAt(0, m.top, kx, ky, this.lead, top + 14);
    const spare = height - (m.bottom - m.top) * v.ky - 28;
    this.fly({ ...v, ty: v.ty + Math.max(0, spare / 2) });
  }

  /** Fits time to the width, leaving the rows alone. */
  fitTime(): void {
    const m = this.model;
    if (!m) return;
    const kx = (this.W - this.lead - 60) / Math.max(COL_W, m.X(0));
    this.fly({ ...this.cam.viewAt(0, 0, kx, this.cam.ky, this.lead, 0), ty: this.cam.ty });
  }

  zoom(f: number): void {
    this.fly(this.cam.zoomedAt(this.W / 2, this.middle, f));
  }

  stretchTime(f: number): void {
    this.fly(this.cam.stretchedAt(this.W / 2, f));
  }

  pan(dx: number, dy: number): void {
    this.cam.stop();
    this.cam.tx += dx;
    this.cam.ty += dy;
    this.hold();
    this.dirty = true;
  }

  /** Always keeps some history in view, so you can't get lost. */
  private hold(): void {
    const m = this.model;
    if (!m) return;
    const { cam } = this;
    const right = m.X(0) * cam.kx;
    cam.tx = Math.max(140 - right, Math.min(this.W - 140, cam.tx));
    cam.ty = Math.max(TIMELINE_H + 90 - m.bottom * cam.ky, Math.min(this.H - 110 - m.top * cam.ky, cam.ty));
  }

  flyToCommit(i: number): void {
    const m = this.model;
    const c = m?.data.commits[i];
    if (!m || !c) return;
    const kx = Math.max(this.cam.kx, 1);
    if (kx !== this.cam.kx) this.settle(kx, true);
    this.fly(this.cam.viewAt(m.X(c.gen), this.yOf(c.chain), kx, Math.max(this.cam.ky, 1), Math.max(this.lead, this.W * 0.4), this.middle));
  }

  /** Moves only as far as it takes to have a commit in view. */
  reveal(i: number): void {
    const m = this.model;
    const c = m?.data.commits[i];
    if (!m || !c) return;
    const x = m.X(c.gen) * this.cam.kx + this.cam.tx;
    const y = this.yOf(c.chain) * this.cam.ky + this.cam.ty;
    const top = headerHeight(m) + 40;
    const dx = x < 80 ? this.W * 0.35 - x : x > this.W - 90 ? this.W * 0.65 - x : 0;
    const dy = y < top ? top - y : y > this.H - 90 ? this.H - 90 - y : 0;
    if (dx || dy) this.fly({ ...this.cam.snapshot(), tx: this.cam.tx + dx, ty: this.cam.ty + dy });
  }

  /** The commit an arrow key goes to: along the branch, or to the branch in the next row. */
  neighbour(from: number, dir: 'newer' | 'older' | 'up' | 'down'): number {
    const m = this.model;
    const c = m?.data.commits[from];
    if (!m || !c) return -1;
    const { commits } = m.data;
    if (dir === 'older') return c.parents[0] ?? -1;
    if (dir === 'newer') {
      const children = commits.map((_, i) => i).filter((i) => commits[i].parents[0] === from && !this.state.hidden.has(commits[i].chain));
      return children.find((i) => commits[i].chain === c.chain) ?? children[0] ?? -1;
    }
    const sign = dir === 'up' ? -1 : 1;
    let best = -1;
    let bestD = Infinity;
    commits.forEach((o, i) => {
      if (this.state.hidden.has(o.chain)) return;
      const rows = ((this.yOf(o.chain) - this.yOf(c.chain)) * sign) / ROW_OPEN;
      if (rows <= 0.01) return;
      const d = rows * 6 + Math.abs(o.gen - c.gen);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  flyToChain(i: number): void {
    const m = this.model;
    if (!m || i < 0) return;
    const ch = m.data.chains[i];
    const x1 = m.X(m.data.commits[ch.tip].gen);
    const x2 = m.X(ch.start);
    const room = this.W - this.lead - 90;
    const kx = Math.max(0.25, Math.min(1.6, room / Math.max(COL_W, x2 - x1)));
    this.settle(kx, true);
    // A branch too long for the screen shows its newest part.
    const width = Math.min(room, (x2 - x1) * kx);
    this.fly(this.cam.viewAt(x1, this.yOf(i), kx, Math.max(this.cam.ky, 0.9), this.lead + (room - width) / 2, this.middle));
  }

  // --- Input ------------------------------------------------------------------------

  private local(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private labelAt(x: number, y: number): number {
    return this.hits.labels.find((l) => inside(l.box, x, y))?.chain ?? -1;
  }

  private tagAt(x: number, y: number): number {
    return this.hits.tags.find((t) => inside(t.box, x, y))?.commit ?? -1;
  }

  /** A branch by its name or its line. */
  private branchAt(x: number, y: number): number {
    const label = this.labelAt(x, y);
    return label >= 0 || !this.model ? label : pickBranch(this.model, this.cam, this.state.hidden, x, y);
  }

  private bindInput(mini: HTMLCanvasElement): void {
    const c = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      el.addEventListener(type, fn as EventListener, opts);
      this.disposers.push(() => el.removeEventListener(type, fn as EventListener, opts));
    };

    on(c, 'pointerdown', (e) => {
      if (e.button !== 0) return;
      const p = this.local(e);
      this.drag = { x: e.clientX, y: e.clientY, moved: 0, axis: p.y < TIMELINE_H };
      this.cam.stop();
      c.setPointerCapture(e.pointerId);
      if (!this.drag.axis) this.stage.classList.add('dragging');
    });

    on(c, 'pointermove', (e) => {
      const p = this.local(e);
      const d = this.drag;
      if (d) {
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        d.moved += Math.abs(dx) + Math.abs(dy);
        d.x = e.clientX;
        d.y = e.clientY;
        if (d.axis) this.cam.set(this.cam.stretchedAt(p.x, Math.exp(dx * 0.006)));
        else this.pan(dx, dy);
        this.emitHover(null);
        this.dirty = true;
        return;
      }
      this.updateHover(p.x, p.y);
    });

    on(c, 'pointerleave', () => {
      if (this.drag) return;
      this.pointer = null;
      this.hover = -1;
      this.hoverChain = -1;
      this.hoverTag = -1;
      this.hoverStub = null;
      this.axisHover = false;
      this.emitHover(null);
      this.dirty = true;
    });

    on(c, 'pointerup', (e) => {
      this.stage.classList.remove('dragging');
      const d = this.drag;
      this.drag = null;
      if (!d || d.moved > 4 || d.axis) return;
      const p = this.local(e);
      if (this.hits.work && inside(this.hits.work, p.x, p.y)) {
        this.cb.onOpenChanges();
        return;
      }
      const tag = this.tagAt(p.x, p.y);
      if (tag >= 0) {
        this.cb.onSelect(tag);
        this.reveal(tag);
        return;
      }
      if (this.hoverStub) {
        const t = this.hoverStub.target;
        this.hoverStub = null;
        this.flyToCommit(t);
        this.cb.onSelect(t);
        return;
      }
      const lc = this.labelAt(p.x, p.y);
      if (lc >= 0) {
        this.cb.onFocus(this.state.focus === lc ? -1 : lc);
        return;
      }
      const m = this.model;
      const hit = m ? pickCommit(m, this.cam, this.state.hidden, p.x, p.y) : -1;
      if (hit >= 0 && (e.ctrlKey || e.metaKey || e.shiftKey)) this.cb.onCompare(hit);
      else if (hit >= 0) this.cb.onSelect(hit);
      else {
        // A click on the line of a branch is a click on the branch.
        const line = this.branchAt(p.x, p.y);
        if (line >= 0) this.cb.onFocus(this.state.focus === line ? -1 : line);
        else this.cb.onSelect(-1);
      }
    });

    on(c, 'contextmenu', (e) => {
      e.preventDefault();
      const p = this.local(e);
      if (p.y < TIMELINE_H) return;
      const label = this.labelAt(p.x, p.y);
      const m = this.model;
      const tag = this.tagAt(p.x, p.y);
      const hit = tag >= 0 || label >= 0 || !m ? tag : pickCommit(m, this.cam, this.state.hidden, p.x, p.y);
      const branch = hit < 0 ? this.branchAt(p.x, p.y) : -1;
      const target: ContextTarget = hit >= 0 ? { kind: 'commit', index: hit } : branch >= 0 ? { kind: 'chain', index: branch } : { kind: 'map' };
      this.emitHover(null);
      this.cb.onContext(target, e.clientX, e.clientY);
    });

    on(c, 'dblclick', (e) => {
      const p = this.local(e);
      if (p.y < TIMELINE_H) this.fitTime();
      else if (this.tagAt(p.x, p.y) < 0 && this.branchAt(p.x, p.y) < 0) this.fly(this.cam.zoomedAt(p.x, p.y, 2));
    });

    on(
      c,
      'wheel',
      (e) => {
        e.preventDefault();
        this.cam.stop();
        const p = this.local(e);
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.H : 1;
        if (e.shiftKey) {
          this.pan(-(e.deltaY + e.deltaX) * unit, 0);
          return;
        }
        // Two fingers sideways on a touchpad.
        if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          this.pan(-e.deltaX * unit, 0);
          return;
        }
        // Pinching on a touchpad arrives as Ctrl + scroll, in small steps.
        const f = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015));
        this.pointer = p;
        // Over the timeline (or with Alt), zoom time only, like a chart axis.
        this.cam.set(p.y < TIMELINE_H || e.altKey ? this.cam.stretchedAt(p.x, f) : this.cam.zoomedAt(p.x, p.y, f));
        this.hold();
        this.emitHover(null);
        this.dirty = true;
      },
      { passive: false },
    );

    const lookAt = (e: PointerEvent, glide: boolean) => {
      const r = mini.getBoundingClientRect();
      const w = this.minimap.toWorld(e.clientX - r.left, e.clientY - r.top);
      const v = this.cam.viewAt(w.x, w.y, this.cam.kx, this.cam.ky, this.W / 2, this.middle);
      if (glide) this.fly(v);
      else {
        this.cam.set(v);
        this.dirty = true;
      }
    };
    on(mini, 'pointerdown', (e) => {
      mini.setPointerCapture(e.pointerId);
      lookAt(e, true);
    });
    on(mini, 'pointermove', (e) => {
      if (e.buttons & 1 && mini.hasPointerCapture(e.pointerId)) lookAt(e, false);
    });
  }

  private updateHover(x: number, y: number): void {
    const m = this.model;
    if (!m) return;
    this.pointer = { x, y };
    const axis = y < TIMELINE_H;
    const tag = axis ? -1 : this.tagAt(x, y);
    const work = !axis && tag < 0 && !!this.hits.work && inside(this.hits.work, x, y);
    const free = !axis && tag < 0 && !work;
    const label = free ? this.labelAt(x, y) : -1;
    const stub = free && label < 0 ? (this.hits.stubs.find((s) => (s.x - x) ** 2 + (s.y - y) ** 2 < 110) ?? null) : null;
    const hover = free && label < 0 && !stub ? pickCommit(m, this.cam, this.state.hidden, x, y) : -1;
    const chain = label >= 0 ? label : hover >= 0 ? m.data.commits[hover].chain : free && !stub ? pickBranch(m, this.cam, this.state.hidden, x, y) : -1;
    if (axis !== this.axisHover || chain !== this.hoverChain || hover !== this.hover || tag !== this.hoverTag || stub?.target !== this.hoverStub?.target) this.dirty = true;
    this.axisHover = axis;
    this.hoverChain = chain;
    this.hover = hover;
    this.hoverTag = tag;
    this.hoverStub = stub;
    this.canvas.style.cursor = axis ? 'ew-resize' : chain >= 0 || hover >= 0 || tag >= 0 || stub || work ? 'pointer' : '';
    if (hover >= 0 || tag >= 0) this.emitHover({ kind: 'commit', index: hover >= 0 ? hover : tag, x, y });
    else if (stub) this.emitHover({ kind: 'stub', stub, x, y });
    else if (work) this.emitHover({ kind: 'work', x, y });
    else if (chain >= 0) this.emitHover({ kind: 'branch', index: chain, x, y });
    else this.emitHover(null);
  }

  // --- Frame ------------------------------------------------------------------------------

  private photo(i: number): HTMLImageElement | null {
    const c = this.model!.data.commits[i];
    return this.photos.of({ key: this.cb.personKey(c.author, c.email), email: c.email, hash: c.hash });
  }

  private frame(now: number): void {
    if (this.paused) return;
    // Another zoom has room for other names. The step in between keeps rows from jumping back and forth.
    if (this.model && !this.cam.flying && Math.abs(Math.log2(this.cam.kx) - this.zoomStep) > 0.4) this.settle(this.cam.kx, true);
    const flying = this.cam.step(now);
    const moving = this.glide(now) || flying;
    const m = this.model;
    if (!m || !(this.dirty || moving)) return;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const { head, ...hits } = drawFrame(this.ctx, this.W, this.H, this.cam, this.theme, m, {
      ...this.state,
      hoverChain: this.hoverChain,
      hover: this.hover,
      hoverTag: this.hoverTag,
      hoverStub: this.hoverStub,
      axisActive: this.axisHover || !!this.drag?.axis,
      photo: (i) => this.photo(i),
    });
    this.hits = hits;
    this.photos.ask();
    this.placeGlow(head);
    this.minimap.draw(this.cam, this.W, this.H, this.theme);
    this.dirty = false;
    // The zoom may have ended a little past the step the rows are for.
    if (moving || (!this.cam.flying && Math.abs(Math.log2(this.cam.kx) - this.zoomStep) > 0.4)) this.wake();
  }

  private placeGlow(head: FrameResult['head']): void {
    const { style } = this.glow;
    this.glow.hidden = !head;
    if (!head) return;
    style.transform = `translate(${head.x}px, ${head.y}px) scale(${head.r / GLOW_R})`;
    style.color = head.color;
  }
}
