/**
 * The flat layer over the stars: branch names, commit messages, the marker on
 * the selected commit and the ring around HEAD. Drawn on its own 2D canvas so
 * text stays sharp at any distance.
 */
import type { GraphData } from '../../core/types';
import type { MapState } from '../map/controller';
import type { LabelHit, Rect } from '../map/render';
import { inkOn, withAlpha } from '../map/theme';

const TEXT = '#e6eaf7';
const QUIET = '#a3acc9';
const PLATE = 'rgba(8, 10, 22, 0.8)';
const LABEL_H = 20;
/** Distances (world units) up to which finished branches and commit messages are named. */
const NEAR_BRANCH = 260;
const NEAR_COMMIT = 75;
/** Pull requests named when you see the galaxy from afar. */
const BIG_PULLS = 9;

/** Where every commit is on screen. `depth` is 0 for commits behind the camera. */
export interface Projected {
  x: Float32Array;
  y: Float32Array;
  depth: Float32Array;
}

export interface InkFrame {
  W: number;
  H: number;
  data: GraphData;
  colors: string[];
  /** The colour of one commit's star, and the radius of its bright disc in pixels. */
  colorOf(i: number): string;
  discOf(i: number): number;
  /** Set when the commits on main are pull requests. */
  pulls: { title(i: number, short?: boolean): string; biggest: number[]; shining: Uint8Array | null } | null;
  at: Projected;
  state: MapState;
  /** How visible each branch is right now, 0 to 1. */
  chainGlow(i: number): number;
  /** While history plays: the newest commit there is on each branch (-1 for none), and commits per second. */
  past: { tips: Int32Array; playing: boolean; speed: number } | null;
  hover: number;
  hoverChain: number;
  font: string;
  now: number;
  motion: boolean;
  /** Screen areas covered by controls, where labels must not go. */
  reserved: Rect[];
  /** Hides text while the camera rushes through space. */
  rushing: boolean;
  /** The details window, to draw a line from it to its star. */
  card: Rect | null;
  /** The black hole (the first commit of main) and the radius of its dark circle on screen. */
  hole: { index: number; r: number } | null;
  /** The star a zoom holds on to, shown for a moment. */
  pivot: { index: number; alpha: number } | null;
  /** Direction to the galaxy when none of it is on screen. */
  wayBack: number | null;
}

