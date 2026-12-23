/**
 * Draws one frame of the map. Only what is on screen is drawn.
 *
 * Main runs through the middle. Finished branches are quiet arches above it,
 * open work hangs below in full colour. The newest commit is on the left and
 * time runs right into the past, so every open branch ends on the left, with its
 * name in front of it and the face of whoever made the last commit.
 */
import { initials, relTime, shortTime } from '../ui/format';
import type { Camera } from './camera';
import { COL_W, ROW_DONE, ROW_OPEN, type Model } from './model';
import { blend, inkOn, withAlpha, type Theme } from './theme';
import { TIMELINE_H, drawBands, drawTimeline } from './timeline';

/** Room under the dates for tags, when there are any. */
const TAGS_H = 24;
const FACE_R = 10;
/** The little hook where a cut line would have joined another branch. */
const CURL = 9;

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

export interface TagHit {
  box: Rect;
  commit: number;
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
  /** Commit whose tag is under the mouse, or -1. */
  hoverTag: number;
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
  /** The photo of whoever made a commit, or null for initials. */
  photo(commit: number): HTMLImageElement | null;
}

export interface FrameResult {
  labels: LabelHit[];
  stubs: Stub[];
  tags: TagHit[];
  /** Where to put the glow around HEAD, when it is on screen. */
  head: { x: number; y: number; r: number; color: string } | null;
  /** Where the "uncommitted changes" marker was drawn, for clicks. */
  work: Rect | null;
}

/** From this zoom on there is room for commits, and for their messages. */
export const DOTS_AT = 6 / COL_W;
export const MESSAGES_AT = 88 / COL_W;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number | number[]): void {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

type Measure = Pick<CanvasRenderingContext2D, 'measureText'>;

export function truncate(ctx: Measure, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + '…').width <= max) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo).trimEnd() + '…';
}

/** Breaks a commit message over a few short lines. The last one ends in "…" when there is more. */
export function wrap(ctx: Measure, text: string, width: number, lines: number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest && out.length < lines) {
    if (out.length === lines - 1 || ctx.measureText(rest).width <= width) {
      out.push(truncate(ctx, rest, width));
      break;
    }
    const words = rest.split(' ');
    let line = words[0];
    let n = 1;
    while (n < words.length && ctx.measureText(`${line} ${words[n]}`).width <= width) line += ` ${words[n++]}`;
    out.push(truncate(ctx, line, width));
    rest = words.slice(n).join(' ');
  }
  return out;
}

/** Full versions are landmarks: "v1.2.0". "v1.2.0-beta.3" matters less. */
export const isRelease = (tag: string) => /^\D*\d+(\.\d+)*$/.test(tag);

