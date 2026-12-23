/**
 * Draws one frame of the map. Only what is on screen is drawn. How much
 * detail shows depends on the zoom: far out, branch lines and names; closer,
 * commits; close up, commit messages too.
 *
 * The newest commit is on the left and time runs right into the past.
 */
import type { Camera } from './camera';
import { COL_W, LANE_H, type Model } from './model';
import { inkOn, quietInk, quietPlate, withAlpha, type Theme } from './theme';

export const TIMELINE_H = 30;
const LABEL_H = 20;
/** Screen pixels a cut line still shows, and the curl at its far end. */
const CURL = 11;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelHit {
  box: Rect;
  chain: number;
}

/** A clickable end of a cut line. `target` is the commit at the other end. */
export interface Stub {
  x: number;
  y: number;
  chain: number;
  target: number;
  kind: 'fork' | 'forkEnd' | 'merge' | 'mergeEnd';
}

export interface FrameState {
  focus: number;
  hoverChain: number;
  selected: number;
  hover: number;
  hidden: Set<number>;
  dimMerged: boolean;
  /** Second commit of a comparison, or -1. */
  compare: number;
  /** When filtering by author: 1 for commits that match. */
  authorMask: Uint8Array | null;
  /** 1 for commits that are new since the last visit. */
  fresh: Uint8Array | null;
  /** When filtering by author: 1 for chains with a matching commit. */
  chainMask: Uint8Array | null;
  /** Open pull request number for each chain that has one. */
  pulls: Map<number, number>;
  uncommitted: number;
  hoverStub: Stub | null;
  axisActive: boolean;
  /** Screen areas covered by controls, where labels must not go. */
  reserved: Rect[];
}

export interface FrameResult {
  labels: LabelHit[];
  stubs: Stub[];
  shown: number;
  /** Where to put the glow around HEAD, when it is on screen. */
  head: { x: number; y: number; r: number; color: string } | null;
  level: 'lines' | 'commits' | 'messages';
  /** Where the "uncommitted changes" marker was drawn, for clicks. */
  work: Rect | null;
}

export const DOTS_AT = 5 / COL_W;
export const MESSAGES_AT = 40 / COL_W;