export interface InkResult {
  labels: LabelHit[];
  /** The "uncommitted changes" button, for clicks. */
  work: Rect | null;
  /** The "Back to the galaxy" button, for clicks. */
  wayBack: Rect | null;
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** A button at the edge of the view that points to the galaxy, for when you've lost it. */
function drawWayBack(ctx: CanvasRenderingContext2D, W: number, H: number, angle: number, font: string): Rect {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const along = (w: number, h: number) => Math.min(w / Math.max(1e-3, Math.abs(c)), h / Math.max(1e-3, Math.abs(s)));
  const k = along(W / 2 - 110, H / 2 - 70);
  const x = W / 2 + c * k;
  const y = H / 2 + s * k;
  ctx.font = `600 12px ${font}`;
  const text = 'Back to the galaxy';
  const w = Math.ceil(ctx.measureText(text).width) + 28;
  const box = { x: Math.round(x - w / 2), y: Math.round(y - 15), w, h: 30 };
  ctx.fillStyle = TEXT;
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, w, 30, 15);
  ctx.fill();
  const out = along(w / 2 + 14, 29);
  ctx.save();
  ctx.translate(x + c * out, y + s * out);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(7, 0);
  ctx.lineTo(-4, -6);
  ctx.lineTo(-4, 6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#10131f';
  ctx.fillText(text, box.x + 14, box.y + 15.5);
  return box;
}

function clip(ctx: CanvasRenderingContext2D, text: string, max: number): string {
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

export function drawInk(ctx: CanvasRenderingContext2D, f: InkFrame): InkResult {
  const { W, H, data, colors, at, state } = f;
  ctx.clearRect(0, 0, W, H);
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const taken: Rect[] = [...f.reserved];
  const labels: LabelHit[] = [];
  let work: Rect | null = null;
  if (f.wayBack !== null) return { labels, work, wayBack: drawWayBack(ctx, W, H, f.wayBack, f.font) };
  const onScreen = (i: number) => i >= 0 && at.depth[i] > 0 && at.x[i] > -20 && at.x[i] < W + 20 && at.y[i] > -20 && at.y[i] < H + 20;

  // --- Compared commits -------------------------------------------------------
  if (state.compare >= 0 && state.selected >= 0 && at.depth[state.compare] > 0 && at.depth[state.selected] > 0) {
    ctx.strokeStyle = 'rgba(230, 234, 247, 0.7)';
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(at.x[state.selected], at.y[state.selected]);
    ctx.lineTo(at.x[state.compare], at.y[state.compare]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** Markers go around the black hole, not across it. */
  const around = (i: number, r: number) => (i === f.hole?.index ? Math.max(r, f.hole.r * 1.25) : Math.max(r, f.discOf(i) + 6));

  // --- Markers ------------------------------------------------------------------
  const ring = (i: number, r: number, color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(at.x[i], at.y[i], around(i, r), 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 1;
  };
  /** Four arcs, like a target lock. */
  const lock = (i: number, r: number) => {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.75;
    for (let k = 0; k < 4; k++) {
      ctx.beginPath();
      ctx.arc(at.x[i], at.y[i], around(i, r), k * (Math.PI / 2) + 0.35, (k + 1) * (Math.PI / 2) - 0.35);
      ctx.stroke();
    }
    ctx.lineWidth = 1;
  };
  if (onScreen(data.head) && data.head !== state.selected) {
    const col = f.colorOf(data.head);
    ring(data.head, 13, col, 1.5);
    if (f.motion) {
      const t = (f.now % 2400) / 2400;
      ring(data.head, 13 + t * 16, withAlpha(col, (1 - t) * 0.7), 1.25);
    }
  }
  if (onScreen(state.selected) && state.selected !== f.hole?.index) lock(state.selected, 17);
  if (f.card && onScreen(state.selected)) {
    const x = at.x[state.selected];
    const y = at.y[state.selected];
    const ex = Math.max(f.card.x, Math.min(f.card.x + f.card.w, x));
    const ey = Math.max(f.card.y + 18, Math.min(f.card.y + f.card.h - 18, y));
    const d = Math.hypot(ex - x, ey - y);
    if (d > 24) {
      ctx.strokeStyle = withAlpha(f.colorOf(state.selected), 0.9);
      ctx.beginPath();
      const gap = around(state.selected, 17) + 4;
      ctx.moveTo(x + ((ex - x) / d) * gap, y + ((ey - y) / d) * gap);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    }
  }
  if (f.pivot && f.pivot.alpha > 0 && onScreen(f.pivot.index) && f.pivot.index !== state.selected) {
    ring(f.pivot.index, 15, `rgba(230, 234, 247, ${f.pivot.alpha * 0.8})`, 1.25);
  }
  if (onScreen(state.compare)) lock(state.compare, 14);
  if (onScreen(f.hover) && f.hover !== state.selected) ring(f.hover, 12, 'rgba(255, 255, 255, 0.75)', 1.25);

  if (f.rushing) return { labels, work, wayBack: null };

  // --- Branch names ------------------------------------------------------------------
  // Each branch is named at its newest commit. When that is off screen, the name
  // moves to the closest commit of the branch, so you know what you're flying along.
  const tipOf = (c: number) => (f.past ? f.past.tips[c] : data.chains[c].tip);
  /** Back then, a branch that was merged later was still being worked on. */
  const isLive = (i: number): boolean => {
    const ch = data.chains[i];
    if (f.past && f.past.tips[i] < ch.tip) {
      // While playing, names that would only flash by are left out.
      return ch.kind !== 'tag' && ch.nameSource !== 'none' && (!f.past.playing || ch.tip - ch.first > f.past.speed * 1.5);
    }
    return ch.nameSource === 'ref' && ch.kind !== 'tag' && !ch.merged;
  };
  const anchor = new Int32Array(data.chains.length).fill(-1);
  const near: number[] = [];
  for (let i = 0; i < data.commits.length; i++) {
    // The black hole has its own label, unless it's the only commit of its branch.
    if (!onScreen(i) || (i === f.hole?.index && data.chains[data.commits[i].chain].size > 1)) continue;
    const c = data.commits[i].chain;
    const tip = tipOf(c);
    if (i === tip || (anchor[c] !== tip && (anchor[c] < 0 || at.depth[i] < at.depth[anchor[c]]))) anchor[c] = i;
    if (at.depth[i] < NEAR_COMMIT) near.push(i);
  }
  const rank = (i: number): number => {
    const ch = data.chains[i];
    const a = anchor[i];
    if (a < 0 || f.chainGlow(i) === 0) return -1;
    if (i === state.focus || i === f.hoverChain) return 9e6;
    if (state.focus >= 0 && !ch.isHead && !ch.isMain) return -1;
    // Every star is on main then, so its name would only hide theirs.
    if (f.pulls && ch.isMain && a !== tipOf(i)) return -1;
    if (a !== tipOf(i) && at.depth[a] > NEAR_BRANCH / 2) return -1;
    if (ch.isHead) return 8e6;
    if (ch.isMain) return 7e6;
    const live = isLive(i);
    if (!live && at.depth[a] > NEAR_BRANCH) return -1;
    if (ch.nameSource === 'none') return -1;
    return (live ? 5e6 : 3e6) - at.depth[a];
  };
  const order = data.chains
    .map((_, i) => [i, rank(i)] as const)
    .filter(([, r]) => r >= 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 60);

  /** Finds a free place around a point: right, then left, above, then below. */
  const place = (x: number, y: number, w: number, h: number, gap: number): Rect | null => {
    const spots: [number, number][] = [
      [x + gap, y - gap - h / 2],
      [x + gap, y + gap - h / 2],
      [x - gap - w, y - gap - h / 2],
      [x - gap - w, y + gap - h / 2],
    ];
    for (const [bx, by] of spots) {
      const box = { x: Math.round(bx), y: Math.round(by), w, h };
      const room = { x: box.x - 3, y: box.y - 2, w: w + 6, h: h + 4 };
      if (box.x < 4 || box.y < 4 || box.x + w > W - 4 || box.y + h > H - 4) continue;
      if (!taken.some((t) => overlaps(room, t))) {
        taken.push(room);
        return box;
      }
    }
    return null;
  };

  const labelled = new Set<number>();
  for (const [i] of order) {
    const ch = data.chains[i];
    const a = anchor[i];
    const col = colors[i];
    const strong = ch.isHead || i === state.focus;
    ctx.font = `${strong || ch.isMain ? 600 : 400} 12px ${f.font}`;
    const pr = state.pulls.get(i);
    const name = clip(ctx, ch.name, 190) + (pr ? `  #${pr}` : '');
    const w = Math.ceil(ctx.measureText(name).width) + (strong ? 16 : 26);
    const box = place(at.x[a], at.y[a], w, LABEL_H, a === f.hole?.index ? Math.max(18, f.hole.r * 1.3) : 18);
    if (!box) continue;
    labelled.add(a);
    ctx.globalAlpha = Math.max(0.75, f.chainGlow(i));
    ctx.strokeStyle = withAlpha(col, 0.8);
    const left = box.x > at.x[a];
    const ex = left ? box.x : box.x + w;
    const ey = box.y + LABEL_H / 2;
    const d = Math.hypot(ex - at.x[a], ey - at.y[a]) || 1;
    ctx.beginPath();
    const gap = a === f.hole?.index ? around(a, 6) : 6;
    ctx.moveTo(at.x[a] + ((ex - at.x[a]) / d) * gap, at.y[a] + ((ey - at.y[a]) / d) * gap);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.fillStyle = strong ? col : PLATE;
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, w, LABEL_H, 5);
    ctx.fill();
    if (i === f.hoverChain) {
      ctx.strokeStyle = strong ? '#ffffff' : col;
      ctx.stroke();
    }
    if (!strong) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(box.x + 11, ey, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = strong ? inkOn(col) : TEXT;
    ctx.fillText(name, box.x + (strong ? 8 : 20), ey + 0.5);
    ctx.globalAlpha = 1;
    labels.push({ box, chain: i });

    // Files changed but not committed yet belong right under HEAD's name.
    if (ch.isHead && a === data.head && state.uncommitted > 0) {
      ctx.font = `400 11px ${f.font}`;
      const text = `${state.uncommitted} uncommitted ${state.uncommitted === 1 ? 'change' : 'changes'}`;
      const ww = Math.ceil(ctx.measureText(text).width) + 16;
      work = { x: left ? box.x : box.x + w - ww, y: box.y + LABEL_H + 4, w: ww, h: 20 };
      taken.push(work);
      ctx.fillStyle = PLATE;
      ctx.strokeStyle = col;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.roundRect(work.x + 0.5, work.y + 0.5, ww - 1, 19, 5);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = TEXT;
      ctx.fillText(text, work.x + 8, work.y + 10.5);
    }
  }

  // --- The black hole ----------------------------------------------------------------
  if (f.hole && onScreen(f.hole.index) && !labelled.has(f.hole.index) && f.chainGlow(data.commits[f.hole.index].chain) > 0) {
    ctx.font = `400 12px ${f.font}`;
    const text = data.truncated ? 'Oldest commit loaded' : 'First commit';
    const w = Math.ceil(ctx.measureText(text).width);
    const box = { x: Math.round(at.x[f.hole.index] - w / 2), y: Math.round(at.y[f.hole.index] + Math.max(18, f.hole.r * 1.9)), w, h: 16 };
    if (!taken.some((t) => overlaps(box, t))) {
      taken.push(box);
      labelled.add(f.hole.index);
      ctx.strokeStyle = 'rgba(5, 6, 13, 0.85)';
      ctx.lineWidth = 3;
      ctx.strokeText(text, box.x, box.y + 8);
      ctx.lineWidth = 1;
      ctx.fillStyle = TEXT;
      ctx.fillText(text, box.x, box.y + 8);
    }
  }

  /** Text without a plate, readable on top of stars and lines. */
  const write = (text: string, box: Rect, color: string, alpha: number) => {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = 'rgba(5, 6, 13, 0.85)';
    ctx.lineWidth = 3;
    ctx.strokeText(text, box.x, box.y + 8);
    ctx.lineWidth = 1;
    ctx.fillStyle = color;
    ctx.fillText(text, box.x, box.y + 8);
    ctx.globalAlpha = 1;
  };

  // --- Commit messages, for the closest few --------------------------------------------
  ctx.font = `400 12px ${f.font}`;
  near.sort((a, b) => (a === state.selected ? -1 : b === state.selected ? 1 : at.depth[a] - at.depth[b]));
  let shown = 0;
  for (const i of near) {
    if (shown >= 9) break;
    if (labelled.has(i) || f.chainGlow(data.commits[i].chain) < 0.2) continue;
    if (state.authorMask && !state.authorMask[i]) continue;
    const text = clip(ctx, f.pulls?.title(i) || data.commits[i].subject || '(no message)', 230);
    const box = place(at.x[i], at.y[i], Math.ceil(ctx.measureText(text).width), 16, Math.max(i === state.selected ? 20 : 12, f.discOf(i) + 4));
    if (!box) continue;
    shown++;
    if (i === state.selected) write(text, box, '#ffffff', 1);
    else write(text, box, QUIET, Math.min(1, Math.max(0.75, 1.5 - at.depth[i] / NEAR_COMMIT)));
  }

  // --- The biggest pull requests, seen from afar -------------------------------------------
  if (f.pulls && !near.length) {
    let named = 0;
    for (const i of f.pulls.biggest) {
      if (named >= BIG_PULLS) break;
      if (!onScreen(i) || labelled.has(i) || f.chainGlow(data.commits[i].chain) < 0.5) continue;
      if ((state.authorMask && !state.authorMask[i]) || (f.pulls.shining && !f.pulls.shining[i])) continue;
      const text = clip(ctx, f.pulls.title(i, true), 240);
      const box = place(at.x[i], at.y[i], Math.ceil(ctx.measureText(text).width), 16, 10);
      if (!box) continue;
      named++;
      write(text, box, TEXT, 0.85);
    }
  }

  return { labels, work, wayBack: null };
}
