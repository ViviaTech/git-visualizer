/**
 * The list view: one commit per row, newest at the top. Branch names on the
 * left, joined by a line to the tip of their branch; the graph with each
 * author's photo as the commit dot; then the message, a green/red bar of
 * lines added and removed, and the date.
 *
 * Everything is drawn on one canvas that sticks to the top of a scrolling
 * box, so the scrollbar and trackpad scrolling are the browser's own and
 * only the rows on screen are drawn.
 */
import { computeListLayout, type ListLayout } from '../../core/listLayout';
import type { AvatarRequest, GraphData, GraphRef } from '../../core/types';
import { inkOn, readTheme, withAlpha, type Theme } from '../map/theme';
import { initials, relTime } from '../ui/format';

export const ROW_H = 30;
const HEADER_H = 28;
const COL_W = 22;
const LABEL_W = 210;
const DATE_W = 108;
const CHG_W = 64;
const R = 10;
const TAG_H = 18;
const ADD = '#2da44e';
const DEL = '#e5484d';
const HALF_YEAR = 182 * 86400;

export type ListTarget = { kind: 'commit'; index: number } | { kind: 'chain'; index: number };

export interface ListCallbacks {
  onSelect(commit: number): void;
  onCompare(commit: number): void;
  onFocus(chain: number): void;
  onContext(target: ListTarget, x: number, y: number): void;
  onOpenChanges(): void;
  /** Rows on screen whose line counts or photos aren't known yet. */
  onNeed(hashes: string[], people: AvatarRequest[]): void;
}

export interface ListState {
  data: GraphData | null;
  colors: string[];
  hidden: Set<number>;
  focus: number;
  selected: number;
  compare: number;
  dimMerged: boolean;
  uncommitted: number;
  authorMask: Uint8Array | null;
  chainMask: Uint8Array | null;
  pulls: Map<number, number>;
  stats: Map<string, [number, number]>;
  /** Photo URL per person key; null means none, so initials are drawn. */
  avatars: Map<string, string | null>;
  personKey(name: string, email: string): string;
}

interface Tag {
  text: string;
  chain: number;
  kind: GraphRef['kind'] | 'merged';
}

/** "3 hours ago" for the last six months, then "28 Jun 2019". */
export function listDate(unix: number): string {
  if (Date.now() / 1000 - unix < HALF_YEAR) return relTime(unix);
  return new Date(unix * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (max <= 8) return '';
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + '…').width <= max) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo) + '…';
}

export class ListView {
  private scroller: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private spacer: HTMLDivElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private theme: Theme = readTheme();
  private W = 0;
  /** Width of the branch column: narrower when the tab is narrow. */
  private LW = LABEL_W;
  private H = 0;
  private state: ListState;
  private layout: ListLayout | null = null;
  private tagsAt = new Map<number, Tag[]>();
  private wip = 0;
  private hoverRow = -2;
  private hoverChain = -1;
  private labelHits: { x: number; y: number; w: number; h: number; chain: number }[] = [];
  private images = new Map<string, HTMLImageElement>();
  private askedStats = new Set<string>();
  private askedPeople = new Set<string>();

  /** The setting for photos changed: forget who was asked about. New state must follow. */
  askPhotosAgain(): void {
    this.askedPeople.clear();
  }
  private needTimer = 0;
  private dirty = true;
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
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Commit list. Newest commits are at the top.');
    this.spacer = document.createElement('div');
    this.scroller.append(this.canvas, this.spacer);
    host.append(this.scroller);
    this.ctx = this.canvas.getContext('2d')!;