class Placer {
  rects: Rect[];
  constructor(reserved: Rect[]) {
    this.rects = [...reserved];
  }
  free(r: Rect, pad = 3): boolean {
    for (const p of this.rects) {
      if (r.x < p.x + p.w + pad && r.x + r.w + pad > p.x && r.y < p.y + p.h + pad && r.y + r.h + pad > p.y) return false;
    }
    return true;
  }
  add(r: Rect): void {
    this.rects.push(r);
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

export function truncate(ctx: CanvasRenderingContext2D, text: string, max: number): string {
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

// --- Timeline ----------------------------------------------------------------------

type Unit = 'day' | 'week' | 'month' | 'year';

function bucketOf(t: number, unit: Unit): string {
  const d = new Date(t * 1000);
  if (unit === 'day') return d.toDateString();
  if (unit === 'week') {
    const s = new Date(d);
    s.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return s.toDateString();
  }
  if (unit === 'month') return `${d.getFullYear()}-${d.getMonth()}`;
  return `${d.getFullYear()}`;
}

function labelOf(t: number, unit: Unit): string {
  const d = new Date(t * 1000);
  const today = new Date();
  if (unit === 'day') {
    if (d.toDateString() === today.toDateString()) return 'Today';
    const y = new Date(today);
    y.setDate(today.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    return d.toLocaleDateString('en', { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  }
  if (unit === 'week') {
    const s = new Date(d);
    s.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return 'Week of ' + s.toLocaleDateString('en', { day: 'numeric', month: 'short' });
  }
  if (unit === 'month') return d.toLocaleDateString('en', { month: 'short', year: 'numeric' });
  return String(d.getFullYear());
}

// --- Frame -----------------------------------------------------------------------

export function drawFrame(ctx: CanvasRenderingContext2D, W: number, H: number, cam: Camera, theme: Theme, model: Model, s: FrameState): FrameResult {
  const { data, colors, laneOf, byGen, X, Y } = model;
  const kx = cam.kx;
  const ky = cam.ky;
  const sx = (x: number) => x * kx + cam.tx;
  const sy = (y: number) => y * ky + cam.ty;
  const result: FrameResult = { labels: [], stubs: [], shown: 0, head: null, level: 'lines', work: null };

  ctx.clearRect(0, 0, W, H);
  if (data.commits.length === 0) return result;

  // Visible generations: screen x = (maxGen - gen) * COL_W * kx + tx.
  const genAt = (px: number) => data.maxGen - (px - cam.tx) / (COL_W * kx);
  const gHi = Math.min(data.maxGen, Math.ceil(genAt(-40)) + 2);
  const gLo = Math.max(0, Math.floor(genAt(W + 40)) - 2);
  const laneVisible = (lane: number) => {
    const y = sy(Y(lane));
    return y > TIMELINE_H - LANE_H * ky && y < H + LANE_H * ky;
  };

  const chains = data.chains;
  const dim = s.focus >= 0 ? s.focus : s.hoverChain;
  const chainAlpha = (i: number) => {
    if (dim >= 0) return i === dim ? 1 : s.focus >= 0 ? 0.1 : 0.28;
    return s.dimMerged && chains[i].merged && !chains[i].isMain ? 0.4 : 1;
  };
  // Filtering by author fades branches with none of their commits.
  const alpha = (i: number) => chainAlpha(i) * (s.chainMask && !s.chainMask[i] ? 0.3 : 1);
  const commitAlpha = (i: number, chain: number) => (s.authorMask && !s.authorMask[i] ? Math.min(0.16, alpha(chain)) : alpha(chain));
  const scale = Math.max(0.55, Math.min(1, Math.sqrt(Math.min(kx, ky)) + 0.3));
  const width = (i: number) => (chains[i].isMain ? 3.4 : chains[i].merged ? 2 : 2.6) * scale * (chains[i].isHead ? 1.15 : 1);
  const r = Math.max(2, Math.min(6, 3.6 * Math.sqrt(Math.min(kx, 1.6))));

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // --- Timeline buckets (needed first, for the grid lines behind everything) ---
  const span = Math.max(1, data.genTime[data.maxGen] - data.genTime[0]);
  const secPerGen = span / Math.max(1, data.maxGen);
  const pxPerDay = COL_W * kx * (86400 / secPerGen);
  const unit: Unit = pxPerDay > 55 ? 'day' : pxPerDay * 7 > 60 ? 'week' : pxPerDay * 30 > 60 ? 'month' : 'year';
  const ticks: { x: number; g: number }[] = [];
  {
    let prev = '';
    for (let g = gHi; g >= gLo; g--) {
      const b = bucketOf(data.genTime[g], unit);
      if (b !== prev) {
        // Boundary sits halfway to the newer neighbour.
        ticks.push({ x: g === gHi ? sx(X(g)) : sx(X(g)) - (COL_W * kx) / 2, g });
        prev = b;
      }
    }
  }
  ctx.strokeStyle = theme.faint;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 4]);
  for (const t of ticks.slice(1)) {
    ctx.beginPath();
    ctx.moveTo(Math.round(t.x) + 0.5, TIMELINE_H);
    ctx.lineTo(Math.round(t.x) + 0.5, H);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // --- Chain lines ---------------------------------------------------------------
  chains.forEach((ch, i) => {
    if (s.hidden.has(i)) return;
    const gNew = data.commits[ch.tip].gen;
    const gOld = data.commits[ch.first].gen;
    if (gNew < gLo || gOld > gHi || !laneVisible(ch.lane) || ch.size < 2) return;
    const y = sy(Y(ch.lane));
    ctx.globalAlpha = alpha(i);
    ctx.strokeStyle = colors[i];
    ctx.lineWidth = width(i);
    ctx.beginPath();
    ctx.moveTo(Math.max(-20, sx(X(gNew))), y);
    ctx.lineTo(Math.min(W + 20, sx(X(gOld))), y);
    ctx.stroke();
  });

  // --- Forks and merges ------------------------------------------------------------
  const bend = Math.max(22, COL_W * 1.4 * kx);
  for (const e of data.edges) {
    const pc = data.commits[e.p].chain;
    const cc = data.commits[e.c].chain;
    const owner = e.merge ? pc : cc;
    if (s.hidden.has(owner)) continue;
    const gp = data.commits[e.p].gen;
    const gc = data.commits[e.c].gen;
    const stub = 3;
    if (gc < gLo - stub || gp > gHi + stub) continue;
    const lp = laneOf[e.p];
    const lc = laneOf[e.c];
    const yp = sy(Y(lp));
    const yc = sy(Y(lc));
    if ((yp < 0 && yc < 0) || (yp > H && yc > H)) continue;
    const xp = sx(X(gp));
    const xc = sx(X(gc));
    const a = alpha(owner);
    const col = colors[owner];
    ctx.lineWidth = width(owner);

    if (!e.cut) {
      const d = Math.min(bend, xp - xc);
      ctx.globalAlpha = a;
      ctx.strokeStyle = col;
      ctx.beginPath();
      if (e.merge) {
        ctx.moveTo(xp, yp);
        ctx.lineTo(xc + d, yp);
        ctx.bezierCurveTo(xc + d / 2, yp, xc + d / 2, yc, xc, yc);
      } else {
        ctx.moveTo(xp, yp);
        ctx.bezierCurveTo(xp - d / 2, yp, xp - d / 2, yc, xp - d, yc);
        ctx.lineTo(xc, yc);
      }
      ctx.stroke();
      continue;
    }

    // Cut: a fading stub in the branch's lane, and a little curl at the far end.
    const fade = (x1: number, x2: number, y: number) => {
      const g = ctx.createLinearGradient(x1, y, x2, y);
      g.addColorStop(0, withAlpha(col, a));
      g.addColorStop(1, withAlpha(col, 0));
      ctx.globalAlpha = 1;
      ctx.strokeStyle = g;
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.stroke();
    };
    const curl = (x: number, y: number, dx: number, dir: number) => {
      ctx.globalAlpha = a;
      ctx.strokeStyle = col;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + dx, y, x + dx, y + CURL * dir);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x + dx, y + CURL * dir, 2.6, 0, Math.PI * 2);
      ctx.fill();
    };
    const tail = Math.max(18, stub * COL_W * kx);
    if (e.merge) {
      // Stub leaves the merged branch going left (towards the merge, which is newer).
      const xs = xp - tail;
      fade(xp, xs, yp);
      ctx.globalAlpha = a * 0.85;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(xs + 5, yp - 4);
      ctx.lineTo(xs, yp);
      ctx.lineTo(xs + 5, yp + 4);
      ctx.stroke();
      ctx.lineWidth = width(owner);
      curl(xc, yc, CURL, Math.sign(yp - yc) || 1);
      result.stubs.push({ x: xs, y: yp, chain: owner, target: e.c, kind: 'merge' });
      result.stubs.push({ x: xc + CURL, y: yc + CURL * (Math.sign(yp - yc) || 1), chain: owner, target: e.p, kind: 'mergeEnd' });
    } else {
      // Stub runs right from the branch's first commit (towards the older fork point).
      const xs = xc + tail;
      fade(xc, xs, yc);
      curl(xp, yp, -CURL, Math.sign(yc - yp) || 1);
      result.stubs.push({ x: xs, y: yc, chain: owner, target: e.p, kind: 'fork' });
      result.stubs.push({ x: xp - CURL, y: yp + CURL * (Math.sign(yc - yp) || 1), chain: owner, target: e.c, kind: 'forkEnd' });
    }
  }

  // Highlight the connection behind a hovered stub.
  if (s.hoverStub) {
    const t = s.hoverStub.target;
    ctx.globalAlpha = 1;
    ctx.setLineDash([4, 5]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = colors[s.hoverStub.chain];
    ctx.beginPath();
    ctx.moveTo(s.hoverStub.x, s.hoverStub.y);
    ctx.lineTo(sx(X(data.commits[t].gen)), sy(Y(laneOf[t])));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // --- Commits ---------------------------------------------------------------------
  const showDots = kx >= DOTS_AT;
  result.level = kx >= MESSAGES_AT && ky >= 0.9 ? 'messages' : showDots ? 'commits' : 'lines';
  if (showDots) {
    for (let g = gLo; g <= gHi; g++) {
      for (const i of byGen[g]) {
        const c = data.commits[i];
        if (s.hidden.has(c.chain)) continue;
        const y = sy(Y(laneOf[i]));
        if (y < TIMELINE_H - 10 || y > H + 10) continue;
        const x = sx(X(g));
        ctx.globalAlpha = commitAlpha(i, c.chain);
        const big = i === s.selected || i === s.hover || i === s.compare;
        const rr = big ? r * 1.4 : r;
        ctx.beginPath();
        ctx.arc(x, y, rr, 0, Math.PI * 2);
        if (c.parents.length > 1) {
          ctx.fillStyle = theme.bg;
          ctx.fill();
          ctx.lineWidth = Math.max(1.6, r * 0.55);
          ctx.strokeStyle = colors[c.chain];
          ctx.stroke();
        } else {
          ctx.fillStyle = colors[c.chain];
          ctx.fill();
          // A ring in the background colour makes lines look like they pass behind.
          ctx.lineWidth = Math.min(2, r * 0.45);
          ctx.strokeStyle = theme.bg;
          ctx.stroke();
        }
        if (i === s.selected || i === s.compare) {
          ctx.globalAlpha = 1;
          ctx.beginPath();
          ctx.arc(x, y, rr + 3.5, 0, Math.PI * 2);
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = i === s.selected ? theme.fg : theme.accent;
          if (i === s.compare) ctx.setLineDash([3, 2.5]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }
  }

  // --- New since the last visit: a ring, also when the commits themselves are too small to draw ---
  if (s.fresh) {
    const rr = showDots ? r + 3 : 3.5;
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = theme.accent;
    ctx.beginPath();
    for (let g = gLo; g <= gHi; g++) {
      for (const i of byGen[g]) {
        if (!s.fresh[i] || i === s.selected || i === data.head || s.hidden.has(data.commits[i].chain)) continue;
        const x = sx(X(g));
        const y = sy(Y(laneOf[i]));
        ctx.moveTo(x + rr, y);
        ctx.arc(x, y, rr, 0, Math.PI * 2);
      }
    }
    ctx.stroke();
  }

  // --- Uncommitted changes and HEAD -----------------------------------------------
  const placer = new Placer([...s.reserved, { x: 0, y: 0, w: W, h: TIMELINE_H }]);
  const font = theme.font;
  if (data.head >= 0 && !s.hidden.has(data.commits[data.head].chain)) {
    const hc = data.commits[data.head];
    const col = colors[hc.chain];
    const hx = sx(X(hc.gen));
    const hy = sy(Y(laneOf[data.head]));
    if (hx > -40 && hx < W + 40 && hy > TIMELINE_H - 20 && hy < H + 20) {
      // The glow itself is an element behind the canvas, so it can pulse without drawing the map again.
      result.head = { x: hx, y: hy, r: r + 7, color: col };
      if (s.uncommitted > 0) {
        const wx = hx - Math.max(26, COL_W * kx);
        ctx.globalAlpha = 1;
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.moveTo(hx - r - 2, hy);
        ctx.lineTo(wx + r + 2, hy);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(wx, hy, r + 1.5, 0, Math.PI * 2);
        ctx.fillStyle = theme.bg;
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = `500 11px ${font}`;
        const text = `${s.uncommitted} uncommitted`;
        const w = ctx.measureText(text).width + 16;
        const box = { x: wx - w / 2, y: hy - r - 8 - 18, w, h: 18 };
        roundRect(ctx, box.x, box.y, w, 18, 6);
        ctx.fillStyle = theme.bg;
        ctx.fill();
        ctx.setLineDash([3, 2]);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = theme.fg;
        ctx.textBaseline = 'middle';
        ctx.fillText(text, box.x + 8, box.y + 9.5);
        placer.add(box);
        result.work = { x: Math.min(box.x, wx - r - 4), y: box.y, w: Math.max(w, 2 * r + 8), h: hy + r + 4 - box.y };
      }
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(hx, hy, r + 2.5, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = theme.bg;
      ctx.stroke();
    }
  }

  // --- Branch labels -------------------------------------------------------------------
  const priority = (i: number) => {
    const ch = chains[i];
    if (ch.isHead) return 1e12;
    if (i === s.focus) return 9e11;
    if (ch.isMain) return 8e11;
    const recency = data.commits[ch.tip].time;
    if (ch.nameSource === 'ref' && !ch.merged) return (ch.kind === 'branch' ? 6e11 : ch.kind === 'remote' ? 5e11 : 4e11) + recency;
    if (ch.nameSource !== 'none') return 2e11 + recency;
    return recency;
  };
  const visible: number[] = [];
  chains.forEach((ch, i) => {
    if (s.hidden.has(i) || !laneVisible(ch.lane)) return;
    // Only label a chain if part of its lane is really on screen.
    if (sx(X(ch.end)) > W || sx(X(ch.start)) < 0) return;
    if (ch.nameSource === 'none' && kx < 0.8 && i !== s.focus) return;
    visible.push(i);
  });
  visible.sort((a, b) => priority(b) - priority(a));

  for (const i of visible) {
    const ch = chains[i];
    const y = sy(Y(ch.lane));
    if (y < TIMELINE_H + LABEL_H / 2 + 2 || y > H - 8) continue;
    const isHead = ch.isHead;
    const text = ch.name;
    // An open pull request shows as a "#123" pill at the end of the label.
    const pr = s.pulls.get(i);
    const prText = pr ? `#${pr}` : '';
    ctx.font = `600 10px ${font}`;
    const prW = pr ? ctx.measureText(prText).width + 10 : 0;
    const prSpace = pr ? prW + 4 : 0;
    ctx.font = `500 11.5px ${font}`;
    const w = Math.min(ctx.measureText(text).width + (isHead ? 56 : 26), 280) + prSpace;
    const tipX = sx(X(data.commits[ch.tip].gen));
    let pinned = false;
    let candidates: [number, number][];
    if (tipX < 8) {
      pinned = true;
      candidates = [[8, y - LABEL_H / 2]];
    } else {
      candidates = (
        [
          [tipX - r - 10 - w, y - LABEL_H / 2],
          [tipX - w / 2, y - LABEL_H - r - 6],
          [tipX - w / 2, y + r + 6],
          [tipX + r + 10, y - LABEL_H / 2],
        ] as [number, number][]
      ).filter(([x]) => x >= 6 && x + w <= W - 6);
      if (!candidates.length) candidates = [[Math.max(6, Math.min(W - w - 6, tipX - r - 10 - w)), y - LABEL_H / 2]];
    }
    let spot = candidates.find(([x, ly]) => placer.free({ x, y: ly, w, h: LABEL_H }));
    if (!spot && isHead) spot = candidates[0];
    if (!spot) continue;
    const [x, ly] = spot;
    const box = { x, y: ly, w, h: LABEL_H };
    placer.add(box);
    result.labels.push({ box, chain: i });
    result.shown++;

    const col = colors[i];
    // The line of a merged branch is faded, but its name must stay readable, so only the plate steps back.
    const quiet = dim < 0 && alpha(i) < 1;
    ctx.globalAlpha = quiet ? 1 : alpha(i) * (pinned ? 0.85 : 1);
    roundRect(ctx, x, ly, w, LABEL_H, 6);
    ctx.fillStyle = isHead ? col : theme.bg;
    ctx.fill();
    if (!isHead) {
      ctx.fillStyle = quiet ? quietPlate(col, theme) : withAlpha(col, i === s.focus ? 0.28 : 0.16);
      ctx.fill();
      if (i === s.focus || i === s.hoverChain) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = col;
        ctx.stroke();
      }
    }
    ctx.textBaseline = 'middle';
    const mid = ly + LABEL_H / 2 + 0.5;
    if (isHead) {
      ctx.fillStyle = inkOn(col);
      ctx.fillText(truncate(ctx, text, w - 56 - prSpace), x + 10, mid);
      ctx.font = `600 9.5px ${font}`;
      ctx.fillText('HEAD', x + w - 38, mid);
      if (pr) drawPill(x + w - 42 - prW, true);
    } else {
      ctx.fillStyle = quiet ? withAlpha(col, 0.6) : col;
      if (pinned) {
        ctx.fillText('‹', x + 6, mid);
      } else {
        ctx.beginPath();
        ctx.arc(x + 10, ly + LABEL_H / 2, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = quiet ? quietInk(theme) : theme.fg;
      ctx.fillText(truncate(ctx, text, w - 26 - prSpace), x + 18, mid);
      if (pr) drawPill(x + w - 5 - prW, false);
    }

    function drawPill(px: number, onHead: boolean) {
      roundRect(ctx, px, ly + 3.5, prW, LABEL_H - 7, (LABEL_H - 7) / 2);
      ctx.fillStyle = onHead ? withAlpha(inkOn(colors[i]), 0.2) : withAlpha(theme.dark ? '#3fb950' : '#1a7f37', 0.18);
      ctx.fill();
      ctx.font = `600 10px ${font}`;
      ctx.fillStyle = onHead ? inkOn(colors[i]) : theme.dark ? '#56d364' : '#1a7f37';
      ctx.fillText(prText, px + 5, mid);
      ctx.font = `500 11.5px ${font}`;
    }
  }

  // --- Tags and other refs on commits, once zoomed in a bit ---------------------------
  if (kx >= 0.9) {
    ctx.font = `11px ${font}`;
    ctx.textBaseline = 'middle';
    for (let g = gLo; g <= gHi; g++) {
      for (const i of byGen[g]) {
        const refs = model.refsAt.get(i);
        if (!refs) continue;
        const c = data.commits[i];
        if (s.hidden.has(c.chain)) continue;
        const ch = chains[c.chain];
        const y = sy(Y(laneOf[i]));
        if (y < TIMELINE_H || y > H) continue;
        let ly = y + r + 6;
        for (const ref of refs) {
          if (ref.name === ch.name && i === ch.tip) continue;
          const text = (ref.kind === 'tag' ? '◆ ' : '') + ref.name;
          const w = Math.min(ctx.measureText(text).width + 14, 180);
          const box = { x: sx(X(g)) - w / 2, y: ly, w, h: 16 };
          if (!placer.free(box)) continue;
          placer.add(box);
          ctx.globalAlpha = alpha(c.chain);
          roundRect(ctx, box.x, box.y, w, 16, 5);
          ctx.fillStyle = theme.bg;
          ctx.fill();
          ctx.lineWidth = 1;
          ctx.strokeStyle = theme.border;
          ctx.stroke();
          ctx.fillStyle = theme.muted;
          ctx.fillText(truncate(ctx, text, w - 14), box.x + 7, box.y + 8.5);
          ly += 19;
        }
      }
    }
  }

  // --- Commit messages, only where there is room -----------------------------------------
  if (result.level === 'messages') {
    ctx.font = `11px ${font}`;
    ctx.fillStyle = theme.muted;
    ctx.textBaseline = 'middle';
    const maxW = Math.min(240, COL_W * kx * 5);
    for (let g = gHi; g >= gLo; g--) {
      for (const i of byGen[g]) {
        const c = data.commits[i];
        if (s.hidden.has(c.chain) || commitAlpha(i, c.chain) < 0.5) continue;
        const x = sx(X(g));
        const y = sy(Y(laneOf[i]));
        if (y < TIMELINE_H + 10 || y > H || x < 0 || x > W) continue;
        const text = truncate(ctx, c.subject, maxW);
        const tw = ctx.measureText(text).width;
        const box = { x: x - tw / 2, y: y + r + 5, w: tw, h: 13 };
        if (box.x < 4 || box.x + tw > W - 4 || !placer.free(box, 2)) continue;
        placer.add(box);
        ctx.globalAlpha = 1;
        ctx.fillText(text, box.x, box.y + 7);
      }
    }
  }

  // --- Timeline band on top ---------------------------------------------------------------
  ctx.globalAlpha = 1;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, W, TIMELINE_H);
  ctx.fillStyle = s.axisActive ? withAlpha(theme.dark ? '#8b7cf6' : '#5b47d6', 0.1) : theme.surface;
  ctx.fillRect(0, 0, W, TIMELINE_H);
  ctx.strokeStyle = s.axisActive ? theme.accent : theme.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, TIMELINE_H - 0.5);
  ctx.lineTo(W, TIMELINE_H - 0.5);
  ctx.stroke();
  ctx.font = `11px ${font}`;
  ctx.textBaseline = 'middle';
  let lastText = -1e9;
  for (const t of ticks) {
    if (t.x > W) break;
    if (t !== ticks[0]) {
      ctx.strokeStyle = theme.border;
      ctx.beginPath();
      ctx.moveTo(Math.round(t.x) + 0.5, TIMELINE_H - 8);
      ctx.lineTo(Math.round(t.x) + 0.5, TIMELINE_H);
      ctx.stroke();
    }
    const tx = Math.max(6, t.x + 6);
    if (tx - lastText < 78) continue;
    const label = labelOf(data.genTime[t.g], unit);
    ctx.fillStyle = t.g === data.maxGen ? theme.fg : theme.muted;
    ctx.fillText(label, tx, TIMELINE_H / 2);
    lastText = tx + ctx.measureText(label).width;
  }
  if (s.axisActive) {
    const hint = '↔ Drag to stretch time · double-click to fit';
    const w = ctx.measureText(hint).width + 16;
    roundRect(ctx, W - w - 8, 5, w, 20, 6);
    ctx.fillStyle = theme.bg;
    ctx.fill();
    ctx.strokeStyle = theme.accent;
    ctx.stroke();
    ctx.fillStyle = theme.accent;
    ctx.fillText(hint, W - w, 15.5);
  }

  ctx.globalAlpha = 1;
  return result;
}

/** Finds the commit nearest to a screen point, or -1. */
export function pickCommit(m: Model, cam: Camera, hidden: Set<number>, px: number, py: number, radius = 12): number {
  const kx = cam.kx;
  if (kx < DOTS_AT || m.data.commits.length === 0) return -1;
  const center = Math.round(m.data.maxGen - (px - cam.tx) / (COL_W * kx));
  const span = Math.ceil(radius / (COL_W * kx)) + 1;
  let best = -1;
  let bestD = radius * radius;
  for (let g = Math.max(0, center - span); g <= Math.min(m.data.maxGen, center + span); g++) {
    for (const i of m.byGen[g]) {
      if (hidden.has(m.data.commits[i].chain)) continue;
      const dx = m.X(g) * kx + cam.tx - px;
      const dy = m.Y(m.laneOf[i]) * cam.ky + cam.ty - py;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  }
  return best;
}
