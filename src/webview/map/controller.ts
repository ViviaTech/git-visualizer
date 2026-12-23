/**
 * Owns the canvas: input, camera, frame loop. The Preact UI drives it through
 * a few methods and hears back through callbacks, so map drawing never goes
 * through React's render cycle.
 */
import type { PullCommit } from '../../core/types';
import { Camera, MIN_KY, type View } from './camera';
import { MINI_H, MINI_W, Minimap } from './minimap';
import { COL_W, LANE_H, recolor, type Model } from './model';
import { TIMELINE_H, drawFrame, pickCommit, type FrameResult, type LabelHit, type Rect, type Stub } from './render';
import { readTheme, type Theme } from './theme';

/** Radius of the glow element in the stylesheet, in pixels. */
const GLOW_R = 12;

export type Hover =
  | { kind: 'commit'; index: number; x: number; y: number }
  | { kind: 'stub'; stub: Stub; x: number; y: number }
  | { kind: 'moon'; commit: PullCommit; x: number; y: number }
  | { kind: 'work'; x: number; y: number };

/** What was right-clicked. */
export type ContextTarget = { kind: 'commit'; index: number } | { kind: 'chain'; index: number } | { kind: 'map' };

export interface MapCallbacks {
  onSelect(commit: number): void;
  /** Ctrl/Cmd or Shift + click: compare this commit with the selected one. */
  onCompare(commit: number): void;
  onContext(target: ContextTarget, x: number, y: number): void;
  onFocus(chain: number): void;
  onHover(h: Hover | null): void;
  onStatus(text: string): void;
  onOpenChanges(): void;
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
  private axisHover = false;
  private labels: LabelHit[] = [];
  private stubs: Stub[] = [];
  private work: Rect | null = null;
  private stale = true;
  private paused = false;
  private raf = 0;
  private lastStatus = '';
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
    private cb: MapCallbacks,
  ) {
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

  setModel(m: Model, keepView: boolean): void {
    const first = !this.model;
    this.model = m;
    recolor(m, this.theme.dark);
    this.rebuildMinimap();
    if (first || !keepView) this.cam.set(this.startView());
    this.dirty = true;
  }

  setState(s: Partial<MapState>): void {
    const rebuild = s.focus !== undefined && s.focus !== this.state.focus || s.hidden !== undefined && s.hidden !== this.state.hidden;
    const hash = this.selectedHash;
    this.state = { ...this.state, ...s };
    if (rebuild) this.rebuildMinimap();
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
    const y = m.Y(m.laneOf[this.state.selected]) * this.cam.ky + this.cam.ty;
    const dx = Math.min(0, this.W - 40 - x);
    const dy = Math.min(0, this.H - 60 - y);
    if (dx || dy) this.fly({ ...this.cam.snapshot(), tx: this.cam.tx + dx, ty: this.cam.ty + dy });
  }

  private rebuildMinimap(): void {
    if (this.model) this.minimap.rebuild(this.model, this.state.focus, this.state.hidden);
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

  /** Opens at the newest commit, which is on the left. */
  private startView(): View {
    const m = this.model!;
    const d = m.data;
    const anchor = d.head >= 0 ? d.head : d.commits.length - 1;
    if (anchor < 0) return this.cam.snapshot();
    const lane = m.laneOf[anchor];
    return this.cam.viewAt(m.X(d.commits[anchor].gen), m.Y(lane), 1, 1, 90, TIMELINE_H + (this.H - TIMELINE_H) / 2);
  }

  private fly(v: View): void {
    this.cam.fly(v, performance.now(), this.reducedMotion);
    this.dirty = true;
  }

  fitAll(): void {
    const m = this.model;
    if (!m) return;
    const width = Math.max(COL_W, m.X(0));
    const kx = (this.W - 120) / width;
    const height = m.Y(m.data.maxLane) - m.Y(m.data.minLane) + LANE_H;
    const kyFit = (this.H - TIMELINE_H - 70) / Math.max(LANE_H, height);
    const k = Math.min(1.6, Math.max(MIN_KY, kyFit));
    this.fly(
      this.cam.viewAt(width / 2, (m.Y(m.data.minLane) + m.Y(m.data.maxLane)) / 2, k, kx / k, this.W / 2, TIMELINE_H + (this.H - TIMELINE_H) / 2),
    );
  }

  /** Fits time to the width, leaving the lane zoom alone. */
  fitTime(): void {
    const m = this.model;
    if (!m) return;
    const kx = (this.W - 120) / Math.max(COL_W, m.X(0));
    this.fly({ ...this.cam.snapshot(), stretch: kx / this.cam.k, tx: 40 });
  }

  zoom(f: number): void {
    this.fly(this.cam.zoomedAt(this.W / 2, TIMELINE_H + (this.H - TIMELINE_H) / 2, f));
  }

  stretchTime(f: number): void {
    this.fly(this.cam.stretchedAt(this.W / 2, f));
  }

  pan(dx: number, dy: number): void {
    this.cam.stop();
    this.cam.tx += dx;
    this.cam.ty += dy;
    this.dirty = true;
  }

  flyToCommit(i: number): void {
    const m = this.model;
    if (!m || i < 0) return;
    const k = Math.max(this.cam.k, 1.3);
    this.fly(this.cam.viewAt(m.X(m.data.commits[i].gen), m.Y(m.laneOf[i]), k, Math.max(this.cam.stretch, 1), this.W * 0.4, TIMELINE_H + (this.H - TIMELINE_H) / 2));
  }

  flyToChain(i: number): void {
    const m = this.model;
    if (!m || i < 0) return;
    const ch = m.data.chains[i];
    const x1 = m.X(ch.end);
    const x2 = m.X(ch.start);
    const kx = Math.max(0.3, Math.min(2.2, (this.W - 300) / Math.max(COL_W, x2 - x1)));
    const k = Math.max(this.cam.k, 0.8);
    this.fly(this.cam.viewAt((x1 + x2) / 2, m.Y(ch.lane), k, kx / k, this.W / 2, TIMELINE_H + (this.H - TIMELINE_H) / 2));
  }

  // --- Input ------------------------------------------------------------------------

  private local(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private labelAt(x: number, y: number): number {
    const hit = this.labels.find((l) => x >= l.box.x && x <= l.box.x + l.box.w && y >= l.box.y && y <= l.box.y + l.box.h);
    return hit ? hit.chain : -1;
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
      this.hover = -1;
      this.hoverChain = -1;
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
      const w = this.work;
      if (w && p.x >= w.x && p.x <= w.x + w.w && p.y >= w.y && p.y <= w.y + w.h) {
        this.cb.onOpenChanges();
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
      else this.cb.onSelect(hit);
    });

    on(c, 'contextmenu', (e) => {
      e.preventDefault();
      const p = this.local(e);
      if (p.y < TIMELINE_H) return;
      const lc = this.labelAt(p.x, p.y);
      const m = this.model;
      const hit = lc < 0 && m ? pickCommit(m, this.cam, this.state.hidden, p.x, p.y) : -1;
      const target: ContextTarget = lc >= 0 ? { kind: 'chain', index: lc } : hit >= 0 ? { kind: 'commit', index: hit } : { kind: 'map' };
      this.emitHover(null);
      this.cb.onContext(target, e.clientX, e.clientY);
    });

    on(c, 'dblclick', (e) => {
      const p = this.local(e);
      if (p.y < TIMELINE_H) this.fitTime();
      else this.fly(this.cam.zoomedAt(p.x, p.y, 2));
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
        const f = Math.exp(-e.deltaY * unit * 0.0015);
        // Over the timeline (or with Alt), zoom time only, like a chart axis.
        this.cam.set(p.y < TIMELINE_H || e.altKey ? this.cam.stretchedAt(p.x, f) : this.cam.zoomedAt(p.x, p.y, f));
        this.emitHover(null);
        this.dirty = true;
      },
      { passive: false },
    );

    on(mini, 'click', (e) => {
      const r = mini.getBoundingClientRect();
      const w = this.minimap.toWorld(e.clientX - r.left, e.clientY - r.top);
      this.fly(this.cam.viewAt(w.x, w.y, this.cam.k, this.cam.stretch, this.W / 2, TIMELINE_H + (this.H - TIMELINE_H) / 2));
    });
  }

  private updateHover(x: number, y: number): void {
    const m = this.model;
    if (!m) return;
    const axis = y < TIMELINE_H;
    let hover = -1;
    let chain = -1;
    let stub: Stub | null = null;
    let work = false;
    if (!axis) {
      chain = this.labelAt(x, y);
      const w = this.work;
      work = !!w && x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h;
      if (chain < 0 && !work) stub = this.stubs.find((s) => (s.x - x) ** 2 + (s.y - y) ** 2 < 110) ?? null;
      if (chain < 0 && !stub && !work) hover = pickCommit(m, this.cam, this.state.hidden, x, y);
    }
    if (axis !== this.axisHover || chain !== this.hoverChain || hover !== this.hover || stub !== this.hoverStub) this.dirty = true;
    this.axisHover = axis;
    this.hoverChain = chain;
    this.hover = hover;
    this.hoverStub = stub;
    this.canvas.style.cursor = axis ? 'ew-resize' : chain >= 0 || hover >= 0 || stub || work ? 'pointer' : '';
    if (hover >= 0) this.emitHover({ kind: 'commit', index: hover, x, y });
    else if (stub) this.emitHover({ kind: 'stub', stub, x, y });
    else if (work) this.emitHover({ kind: 'work', x, y });
    else this.emitHover(null);
  }

  // --- Frame ------------------------------------------------------------------------------

  private reserved(): Rect[] {
    return [
      { x: this.W - 52, y: TIMELINE_H, w: 52, h: 170 },
      { x: this.W - MINI_W - 24, y: this.H - MINI_H - 24, w: MINI_W + 24, h: MINI_H + 24 },
      { x: 0, y: this.H - 34, w: 260, h: 34 },
    ];
  }

  private frame(now: number): void {
    if (this.paused) return;
    const moving = this.cam.step(now);
    const m = this.model;
    if (!m || !(this.dirty || moving)) return;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const res = drawFrame(this.ctx, this.W, this.H, this.cam, this.theme, m, {
      ...this.state,
      hoverChain: this.hoverChain,
      hover: this.hover,
      hoverStub: this.hoverStub,
      axisActive: this.axisHover || !!this.drag?.axis,
      reserved: this.reserved(),
    });
    this.labels = res.labels;
    this.stubs = res.stubs;
    this.work = res.work;
    this.placeGlow(res.head);
    this.minimap.draw(this.cam, this.W, this.H, this.theme);
    const level = res.level === 'lines' ? 'branches' : res.level === 'messages' ? 'messages' : 'commits';
    const status = `Time ${Math.round(this.cam.kx * 100)}% · lanes ${Math.round(this.cam.ky * 100)}% · ${level}`;
    if (status !== this.lastStatus) {
      this.lastStatus = status;
      this.cb.onStatus(status);
    }
    this.dirty = false;
    if (moving) this.wake();
  }

  private placeGlow(head: FrameResult['head']): void {
    const { style } = this.glow;
    this.glow.hidden = !head;
    if (!head) return;
    style.transform = `translate(${head.x}px, ${head.y}px) scale(${head.r / GLOW_R})`;
    style.color = head.color;
  }
}