    const ro = new ResizeObserver(() => this.resize());
    ro.observe(host);
    const mo = new MutationObserver(() => {
      this.theme = readTheme();
      this.dirty = true;
    });
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    const onScroll = () => (this.dirty = true);
    this.scroller.addEventListener('scroll', onScroll, { passive: true });
    this.disposers.push(
      () => ro.disconnect(),
      () => mo.disconnect(),
      () => this.scroller.removeEventListener('scroll', onScroll),
      () => this.scroller.remove(),
    );
    this.bindInput();
    this.rebuild();
    this.resize();
    const tick = () => {
      if (this.dirty) this.draw();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.needTimer);
    this.disposers.forEach((d) => d());
  }

  set(s: Partial<ListState>): void {
    const relayout = (s.data !== undefined && s.data !== this.state.data) || (s.hidden !== undefined && s.hidden !== this.state.hidden);
    const wipChanged = s.uncommitted !== undefined && (s.uncommitted > 0) !== (this.state.uncommitted > 0);
    this.state = { ...this.state, ...s };
    if (relayout || wipChanged) this.rebuild();
    this.dirty = true;
  }

  // --- Layout ------------------------------------------------------------------------

  private rebuild(): void {
    const d = this.state.data;
    this.tagsAt.clear();
    if (!d) {
      this.layout = null;
      this.sizeSpacer();
      return;
    }
    this.layout = computeListLayout(d, this.state.hidden);
    const headHidden = d.head < 0 || this.layout.rowOf[d.head] < 0;
    this.wip = this.state.uncommitted > 0 && !headHidden ? 1 : 0;

    // Tags per commit: the branch that ends here first, then other refs.
    const rank = (t: Tag) => (t.kind === 'branch' ? 0 : t.kind === 'head' ? 0 : t.kind === 'remote' ? 1 : t.kind === 'merged' ? 2 : 3);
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
    for (const [i, list] of this.tagsAt) {
      const ch = d.chains[d.commits[i].chain];
      list.sort((a, b) => {
        const own = (t: Tag) => (t.text === ch.name && ch.tip === i ? -1 : 0);
        const head = (t: Tag) => (t.text === d.headBranch ? -2 : 0);
        return head(a) - head(b) || own(a) - own(b) || rank(a) - rank(b);
      });
    }
    this.sizeSpacer();
  }

  private get rowCount(): number {
    return (this.layout?.rows.length ?? 0) + this.wip;
  }

  private sizeSpacer(): void {
    const total = HEADER_H + this.rowCount * ROW_H + 12;
    this.spacer.style.height = `${Math.max(0, total - this.H)}px`;
  }

  private resize(): void {
    // The scrollbar takes room on the right, so measure inside it.
    this.W = this.scroller.clientWidth || this.host.clientWidth;
    this.LW = Math.round(Math.max(120, Math.min(LABEL_W, this.W * 0.24)));
    this.H = this.host.clientHeight;
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    this.canvas.style.width = `${this.W}px`;
    this.canvas.style.height = `${this.H}px`;
    this.sizeSpacer();
    this.dirty = true;
  }

  /** Screen y of a row's centre. Row -1 is the "uncommitted changes" row when there is one. */
  private rowY(row: number): number {
    return HEADER_H + (row + this.wip) * ROW_H + ROW_H / 2 - this.scroller.scrollTop;
  }

  private rowAt(y: number): number {
    if (y < HEADER_H) return -3;
    const r = Math.floor((y - HEADER_H + this.scroller.scrollTop) / ROW_H) - this.wip;
    if (r >= (this.layout?.rows.length ?? 0)) return -3;
    return r;
  }

  private graphWidth(): number {
    const cols = this.layout?.columns ?? 1;
    return Math.min(cols * COL_W + 18, Math.max(130, Math.round(this.W * 0.3)));
  }

  private colX(col: number): number {
    return this.LW + 16 + col * COL_W;
  }

  // --- Scrolling ------------------------------------------------------------------------

  scrollToCommit(i: number, smooth = true): void {
    const l = this.layout;
    if (!l || i < 0 || l.rowOf[i] < 0) return;
    const y = HEADER_H + (l.rowOf[i] + this.wip) * ROW_H;
    const top = this.scroller.scrollTop;
    if (y >= top + HEADER_H && y + ROW_H <= top + this.H) return;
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
    const r = from >= 0 && l.rowOf[from] >= 0 ? l.rowOf[from] + delta : 0;
    return l.rows[Math.max(0, Math.min(l.rows.length - 1, r))];
  }

  // --- Input ---------------------------------------------------------------------------------

  private local(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private labelAt(x: number, y: number): number {
    const hit = this.labelHits.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    return hit ? hit.chain : -1;
  }

  private bindInput(): void {
    const c = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void) => {
      c.addEventListener(type, fn as EventListener);
      this.disposers.push(() => c.removeEventListener(type, fn as EventListener));
    };
    on('pointermove', (e) => {
      const p = this.local(e);
      const row = this.rowAt(p.y);
      const chain = this.labelAt(p.x, p.y);
      if (row !== this.hoverRow || chain !== this.hoverChain) this.dirty = true;
      this.hoverRow = row;
      this.hoverChain = chain;
      c.style.cursor = row >= -1 ? 'pointer' : '';
    });
    on('pointerleave', () => {
      this.hoverRow = -2;
      this.hoverChain = -1;
      this.dirty = true;
    });
    on('click', (e) => {
      const p = this.local(e);
      const row = this.rowAt(p.y);
      if (row === -1 && this.wip) {
        this.cb.onOpenChanges();
        return;
      }
      if (row < 0 || !this.layout) return;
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

  private chainAlpha(i: number): number {
    const s = this.state;
    const ch = s.data!.chains[i];
    let a = 1;
    if (s.focus >= 0) a = i === s.focus ? 1 : 0.18;
    else if (this.hoverChain >= 0) a = i === this.hoverChain ? 1 : 0.4;
    else if (s.dimMerged && ch.merged && !ch.isMain) a = 0.5;
    if (s.chainMask && !s.chainMask[i]) a *= 0.35;
    return a;
  }

  private commitAlpha(i: number): number {
    const s = this.state;
    const a = this.chainAlpha(s.data!.commits[i].chain);
    return s.authorMask && !s.authorMask[i] ? Math.min(a, 0.28) : a;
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

  private draw(): void {
    this.dirty = false;
    const ctx = this.ctx;
    const t = this.theme;
    const s = this.state;
    const d = s.data;
    const l = this.layout;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);
    this.labelHits = [];
    if (!d || !l) return;

    const W = this.W;
    // When the tab is narrow, the message keeps its room: the change bar goes
    // first, then the date narrows, then the graph.
    const MIN_MSG = 170;
    let graphW = this.graphWidth();
    let chgW = CHG_W;
    let dateW = DATE_W;
    const room = () => W - this.LW - graphW - chgW - dateW;
    if (room() < MIN_MSG) chgW = 0;
    if (room() < MIN_MSG) dateW = 82;
    if (room() < MIN_MSG) graphW = Math.max(56, graphW - (MIN_MSG - room()));
    const msgX = this.LW + graphW + 6;
    const dateX = W - 12;
    const chgX = W - dateW - chgW;
    const msgEnd = chgW ? chgX - 12 : chgX;
    const scroll = this.scroller.scrollTop;
    const r0 = Math.max(-this.wip, Math.floor((scroll - ROW_H) / ROW_H) - this.wip);
    const r1 = Math.min(l.rows.length - 1, Math.ceil((scroll + this.H) / ROW_H) - this.wip);
    const font = t.font;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.textBaseline = 'middle';

    // --- Row backgrounds ---
    for (let r = r0; r <= r1; r++) {
      const y = this.rowY(r) - ROW_H / 2;
      const i = r >= 0 ? l.rows[r] : -1;
      let fill = '';
      if (i >= 0 && i === s.selected) fill = withAlphaAny(t.accent, t.dark ? 0.28 : 0.16);
      else if (i >= 0 && i === s.compare) fill = withAlphaAny(t.accent, 0.12);
      else if (r === this.hoverRow) fill = t.dark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)';
      else if (i >= 0 && i === d.head) fill = t.dark ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.03)';
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fillRect(0, y, W, ROW_H);
      }
    }

    // --- Graph lines (clipped to the graph column) ---
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.LW, HEADER_H, graphW, this.H - HEADER_H);
    ctx.clip();
    const yOf = (commit: number) => this.rowY(l.rowOf[commit]);
    const inView = (ra: number, rb: number) => Math.max(ra, rb) >= r0 - 1 && Math.min(ra, rb) <= r1 + 1;
    d.chains.forEach((ch, i) => {
      const col = l.colOf[i];
      if (col < 0 || ch.size < 2) return;
      const ra = l.rowOf[ch.tip];
      const rb = l.rowOf[ch.first];
      if (!inView(ra, rb)) return;
      ctx.globalAlpha = this.chainAlpha(i);
      ctx.strokeStyle = s.colors[i];
      ctx.lineWidth = ch.isMain ? 2.6 : 2.2;
      ctx.beginPath();
      ctx.moveTo(this.colX(col), Math.max(HEADER_H - 4, this.rowY(ra)));
      ctx.lineTo(this.colX(col), Math.min(this.H + 4, this.rowY(rb)));
      ctx.stroke();
    });
    const turn = ROW_H * 0.7;
    for (const e of d.edges) {
      const rp = l.rowOf[e.p];
      const rc = l.rowOf[e.c];
      if (rp < 0 || rc < 0 || !inView(rp, rc)) continue;
      const owner = e.merge ? d.commits[e.p].chain : d.commits[e.c].chain;
      const xo = this.colX(l.colOf[owner]);
      ctx.globalAlpha = this.chainAlpha(owner);
      ctx.strokeStyle = s.colors[owner];
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      if (e.merge) {
        // Up the merged branch's column, then across into the merge commit.
        const xc = this.colX(l.colOf[d.commits[e.c].chain]);
        const yc = yOf(e.c);
        const dir = Math.sign(xc - xo) || 1;
        ctx.moveTo(xo, yOf(e.p));
        ctx.lineTo(xo, yc + turn);
        ctx.quadraticCurveTo(xo, yc, xo + dir * Math.min(turn, Math.abs(xc - xo)), yc);
        ctx.lineTo(xc, yc);
      } else {
        // Down the new branch's column, then across into the commit it came from.
        const xp = this.colX(l.colOf[d.commits[e.p].chain]);
        const yp = yOf(e.p);
        const dir = Math.sign(xp - xo) || 1;
        ctx.moveTo(xo, yOf(e.c));
        ctx.lineTo(xo, yp - turn);
        ctx.quadraticCurveTo(xo, yp, xo + dir * Math.min(turn, Math.abs(xp - xo)), yp);
        ctx.lineTo(xp, yp);
      }
      ctx.stroke();
    }

    // Uncommitted changes: a dashed ring above HEAD.
    if (this.wip && d.head >= 0) {
      const col = l.colOf[d.commits[d.head].chain];
      const x = this.colX(col);
      const y = this.rowY(-1);
      const col0 = s.colors[d.commits[d.head].chain];
      ctx.globalAlpha = 1;
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = col0;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y + R);
      ctx.lineTo(x, this.rowY(0) - R);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, R - 1, 0, Math.PI * 2);
      ctx.fillStyle = t.bg;
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    // --- Label connectors, then nodes, then labels ---
    type Row = { r: number; i: number; y: number; x: number; tags: Tag[] };
    const rows: Row[] = [];
    for (let r = Math.max(0, r0); r <= r1; r++) {
      const i = l.rows[r];
      const col = l.colOf[d.commits[i].chain];
      rows.push({ r, i, y: this.rowY(r), x: this.colX(col), tags: this.tagsAt.get(i) ?? [] });
    }
    const graphRight = this.LW + graphW;

    // Labels first measure, so connectors can run from their right edge.
    ctx.font = `600 11px ${font}`;
    const placed: { row: Row; tag: Tag; x: number; w: number; more: number }[] = [];
    for (const row of rows) {
      if (!row.tags.length) continue;
      const tag = row.tags[0];
      const head = tag.text === d.headBranch && row.i === d.head;
      const pr = tag.kind === 'branch' || tag.kind === 'remote' ? s.pulls.get(tag.chain) : undefined;
      const extra = (head ? 38 : 0) + (tag.kind === 'tag' ? 12 : 0);
      const prW = pr ? ctx.measureText(`#${pr}`).width + 8 : 0;
      const more = row.tags.length - 1;
      const moreW = more ? 26 : 0;
      const maxW = this.LW - 14 - prW - moreW;
      const w = Math.min(maxW, ctx.measureText(tag.text).width + 14 + extra);
      placed.push({ row, tag, x: this.LW - 8 - w, w, more });
      // Connector from the label to its commit.
      const chainCol = s.colors[tag.chain];
      const isMainLine = d.chains[tag.chain]?.isMain;
      ctx.globalAlpha = this.commitAlpha(row.i) * (isMainLine || head ? 1 : tag.kind === 'merged' ? 0.3 : 0.5);
      ctx.strokeStyle = chainCol;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(this.LW - 8, row.y);
      ctx.lineTo(Math.min(graphRight, row.x - R - 2), row.y);
      ctx.stroke();
    }

    // Nodes (clipped to the graph column).
    ctx.save();
    ctx.beginPath();
    ctx.rect(this.LW, HEADER_H, graphW, this.H - HEADER_H);
    ctx.clip();
    const want: AvatarRequest[] = [];
    const seenPeople = new Set<string>();
    for (const row of rows) {
      const c = d.commits[row.i];
      const col = s.colors[c.chain];
      const a = this.commitAlpha(row.i);
      ctx.globalAlpha = a;
      if (c.parents.length > 1) {
        ctx.beginPath();
        ctx.arc(row.x, row.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = t.bg;
        ctx.stroke();
      } else {
        if (row.i === d.head) {
          ctx.beginPath();
          ctx.arc(row.x, row.y, R + 4.5, 0, Math.PI * 2);
          ctx.fillStyle = withAlpha(col, 0.35);
          ctx.fill();
        }
        const key = s.personKey(c.author, c.email);
        const url = s.avatars.get(key);
        if (url === undefined && !seenPeople.has(key) && !this.askedPeople.has(key)) {
          seenPeople.add(key);
          want.push({ key, email: c.email, hash: c.hash });
        }
        const img = url ? this.image(url) : null;
        if (img) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(row.x, row.y, R, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(img, row.x - R, row.y - R, R * 2, R * 2);
          ctx.restore();
          ctx.beginPath();
          ctx.arc(row.x, row.y, R, 0, Math.PI * 2);
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = col;
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(row.x, row.y, R, 0, Math.PI * 2);
          ctx.fillStyle = col;
          ctx.fill();
          ctx.font = `700 8.5px ${font}`;
          ctx.fillStyle = inkOn(col);
          ctx.textAlign = 'center';
          ctx.fillText(initials(c.author), row.x, row.y + 0.5);
          ctx.textAlign = 'left';
        }
      }
      if (row.i === s.selected || row.i === s.compare) {
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(row.x, row.y, (c.parents.length > 1 ? 5 : R) + 3.5, 0, Math.PI * 2);
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = row.i === s.selected ? t.fg : t.accent;
        if (row.i === s.compare) ctx.setLineDash([3, 2.5]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.restore();

    // Labels on top.
    for (const p of placed) {
      const { row, tag, x, w, more } = p;
      const col = s.colors[tag.chain];
      const head = tag.text === d.headBranch && row.i === d.head;
      const y = row.y - TAG_H / 2;
      ctx.globalAlpha = this.commitAlpha(row.i) * (tag.kind === 'merged' ? 0.6 : 1);
      roundRect(ctx, x, y, w, TAG_H, 3);
      if (tag.kind === 'tag') {
        ctx.fillStyle = t.bg;
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = col;
        ctx.stroke();
      } else {
        ctx.fillStyle = col;
        ctx.fill();
      }
      if (tag.chain === s.focus || tag.chain === this.hoverChain) {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = t.fg;
        ctx.stroke();
      }
      const ink = tag.kind === 'tag' ? t.fg : inkOn(col);
      ctx.font = `600 11px ${font}`;
      ctx.fillStyle = ink;
      let tx = x + 7;
      if (tag.kind === 'tag') {
        ctx.fillStyle = col;
        ctx.fillText('◆', tx, row.y + 0.5);
        ctx.fillStyle = ink;
        tx += 12;
      }
      const textMax = w - (tx - x) - 7 - (head ? 38 : 0);
      ctx.fillText(fit(ctx, tag.text, textMax), tx, row.y + 0.5);
      if (head) {
        ctx.font = `700 9px ${font}`;
        ctx.globalAlpha *= 0.85;
        ctx.fillText('HEAD', x + w - 36, row.y + 0.5);
      }
      this.labelHits.push({ x, y, w, h: TAG_H, chain: tag.chain });

      const pr = tag.kind === 'branch' || tag.kind === 'remote' ? s.pulls.get(tag.chain) : undefined;
      let left = x;
      if (more) {
        ctx.globalAlpha = this.commitAlpha(row.i);
        ctx.font = `600 10px ${font}`;
        const mw = 22;
        left = x - mw - 4;
        roundRect(ctx, left, y + 1, mw, TAG_H - 2, 3);
        ctx.fillStyle = t.dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.07)';
        ctx.fill();
        ctx.fillStyle = t.muted;
        ctx.textAlign = 'center';
        ctx.fillText(`+${more}`, left + mw / 2, row.y + 0.5);
        ctx.textAlign = 'left';
      }
      if (pr) {
        ctx.globalAlpha = this.commitAlpha(row.i);
        ctx.font = `600 11px ${font}`;
        ctx.fillStyle = t.dark ? '#3fd16a' : '#1a7f37';
        ctx.textAlign = 'right';
        ctx.fillText(`#${pr}`, left - 5, row.y + 0.5);
        ctx.textAlign = 'left';
      }
    }

    // --- Message, changes and date ---
    const needStats: string[] = [];
    for (const row of rows) {
      const c = d.commits[row.i];
      const col = s.colors[c.chain];
      const a = this.commitAlpha(row.i);
      ctx.globalAlpha = a;
      ctx.fillStyle = col;
      roundRect(ctx, msgX, row.y - 9, 3, 18, 1.5);
      ctx.fill();
      ctx.font = `${row.i === d.head ? 600 : 400} 12.5px ${font}`;
      ctx.fillStyle = c.parents.length > 1 ? t.muted : t.fg;
      ctx.fillText(fit(ctx, c.subject || '(no message)', msgEnd - msgX - 12), msgX + 12, row.y + 0.5);

      const st = s.stats.get(c.hash);
      if (st && chgW) {
        const [add, del] = st;
        const bw = CHG_W - 16;
        const bx = chgX;
        roundRect(ctx, bx, row.y - 3, bw, 6, 3);
        ctx.fillStyle = t.dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)';
        ctx.fill();
        const total = add + del;
        if (total > 0) {
          ctx.save();
          roundRect(ctx, bx, row.y - 3, bw, 6, 3);
          ctx.clip();
          const aw = Math.round((add / total) * bw);
          ctx.fillStyle = ADD;
          ctx.fillRect(bx, row.y - 3, aw, 6);
          ctx.fillStyle = DEL;
          ctx.fillRect(bx + aw, row.y - 3, bw - aw, 6);
          ctx.restore();
        }
      } else if (!this.askedStats.has(c.hash)) needStats.push(c.hash);

      ctx.font = `12px ${font}`;
      ctx.fillStyle = t.muted;
      ctx.textAlign = 'right';
      ctx.fillText(listDate(c.time), dateX, row.y + 0.5);
      ctx.textAlign = 'left';
    }

    if (this.wip) {
      const y = this.rowY(-1);
      if (y > HEADER_H - ROW_H) {
        ctx.globalAlpha = 1;
        ctx.font = `italic 12.5px ${font}`;
        ctx.fillStyle = t.muted;
        const n = s.uncommitted;
        ctx.fillText(`${n} uncommitted ${n === 1 ? 'change' : 'changes'} · click to open Source Control`, msgX + 12, y + 0.5);
      }
    }

    // --- Header ---
    ctx.globalAlpha = 1;
    ctx.fillStyle = t.bg;
    ctx.fillRect(0, 0, W, HEADER_H);
    ctx.fillStyle = t.surface;
    ctx.fillRect(0, 0, W, HEADER_H);
    ctx.strokeStyle = t.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, HEADER_H - 0.5);
    ctx.lineTo(W, HEADER_H - 0.5);
    ctx.stroke();
    ctx.font = `600 11px ${font}`;
    ctx.fillStyle = t.muted;
    ctx.textAlign = 'right';
    ctx.fillText('Branch', this.LW - 10, HEADER_H / 2);
    ctx.fillText('Date', dateX, HEADER_H / 2);
    ctx.textAlign = 'left';
    ctx.fillText('Graph', this.LW + 8, HEADER_H / 2);
    ctx.fillText('Commit message', msgX + 12, HEADER_H / 2);
    if (chgW) ctx.fillText('Changes', chgX, HEADER_H / 2);

    // Ask for what's missing, a moment after scrolling stops.
    if (needStats.length || want.length) {
      clearTimeout(this.needTimer);
      this.needTimer = window.setTimeout(() => {
        needStats.forEach((h) => this.askedStats.add(h));
        want.forEach((p) => this.askedPeople.add(p.key));
        this.cb.onNeed(needStats, want);
      }, 140);
    }
  }
}

/** withAlpha for any CSS colour the theme gives (rgb() or #hex). */
function withAlphaAny(color: string, a: number): string {
  if (color.startsWith('#') && color.length === 7) return withAlpha(color, a);
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  return m ? `rgba(${m[1]},${m[2]},${m[3]},${a})` : color;
}