export function drawFrame(ctx: CanvasRenderingContext2D, W: number, H: number, cam: Camera, theme: Theme, model: Model, s: FrameState): FrameResult {
  const { data, states } = model;
  const { chains, commits } = data;
  const col = COL_W * cam.kx;
  const sx = (gen: number) => (data.maxGen - gen) * col + cam.tx;
  const yOf = (chain: number) => model.y[chain] * cam.ky + cam.ty;
  const result: FrameResult = { labels: [], stubs: [], tags: [], head: null, work: null };
  const font = theme.font;

  ctx.clearRect(0, 0, W, H);
  if (!commits.length) return result;
  const timeline = { W, H, cam, theme, model };
  drawBands(ctx, timeline);

  // Generations on screen: x = (maxGen - gen) * col + tx.
  const gHi = Math.min(data.maxGen, Math.ceil(data.maxGen - (-60 - cam.tx) / col));
  const gLo = Math.max(0, Math.floor(data.maxGen - (W + 60 - cam.tx) / col));
  const rowPx = ROW_OPEN * cam.ky;
  const donePx = ROW_DONE * cam.ky;
  const showDots = cam.kx >= DOTS_AT;

  // --- What stands out, and what steps back ------------------------------------------
  const isDone = (i: number) => states[i] === 'merged' || states[i] === 'loose';
  const picked = s.selected >= 0 ? commits[s.selected].chain : -1;
  const strong = (i: number) => i === s.hoverChain || i === s.focus || i === picked;
  const inks = model.colors.map((c, i) => (s.dimMerged && isDone(i) && !strong(i) ? blend(blend(c, theme.muted, 0.45), theme.bg, 0.5) : c));
  const color = (i: number) => inks[i];
  const alpha = (i: number) => (s.focus >= 0 && i !== s.focus && i !== s.hoverChain ? (chains[i].isMain ? 0.4 : 0.13) : 1) * (s.chainMask && !s.chainMask[i] ? 0.25 : 1);
  const commitAlpha = (i: number) => (s.authorMask && !s.authorMask[i] ? Math.min(0.16, alpha(commits[i].chain)) : alpha(commits[i].chain));
  // Zoomed far out many lines share little room, so they get thinner.
  const thin = Math.max(0.55, Math.min(1, 0.45 + cam.kx));
  const width = (i: number) => (chains[i].isMain ? 2.5 + 2 * thin : (isDone(i) ? 1.5 : 2.5) * thin) + (strong(i) && !chains[i].isMain ? 1 : 0);
  // Finished branches at the bottom, then open work, then what you point at, then main. Closer to main goes on top.
  const depth = (i: number) => (chains[i].isMain ? 1e9 : strong(i) ? 5e8 : (isDone(i) ? -1e8 : 0) - Math.abs(model.y[i]));
  const order = chains
    .map((_, i) => i)
    .filter((i) => !s.hidden.has(i))
    .sort((a, b) => depth(a) - depth(b));

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const dot = (x: number, y: number, radius: number) => {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
  };

  // --- Lines ---------------------------------------------------------------------------
  const bend = Math.max(3, Math.min(13, col / 2));
  /** Long branches keep round corners, also from far away. */
  const bendOf = (i: number) => Math.max(bend, Math.min(8, ((chains[i].end - chains[i].start) * col) / 4));

  /**
   * From the commit at (x1, y1) round two corners to the commit at (x2, y2), on its left.
   * The part between the rows runs next to the older commit, or to the newer one.
   */
  const elbow = (x1: number, y1: number, x2: number, y2: number, nextToOlder: boolean, r = bend) => {
    r = Math.min(r, Math.abs(y2 - y1) / 2);
    const dir = Math.sign(y2 - y1);
    const v = nextToOlder ? x1 - r : x2 + r;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    if (!nextToOlder) ctx.lineTo(Math.min(x1, v + r), y1);
    ctx.quadraticCurveTo(v, y1, v, y1 + r * dir);
    ctx.lineTo(v, y2 - r * dir);
    ctx.quadraticCurveTo(v, y2, v - r, y2);
    ctx.lineTo(Math.min(x2, v - r), y2);
    ctx.stroke();
  };

  const drawLink = (k: number, i: number) => {
    const e = data.edges[k];
    const other = e.merge ? commits[e.c].chain : commits[e.p].chain;
    if (s.hidden.has(other)) return;
    const xp = sx(commits[e.p].gen);
    const xc = sx(commits[e.c].gen);
    if (xp < -60 || xc > W + 60) return;
    const yp = yOf(commits[e.p].chain);
    const yc = yOf(commits[e.c].chain);
    if ((yp < 0 && yc < 0) || (yp > H && yc > H)) return;
    const c = color(i);

    // A merge halfway a branch only shares what is there so far. Main going into a branch says least of all.
    const { isMain } = chains[i];
    if (e.merge && (isMain || chains[i].tip !== e.p)) {
      const lit = strong(other) || (strong(i) && !isMain);
      if ((isMain || !showDots) && !lit) return;
      ctx.globalAlpha = Math.min(alpha(i), alpha(other)) * (lit ? 0.9 : 0.4);
      ctx.strokeStyle = isMain ? theme.muted : c;
      ctx.lineWidth = 1.2;
      elbow(xp, yp, xc, yc, false);
      return;
    }

    ctx.globalAlpha = alpha(i);
    ctx.lineWidth = width(i);
    if (!e.cut) {
      // The way to main only connects. It passes other branches, so it is quieter than the branch itself.
      if (!isDone(i) && !strong(i)) {
        ctx.strokeStyle = blend(c, theme.bg, 0.5);
        ctx.lineWidth = width(i) * 0.75;
      } else ctx.strokeStyle = c;
      elbow(xp, yp, xc, yc, !e.merge, bendOf(i));
      return;
    }

    // Cut: the branch fades out in its own row, and a small hook marks the far end.
    const tail = Math.max(18, 2 * col);
    const [x1, x2, y] = e.merge ? [xp, xp - tail, yp] : [xc, xc + tail, yc];
    const fade = ctx.createLinearGradient(x1, y, x2, y);
    fade.addColorStop(0, c);
    fade.addColorStop(1, withAlpha(c, 0));
    ctx.strokeStyle = fade;
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.stroke();
    if (!showDots) return;
    const [hx, hy, dx] = e.merge ? [xc, yc, CURL] : [xp, yp, -CURL];
    const dir = Math.sign(e.merge ? yp - yc : yc - yp) || 1;
    ctx.strokeStyle = c;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.quadraticCurveTo(hx + dx, hy, hx + dx, hy + CURL * dir);
    ctx.stroke();
    ctx.fillStyle = c;
    for (const [px, py] of [[x2, y], [hx + dx, hy + CURL * dir]]) {
      dot(px, py, 2.2);
      ctx.fill();
    }
    result.stubs.push({ x: x2, y, chain: i, target: e.merge ? e.c : e.p, kind: e.merge ? 'merge' : 'fork' });
    result.stubs.push({ x: hx + dx, y: hy + CURL * dir, chain: i, target: e.merge ? e.p : e.c, kind: e.merge ? 'mergeEnd' : 'forkEnd' });
  };

  for (const i of order) {
    for (const k of model.links[i]) drawLink(k, i);
    const y = yOf(i);
    // Up to the corners, which may be a little further in than the first and last commit.
    const x1 = Math.max(sx(commits[chains[i].tip].gen), model.turnsOut[i] ? sx(chains[i].end) + 2 * bendOf(i) : -Infinity);
    const x2 = Math.min(sx(commits[chains[i].first].gen), model.turnsIn[i] ? sx(chains[i].start) - 2 * bendOf(i) : Infinity);
    if (y < TIMELINE_H - 20 || y > H + 20 || x2 < -20 || x1 > W + 20 || x2 <= x1) continue;
    ctx.globalAlpha = alpha(i);
    ctx.strokeStyle = color(i);
    ctx.lineWidth = width(i);
    ctx.beginPath();
    ctx.moveTo(Math.max(-20, x1), y);
    ctx.lineTo(Math.min(W + 20, x2), y);
    ctx.stroke();
  }

  // The connection behind a hovered stub.
  if (s.hoverStub) {
    const t = commits[s.hoverStub.target];
    ctx.globalAlpha = 1;
    ctx.setLineDash([4, 5]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = model.colors[s.hoverStub.chain];
    ctx.beginPath();
    ctx.moveTo(s.hoverStub.x, s.hoverStub.y);
    ctx.lineTo(sx(t.gen), yOf(t.chain));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // --- Commits -----------------------------------------------------------------------------
  const r = Math.max(2, Math.min(4.6, 3.6 * Math.sqrt(cam.kx)));
  const sizeOf = (i: number) => {
    const { chain, parents } = commits[i];
    const merge = parents.length > 1;
    const big = i === s.hover || i === s.selected || i === s.compare;
    return (chains[chain].isMain ? (merge ? 4.6 : big ? 3 : 1.6) : isDone(chain) ? 0.75 * r : r) * (big ? 1.35 : 1);
  };
  if (showDots) {
    for (let g = gLo; g <= gHi; g++) {
      for (const i of model.byGen[g]) {
        const c = commits[i];
        if (s.hidden.has(c.chain)) continue;
        const y = yOf(c.chain);
        if (y < TIMELINE_H - 10 || y > H + 10) continue;
        const x = sx(g);
        const { isMain } = chains[c.chain];
        const merge = c.parents.length > 1;
        const size = sizeOf(i);
        // On main a commit is a notch in the line, and a merge an open station.
        if (merge || (!isMain && col >= 11)) {
          ctx.globalAlpha = 1;
          dot(x, y, size + (isMain ? 0 : 1.5));
          ctx.fillStyle = theme.bg;
          ctx.fill();
        }
        ctx.globalAlpha = commitAlpha(i);
        dot(x, y, size);
        if (merge) {
          ctx.lineWidth = isMain ? 2.2 : 1.7;
          ctx.strokeStyle = color(c.chain);
          ctx.stroke();
        } else if (!isMain || col > 9) {
          ctx.fillStyle = isMain ? 'rgba(255,255,255,0.85)' : color(c.chain);
          ctx.fill();
        }
      }
    }
  }

  // --- Names, and who made the last commit ---------------------------------------------------
  const halo = (text: string, x: number, y: number, ink: string) => {
    ctx.lineWidth = 4;
    ctx.strokeStyle = theme.bg;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = ink;
    ctx.fillText(text, x, y);
  };
  const face = (i: number, x: number, y: number, c: string) => {
    ctx.globalAlpha = 1;
    dot(x, y, FACE_R + 2);
    ctx.fillStyle = theme.bg;
    ctx.fill();
    ctx.globalAlpha = commitAlpha(i);
    const img = s.photo(i);
    dot(x, y, FACE_R);
    if (img) {
      ctx.save();
      ctx.clip();
      ctx.drawImage(img, x - FACE_R, y - FACE_R, FACE_R * 2, FACE_R * 2);
      ctx.restore();
      dot(x, y, FACE_R);
      ctx.lineWidth = 2;
      ctx.strokeStyle = c;
      ctx.stroke();
    } else {
      ctx.fillStyle = c;
      ctx.fill();
      ctx.font = `700 8.5px ${font}`;
      ctx.fillStyle = inkOn(c);
      ctx.textAlign = 'center';
      ctx.fillText(initials(commits[i].author), x, y + 0.5);
      ctx.textAlign = 'left';
    }
  };
  const pill = (text: string, x: number, y: number, w: number, fill: string, ink: string) => {
    roundRect(ctx, x, y - 7.5, w, 15, 4);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.fillText(text, x + 4.5, y + 0.5);
  };
  const green = theme.dark ? '#56d364' : '#1a7f37';

  /** Size of the faces, for the rings around them. */
  const tipR = new Map<number, number>();

  /** Name, pull request and distance to main, in front of the branch. False when that doesn't fit. */
  const nameInFront = (i: number, tipX: number, y: number): boolean => {
    const ch = chains[i];
    const withFace = rowPx >= 24;
    const lead = withFace ? FACE_R + 8 : r + 7;
    const avail = Math.min(tipX - lead - 8, model.room[i] * col - lead - 4);
    if (avail < 40) return false;
    const pr = s.pulls.has(i) ? `#${s.pulls.get(i)}` : '';
    ctx.font = `600 10.5px ${font}`;
    const prW = pr ? ctx.measureText(pr).width + 14 : 0;
    const headW = ch.isHead ? ctx.measureText('HEAD').width + 14 : 0;
    ctx.font = `${ch.isMain || ch.isHead ? 700 : 600} ${withFace ? 12.5 : 11}px ${font}`;
    const forName = Math.min(230, avail - prW - headW);
    if (forName < Math.min(54, ctx.measureText(ch.name).width)) return false;
    const name = truncate(ctx, ch.name, forName);
    const nameW = ctx.measureText(name).width;
    const right = tipX - lead;
    let left = right - nameW - prW - headW;
    const c = color(i);
    const two = rowPx >= 32;
    const ny = two ? y - 7 : y;
    ctx.globalAlpha = alpha(i);
    halo(name, left, ny, theme.fg);
    ctx.font = `600 10.5px ${font}`;
    if (pr) pill(pr, left + nameW + 5, ny, prW - 5, blend(green, theme.bg, 0.16), green);
    if (ch.isHead) pill('HEAD', right - headW + 5, ny, headW - 5, c, inkOn(c));
    if (two) {
      const far = model.distances.of(i);
      const { time } = commits[ch.tip];
      const count = (n: number, word: string) => (n ? [`${n.toLocaleString('en')} ${word}`] : []);
      const what = ch.isMain ? `${ch.size.toLocaleString('en')} commits` : far ? [...count(far.ahead, 'ahead'), ...count(far.behind, 'behind')].join(', ') : '';
      ctx.font = `11px ${font}`;
      // As much as fits: how far from main matters more than when.
      const meta = [what && `${what} · ${shortTime(time)}`, what, relTime(time)].find((t) => t && ctx.measureText(t).width <= avail);
      if (meta) {
        const w = ctx.measureText(meta).width;
        halo(meta, right - w, y + 9, theme.muted);
        left = Math.min(left, right - w);
      }
    }
    if (withFace) {
      face(ch.tip, tipX, y, c);
      tipR.set(ch.tip, FACE_R);
    }
    result.labels.push({ box: { x: left - 4, y: ny - 10, w: right - left + 6, h: two ? 30 : 20 }, chain: i });
    return true;
  };

  /** Above the line: finished branches, and those whose tip is off to the left. The name stays in view. */
  const nameAbove = (i: number, tipX: number, y: number): void => {
    const ch = chains[i];
    const done = isDone(i);
    if (done ? donePx < 19 : rowPx < 22) return;
    const x = Math.max(10, done ? sx(Math.max(ch.end, commits[ch.tip].gen)) + bendOf(i) * 2 : tipX + r + 4);
    const space = Math.min(sx(ch.start) - 2 * bendOf(i), W) - x + (done ? 4 : -4);
    if (space < 44) return;
    ctx.font = `${ch.isMain ? 700 : done ? 400 : 600} ${done ? 11 : 12}px ${font}`;
    const extra = ch.isHead ? ' (HEAD)' : s.pulls.has(i) ? ` #${s.pulls.get(i)}` : '';
    const text = truncate(ctx, ch.name + extra, Math.min(space, 260));
    const ty = y - (done ? 9 : 13);
    ctx.globalAlpha = alpha(i);
    halo(text, x, ty, done && !strong(i) ? theme.muted : theme.fg);
    result.labels.push({ box: { x: x - 3, y: ty - 8, w: ctx.measureText(text).width + 6, h: 15 }, chain: i });
  };

  for (const i of order) {
    const y = yOf(i);
    const tipX = sx(commits[chains[i].tip].gen);
    if (y < TIMELINE_H + 4 || y > H + 10 || tipX > W + 280 || sx(chains[i].start) < 0) continue;
    if (isDone(i) || tipX < 8 || !nameInFront(i, tipX, y)) nameAbove(i, tipX, y);
  }

  // --- Rings: new since the last visit, selected, compared -------------------------------------
  const ring = (i: number, extra: number, ink: string, dashed = false) => {
    const { chain, gen } = commits[i];
    const x = sx(gen);
    const y = yOf(chain);
    if (s.hidden.has(chain) || x < -20 || x > W + 20 || y < TIMELINE_H - 10) return;
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.7;
    ctx.strokeStyle = ink;
    if (dashed) ctx.setLineDash([3, 2.5]);
    dot(x, y, (tipR.get(i) ?? (showDots ? Math.max(3.5, sizeOf(i)) : 2)) + extra);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  if (s.fresh) {
    for (let g = gLo; g <= gHi; g++) {
      for (const i of model.byGen[g]) {
        const { chain } = commits[i];
        if (!s.fresh[i] || i === s.selected || s.hidden.has(chain)) continue;
        if (showDots) ring(i, chains[chain].isMain && !tipR.has(i) ? 1.5 : 3, theme.accent);
        else {
          // Too close together for rings.
          ctx.globalAlpha = 1;
          dot(sx(g), yOf(chain), 2);
          ctx.fillStyle = theme.accent;
          ctx.fill();
        }
      }
    }
  }

  // --- HEAD and uncommitted changes ----------------------------------------------------------------
  const head = data.head >= 0 ? commits[data.head] : null;
  if (head && !s.hidden.has(head.chain)) {
    const x = sx(head.gen);
    const y = yOf(head.chain);
    if (x > -40 && x < W + 40 && y > TIMELINE_H - 20 && y < H + 20) {
      const c = model.colors[head.chain];
      let size = tipR.get(data.head);
      if (size === undefined) {
        size = Math.max(5, r + 2);
        ctx.globalAlpha = 1;
        dot(x, y, size);
        ctx.fillStyle = c;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = theme.bg;
        ctx.stroke();
      }
      // The glow is an element behind the canvas, so it can pulse without drawing the map again.
      result.head = { x, y, r: size + 6, color: c };
      if (s.uncommitted > 0) {
        ctx.font = `600 11px ${font}`;
        const text = `${s.uncommitted.toLocaleString('en')} uncommitted`;
        const box = { x: x - 7, y: y + size + 4, w: ctx.measureText(text).width + 14, h: 18 };
        ctx.globalAlpha = 1;
        roundRect(ctx, box.x, box.y, box.w, box.h, 5);
        ctx.fillStyle = theme.bg;
        ctx.fill();
        ctx.setLineDash([3, 2.5]);
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = c;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = theme.fg;
        ctx.fillText(text, box.x + 7, box.y + 9.5);
        result.work = box;
      }
    }
  }
  if (s.selected >= 0) ring(s.selected, 3.5, theme.fg);
  if (s.compare >= 0) ring(s.compare, 3.5, theme.accent, true);

  // --- Other branches on a commit, and messages, once there is room ------------------------------------
  if (cam.kx >= 0.9) {
    const used: Rect[] = result.labels.map((l) => l.box);
    if (result.work) used.push(result.work);
    const free = (b: Rect) => !used.some((u) => b.x < u.x + u.w && b.x + b.w > u.x && b.y < u.y + u.h && b.y + b.h > u.y);
    for (let g = gLo; g <= gHi; g++) {
      for (const i of model.byGen[g]) {
        const { chain, subject } = commits[i];
        const y = yOf(chain);
        if (s.hidden.has(chain) || y < TIMELINE_H || y > H || commitAlpha(i) < 0.5) continue;
        const x = sx(g);
        const below = y + (model.y[chain] < 0 ? donePx : rowPx) - 10;
        let ty = y + (tipR.get(i) ?? 5) + 5;
        if (result.work && i === data.head) ty = result.work.y + result.work.h + 3;
        const own = chains[chain].name;
        const refs = (model.refsAt.get(i) ?? []).filter((f) => f.kind !== 'tag' && f.name !== own && f.name.replace(/^[^/]+\//, '') !== own);
        if (refs.length && ty + 15 < below) {
          ctx.font = `11px ${font}`;
          const text = truncate(ctx, refs[0].name + (refs.length > 1 ? ` +${refs.length - 1}` : ''), Math.max(110, Math.min(180, col * 2)));
          const box = { x: x - 5, y: ty, w: ctx.measureText(text).width + 10, h: 15 };
          if (free(box)) {
            used.push(box);
            ctx.globalAlpha = alpha(chain);
            roundRect(ctx, box.x, box.y, box.w, box.h, 4);
            ctx.fillStyle = theme.surface;
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = theme.border;
            ctx.stroke();
            ctx.fillStyle = theme.muted;
            ctx.fillText(text, x, ty + 8);
            ty += 19;
          }
        }
        const lines = Math.min(3, Math.floor((below - ty) / 13));
        if (cam.kx < MESSAGES_AT || lines < 1) continue;
        ctx.font = `11px ${font}`;
        ctx.globalAlpha = alpha(chain);
        const ink = i === s.hover || i === s.selected ? theme.fg : theme.muted;
        wrap(ctx, subject, col - 14, lines).forEach((line, k) => halo(line, x - 4, ty + 7 + k * 13, ink));
      }
    }
  }

  // --- Tags: flags under the dates ------------------------------------------------------------------------
  if (model.tagged.length) {
    ctx.globalAlpha = 0.88;
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, TIMELINE_H, W, TAGS_H + 2);
  }
  const onScreen = model.tagged.filter(({ commit }) => {
    const x = sx(commits[commit].gen);
    return x > 4 && x < W - 60 && !s.hidden.has(commits[commit].chain);
  });
  const rank = (t: Model['tagged'][number]) => (t.commit === s.hoverTag ? 0 : t.names.some(isRelease) ? 1 : 2);
  const taken: [number, number][] = [];
  ctx.font = `600 10.5px ${font}`;
  for (const t of onScreen.sort((a, b) => rank(a) - rank(b))) {
    const c = commits[t.commit];
    const x = Math.round(sx(c.gen)) + 0.5;
    const y = TIMELINE_H + 5;
    const name = t.names.find(isRelease) ?? t.names[0];
    const text = truncate(ctx, name + (t.names.length > 1 ? ` +${t.names.length - 1}` : ''), 150);
    const w = ctx.measureText(text).width + 12;
    if (taken.some(([a, b]) => x - 4 < b && x + w + 4 > a)) continue;
    taken.push([x, x + w]);
    const on = t.commit === s.hoverTag || t.commit === s.selected;
    ctx.globalAlpha = 1;
    ctx.strokeStyle = on ? theme.fg : theme.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, TIMELINE_H);
    ctx.lineTo(x, on ? Math.max(y + 16, yOf(c.chain) - sizeOf(t.commit) - 3) : y + 20);
    ctx.stroke();
    roundRect(ctx, x, y, w, 16, [0, 4, 4, 0]);
    ctx.fillStyle = on ? theme.fg : blend(theme.fg, theme.bg, 0.14);
    ctx.fill();
    ctx.fillStyle = on ? theme.bg : theme.fg;
    ctx.fillText(text, x + 6, y + 8.5);
    result.tags.push({ box: { x, y, w, h: 16 }, commit: t.commit });
  }

  drawTimeline(ctx, timeline, s.axisActive);
  return result;
}

/** Height of what lies on top of the map: the dates, and the tags when there are any. */
export const headerHeight = (m: Model) => TIMELINE_H + (m.tagged.length ? TAGS_H : 0);

/** Finds the commit nearest to a screen point, or -1. */
export function pickCommit(m: Model, cam: Camera, hidden: Set<number>, px: number, py: number, radius = 12): number {
  const { commits, maxGen } = m.data;
  const col = COL_W * cam.kx;
  if (cam.kx < DOTS_AT || !commits.length) return -1;
  const center = Math.round(maxGen - (px - cam.tx) / col);
  const span = Math.ceil(radius / col) + 1;
  let best = -1;
  let bestD = radius * radius;
  for (let g = Math.max(0, center - span); g <= Math.min(maxGen, center + span); g++) {
    for (const i of m.byGen[g]) {
      const { chain } = commits[i];
      if (hidden.has(chain)) continue;
      const dx = (maxGen - g) * col + cam.tx - px;
      const dy = m.y[chain] * cam.ky + cam.ty - py;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  }
  return best;
}

/** Finds the branch whose line runs under a screen point, or -1. */
export function pickBranch(m: Model, cam: Camera, hidden: Set<number>, px: number, py: number): number {
  const { chains, commits, maxGen } = m.data;
  const gen = maxGen - (px - cam.tx) / (COL_W * cam.kx);
  let best = -1;
  let bestD = 7;
  chains.forEach((ch, i) => {
    if (hidden.has(i) || gen < ch.start || gen > commits[ch.tip].gen + 0.5) return;
    const d = Math.abs(m.y[i] * cam.ky + cam.ty - py);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}
