/**
 * Draws one frame of the map. Only what is on screen is drawn.
 *
 * Time runs from left to right in cards, one for each day (or week, month, year),
 * with the same dates and faces as the cards in the list. Every branch runs through
 * them in its own row and ends at its name, at the right edge. What shows of a commit
 * depends on the room there is: from far away only how many there were, then a dot,
 * then whoever made it, then the message.
 */
import type { Look } from '../../core/settings';
import type { Check, Stash } from '../../core/types';
import { Ground } from '../list/backdrop';
import type { Unit } from '../list/groups';
import { drawCard, drawCheck, drawCommit, drawDot, drawPerson, drawRing, fit, roundRect, withAlphaAny } from '../paint';
import { plural } from '../ui/format';
import type { Camera } from './camera';
import type { Model } from './model';
import { isFinished, type MapRows } from './rows';
import { blend, inkOn, quietInk, quietLine, withAlpha, type Theme } from './theme';
import { OVER, beadCards, cardNames, firstAfter, overName, pause, stretches, unitAt, type Stretch, type TimeAxis } from './time';

/** The month on top, and the heading of the cards below it. */
export const STRIP_H = 26;
export const HEAD_H = STRIP_H + 40;
/** Between two cards. */
const GAP = 4;
/** Space after the newest commit, and more when there is work that isn't committed. */
export const NOW_W = 18;
export const WORK_W = 44;

/** From how many pixels per step there is room for dots, for faces and for messages. */
const DOTS_AT = 5;
const FACES_AT = 21;
const MESSAGES_AT = 84;
/** Radius of a face, as in the list. */
const R = 10;
/** Between two lines of a message. */
const LINE = 13;
/** What belongs to a branch is mostly below its line: messages, tags, and how far it is from main. */
export const BELOW = 7;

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

export interface MapState {
  focus: number;
  selected: number;
  /** Second commit of a comparison, or -1. */
  compare: number;
  /** Branches that aren't on the map. */
  hidden: Set<number>;
  dimMerged: boolean;
  uncommitted: number;
  /** When filtering: 1 for commits that match, and for branches with one of those. */
  authorMask: Uint8Array | null;
  chainMask: Uint8Array | null;
  /** 1 for commits that are new since the last visit. */
  fresh: Uint8Array | null;
  /** Open pull request number for each branch that has one. */
  pulls: Map<number, number>;
}

/** What gets a row: branches, or the people who committed. */
export interface Lanes {
  people: boolean;
  rows: MapRows;
  /** The row of a commit: its branch, or its author. */
  rowOf(commit: number): number;
  /** The commits in each row, oldest first. */
  commits: number[][];
}

export interface Frame {
  W: number;
  H: number;
  /** Where the names start. */
  edge: number;
  cam: Camera;
  /** Extra space above the rows, when there are only a few. */
  lift: number;
  theme: Theme;
  model: Model;
  axis: TimeAxis;
  lanes: Lanes;
  state: MapState;
  look: Look;
  /** What the tests said, per commit hash. */
  checks: Map<string, Check | null>;
  /** What was put aside, by the commit it was made on. */
  stashes: Map<number, Stash[]>;
  hover: { row: number; commit: number; card: number };
  photo(commit: number): HTMLImageElement | null;
  personKey(name: string, email: string): string;
}

/** Commits of one row and one card, so close together that they are one mark. */
export interface Bead {
  row: number;
  card: Stretch;
  commits: number[];
  x: number;
  y: number;
  r: number;
}

export interface Hits {
  unit: Unit;
  /** Names of finished branches. The others have theirs at the edge. */
  labels: LabelHit[];
  /** Tags and other branches, below their commit. */
  tags: { box: Rect; commit: number; names: string[] }[];
  beads: Bead[];
  /** The mark for changes that aren't committed. */
  work: Rect | null;
}

type Measure = Pick<CanvasRenderingContext2D, 'measureText'>;

/** Breaks a commit message over a few short lines. The last one ends in "…" when there is more. */
export function wrap(ctx: Measure, text: string, width: number, lines: number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest && out.length < lines) {
    if (out.length === lines - 1 || ctx.measureText(rest).width <= width) {
      out.push(fit(ctx, rest, width).replace(/ …$/, '…'));
      break;
    }
    const words = rest.split(' ');
    let line = words[0];
    let n = 1;
    while (n < words.length && ctx.measureText(`${line} ${words[n]}`).width <= width) line += ` ${words[n++]}`;
    out.push(fit(ctx, line, width));
    rest = words.slice(n).join(' ');
  }
  return out;
}

/** Full versions are landmarks: "v1.2.0". "v1.2.0-beta.3" matters less. */
export const isRelease = (tag: string) => /^\D*\d+(\.\d+)*$/.test(tag);

/** The commits of one row, per card they are in. */
export function perCard(list: number[], pos: Float64Array, cards: Stretch[]): { card: Stretch; commits: number[] }[] {
  const out: { card: Stretch; commits: number[] }[] = [];
  for (const i of list) {
    let at = out[out.length - 1];
    if (!at || pos[i] > at.card.x1) out.push((at = { card: cards[firstAfter(cards, pos[i])], commits: [] }));
    at.commits.push(i);
  }
  return out;
}

interface Face {
  name: string;
  email: string;
  /** One of their commits, to find their photo. */
  commit: number;
  count: number;
}

export class Painter {
  private readonly faces = new WeakMap<Stretch, Face[]>();
  /** For the cards in use now. */
  private marks: { cards: Stretch[]; rows: Map<number[], ReturnType<typeof perCard>> } = { cards: [], rows: new Map() };

  constructor(private readonly ctx: CanvasRenderingContext2D) {}

  /** Draws everything. `background` is the light behind it, for the stylesheet. */
  draw(f: Frame): { hits: Hits; background: string } {
    const { ctx } = this;
    const { W, H, edge, axis, cam, theme: t } = f;
    const { colors, data } = f.model;
    const { focus } = f.state;
    const here = data.commits[data.head]?.chain ?? Math.max(0, data.chains.findIndex((c) => c.isMain));
    const ground = new Ground(t, { color: colors[focus >= 0 ? focus : here] ?? '#808080', x: edge * 0.3, width: W, glow: f.look.glow });
    const hits: Hits = { unit: unitAt(axis, cam.col), labels: [], tags: [], beads: [], work: null };
    ctx.clearRect(0, 0, W, H);
    if (!axis.days.length) return { hits, background: ground.css };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const p = new Pass(ctx, f, ground, hits, this);

    p.cards();
    p.inside(W, () => {
      p.bands();
      p.lines();
    });
    p.inside(edge, () => {
      p.work();
      p.commits();
      p.names();
      p.messages(p.flags());
    });
    p.headings();

    return { hits, background: ground.css };
  }

  /** Who committed in a card, most first. */
  facesOf(s: Stretch, f: Frame): Face[] {
    const hit = this.faces.get(s);
    if (hit) return hit;
    const { commits } = f.model.data;
    const found = new Map<string, Face>();
    for (let i = s.first; i <= s.last; i++) {
      if (Number.isNaN(f.axis.pos[i])) continue;
      const { author: name, email } = commits[i];
      const key = f.personKey(name, email);
      const p = found.get(key);
      if (p) p.count++;
      else found.set(key, { name, email, commit: i, count: 1 });
    }
    const list = [...found.values()].sort((a, b) => b.count - a.count);
    this.faces.set(s, list);
    return list;
  }

  marksOf(list: number[], f: Frame, cards: Stretch[]): ReturnType<typeof perCard> {
    if (this.marks.cards !== cards) this.marks = { cards, rows: new Map() };
    let hit = this.marks.rows.get(list);
    if (!hit) this.marks.rows.set(list, (hit = perCard(list, f.axis.pos, cards)));
    return hit;
  }

  /** Forgets what it counted, when other commits show. */
  reset(): void {
    this.marks = { cards: [], rows: new Map() };
  }
}

/** Draws the parts of one frame. */
class Pass {
  private readonly level: 'beads' | 'dots' | 'faces';
  /** All cards, also those off screen. */
  private readonly list: Stretch[];
  private readonly main: number;

  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private readonly f: Frame,
    private readonly ground: Ground,
    private readonly hits: Hits,
    private readonly painter: Painter,
  ) {
    const { col } = f.cam;
    this.level = col < DOTS_AT ? 'beads' : col < FACES_AT || !f.look.faces ? 'dots' : 'faces';
    this.list = stretches(f.axis, hits.unit);
    this.main = f.model.data.chains.findIndex((c) => c.isMain);
  }

  private x(pos: number): number {
    return pos * this.f.cam.col + this.f.cam.tx;
  }

  private xOf(commit: number): number {
    return this.x(this.f.axis.pos[commit]);
  }

  private y(row: number): number {
    return HEAD_H + this.f.lift + this.f.lanes.rows.y[row] - this.f.cam.top;
  }

  /** Draws below the dates, up to `right`. */
  inside(right: number, draw: () => void): void {
    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.rect(0, HEAD_H, right, this.f.H - HEAD_H);
    this.ctx.clip();
    draw();
    this.ctx.restore();
  }

  /** The cards on screen, with their edges and their place in the list. */
  private *visible(list = this.list): Generator<[s: Stretch, x0: number, x1: number, at: number]> {
    const { cam, edge } = this.f;
    for (let k = firstAfter(list, -cam.tx / cam.col); k < list.length; k++) {
      const x0 = this.x(list[k].x0);
      if (x0 > edge) return;
      yield [list[k], x0 + GAP / 2, this.x(list[k].x1) - GAP / 2, k];
    }
  }

  // --- What stands out, and what steps back -------------------------------------------

  private strong(row: number): boolean {
    const { state: s, hover, lanes } = this.f;
    return row === hover.row || (!lanes.people && row === s.focus) || (s.selected >= 0 && lanes.rowOf(s.selected) === row);
  }

  private finished(chain: number): boolean {
    return isFinished(this.f.model.states[chain]);
  }

  /** A finished branch is mostly grey, as in the list. */
  private color(chain: number): string {
    const { model, state, theme, lanes } = this.f;
    const c = model.colors[chain];
    return state.dimMerged && !lanes.people && this.finished(chain) && !this.strong(chain) ? quietLine(c, theme) : c;
  }

  private alpha(chain: number): number {
    const { state: s, lanes, hover } = this.f;
    let a = 1;
    if (s.focus >= 0 && chain !== s.focus) a = chain === this.main ? 0.45 : !lanes.people && chain === hover.row ? 0.6 : 0.16;
    else if (s.dimMerged && !lanes.people && this.finished(chain) && !this.strong(chain)) a = 0.75;
    if (s.chainMask && !s.chainMask[chain]) a *= 0.35;
    return a;
  }

  private commitAlpha(i: number): number {
    const { model, state: s } = this.f;
    const a = this.alpha(model.data.commits[i].chain);
    return s.authorMask && !s.authorMask[i] ? Math.min(a, 0.22) : a;
  }

  // --- Behind the history ------------------------------------------------------------------

  cards(): void {
    const { ctx, f } = this;
    const { theme: t, H, W, edge, hover } = f;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, edge - GAP, H);
    ctx.clip();
    for (const [, x0, x1, at] of this.visible()) drawCard(ctx, t, x0, STRIP_H, Math.max(2, x1 - x0), H - STRIP_H, at === hover.card ? 1.6 : 1);
    ctx.restore();
    // The names have a card too.
    drawCard(ctx, t, edge, STRIP_H, W - edge - 8, H - STRIP_H);
  }

  /** The row under the mouse, the one you chose, and the one you are on. */
  bands(): void {
    const { ctx, f } = this;
    const { W, edge, theme: t, lanes, model, state: s, hover } = f;
    const h = Math.min(44, lanes.rows.rowH - 4);
    const head = model.data.commits[model.data.head]?.chain ?? -1;
    ctx.globalAlpha = 1;
    for (const row of lanes.rows.named) {
      const y = this.y(row) + (lanes.people ? 0 : BELOW) - h / 2;
      if (y > f.H || y + h < HEAD_H) continue;
      const c = lanes.people ? t.fg : model.colors[row];
      if (!lanes.people && row === head) {
        // The same light as on the row of HEAD in the list.
        const light = ctx.createLinearGradient(edge, 0, W - 12, 0);
        light.addColorStop(0, withAlphaAny(c, t.dark ? 0.18 : 0.12));
        light.addColorStop(1, withAlphaAny(c, 0));
        ctx.fillStyle = light;
        roundRect(ctx, edge + 4, y, W - edge - 16, h, 6);
        ctx.fill();
      }
      const chosen = !lanes.people && row === s.focus;
      const strength = chosen ? (t.dark ? 0.16 : 0.12) : row === hover.row ? (t.dark ? 0.08 : 0.06) : 0;
      if (!strength) continue;
      ctx.fillStyle = withAlphaAny(c, lanes.people ? strength / 2 : strength);
      roundRect(ctx, 4, y, W - 16, h, 6);
      ctx.fill();
      if (!chosen && !t.plain) continue;
      ctx.lineWidth = 1;
      ctx.strokeStyle = withAlphaAny(c, t.plain ? 0.9 : 0.5);
      roundRect(ctx, 4.5, y + 0.5, W - 17, h - 1, 6);
      ctx.stroke();
    }
  }

  // --- Lines ------------------------------------------------------------------------------------

  private get bend(): number {
    return Math.max(1.5, Math.min(R, this.f.cam.col * 0.42));
  }

  /** From the commit at (x, y1) round two corners into the row of y2, right after it. */
  private rise(ctx: CanvasRenderingContext2D, x: number, y1: number, y2: number): void {
    const r = this.bend;
    const ry = Math.min(R, Math.abs(y2 - y1) / 2) * Math.sign(y2 - y1);
    ctx.moveTo(x, y1);
    ctx.quadraticCurveTo(x + r, y1, x + r, y1 + ry);
    ctx.lineTo(x + r, y2 - ry);
    ctx.quadraticCurveTo(x + r, y2, x + 2 * r, y2);
  }

  /** The mirror image: along the row of y1, then into the commit at (x, y2). */
  private land(ctx: CanvasRenderingContext2D, y1: number, x: number, y2: number): void {
    const r = this.bend;
    const ry = Math.min(R, Math.abs(y2 - y1) / 2) * Math.sign(y2 - y1);
    ctx.lineTo(x - 2 * r, y1);
    ctx.quadraticCurveTo(x - r, y1, x - r, y1 + ry);
    ctx.lineTo(x - r, y2 - ry);
    ctx.quadraticCurveTo(x - r, y2, x, y2);
  }

  private onMap(commit: number): boolean {
    const { axis, lanes } = this.f;
    return commit >= 0 && !Number.isNaN(axis.pos[commit]) && !Number.isNaN(lanes.rows.y[lanes.rowOf(commit)]);
  }

  /** The first and last x of a branch, without the line to its name. */
  private span(chain: number): [number, number] {
    const { ends, data } = this.f.model;
    const ch = data.chains[chain];
    const x0 = this.onMap(ends.from[chain]) ? this.xOf(ends.from[chain]) : this.xOf(ch.first);
    const x1 = this.finished(chain) && this.onMap(ends.into[chain]) ? this.xOf(ends.into[chain]) : this.xOf(ch.tip);
    return [x0, x1];
  }

  /**
   * One branch: out of the commit it started from, along its row, and into the merge that ended it.
   * `leg` is how strong the way to its row is.
   */
  private trace(ctx: CanvasRenderingContext2D, chain: number, leg: number): void {
    const { ends, data } = this.f.model;
    const from = ends.from[chain];
    const into = this.finished(chain) ? ends.into[chain] : -1;
    const y = this.y(chain);
    ctx.beginPath();
    if (this.onMap(from)) {
      const x = this.xOf(from);
      if (leg > 0) this.rise(ctx, x, this.y(data.commits[from].chain), y);
      if (leg < 1) {
        const { globalAlpha } = ctx;
        ctx.globalAlpha = globalAlpha * leg;
        if (leg > 0) ctx.stroke();
        ctx.globalAlpha = globalAlpha;
        ctx.beginPath();
        ctx.moveTo(x + this.bend * 2, y);
      }
    } else ctx.moveTo(this.xOf(data.chains[chain].first), y);
    if (this.onMap(into)) this.land(ctx, y, this.xOf(into), this.y(data.commits[into].chain));
    else ctx.lineTo(this.xOf(data.chains[chain].tip), y);
    ctx.stroke();
  }

  /** A hundred quiet branches would draw a curtain over the map, so theirs are faint, or gone while their row is out of view. */
  private leg(chain: number): number {
    if (this.strong(chain) || this.finished(chain)) return 1;
    if (this.y(chain) > this.f.H + 20) return 0;
    return this.f.model.states[chain] === 'quiet' ? 0.22 : 1;
  }

  /** The branches on screen. The ones that matter most come last, so they lie on top. */
  private order(): number[] {
    const { model, lanes, edge, H } = this.f;
    const base = this.main >= 0 && this.onMap(model.data.chains[this.main].tip) ? this.y(this.main) : HEAD_H;
    const depth = (i: number) => (i === this.main ? 3e6 : this.strong(i) ? 2e6 : this.finished(i) ? 0 : 1e6) - Math.abs(this.y(i) - base);
    return model.data.chains
      .map((_, i) => i)
      .filter((i) => {
        if (Number.isNaN(lanes.rows.y[i])) return false;
        const y = this.y(i);
        const [x0, x1] = this.span(i);
        // From far away, a branch of an hour is less than its own corners.
        if (this.level === 'beads' && this.finished(i) && !this.strong(i) && x1 - x0 < this.bend * 4 + 2) return false;
        if ((y < HEAD_H - 20 && base < HEAD_H - 20) || (y > H + 20 && base > H + 20)) return false;
        // Open branches go on to their name.
        return x0 < edge && (x1 > 0 || !this.finished(i));
      })
      .sort((a, b) => depth(a) - depth(b));
  }

  lines(): void {
    if (this.f.lanes.people) return this.threads();
    const { ctx, f } = this;
    const { model, edge, state: s } = f;
    const { chains, commits, head } = model.data;
    const thin = this.level === 'beads' ? 0.8 : 1;
    const working = s.uncommitted > 0 && head >= 0 ? commits[head].chain : -1;
    const order = this.order();
    for (const i of order) for (const k of model.extra[i]) this.link(k, i);
    for (const i of order) {
      const { isMain, isHead, tip } = chains[i];
      const strong = this.strong(i);
      const done = this.finished(i);
      ctx.strokeStyle = this.color(i);
      if (!done) {
        // From the newest commit to the name.
        ctx.globalAlpha = this.alpha(i) * (isHead || strong ? 0.7 : 0.3);
        ctx.lineWidth = 1;
        if (i === working) ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(Math.max(0, Math.min(edge, this.xOf(tip))), this.y(i));
        ctx.lineTo(edge + 9, this.y(i));
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.globalAlpha = this.alpha(i);
      ctx.lineWidth = (isMain ? 3 : done ? 1.4 : 2) * thin + (strong && !isMain ? 0.8 : 0);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, edge, f.H);
      ctx.clip();
      this.trace(ctx, i, this.leg(i));
      ctx.restore();
    }
  }

  /** A merge on the way: the branch goes on after it. Main going into a branch says least of all. */
  private link(k: number, i: number): void {
    const { ctx, f } = this;
    const { commits, chains, edges } = f.model.data;
    const e = edges[k];
    const other = commits[e.c].chain;
    if (!this.onMap(e.p) || !this.onMap(e.c)) return;
    const lit = this.strong(other) || (this.strong(i) && i !== this.main);
    if ((i === this.main || this.level === 'beads') && !lit) return;
    const x = this.xOf(e.c);
    const y = this.y(commits[e.p].chain);
    const start = Math.max(this.xOf(e.p), Math.min(x - 2 * this.bend, this.xOf(chains[i].tip)));
    if (x < 0 || start > f.edge) return;
    ctx.globalAlpha = Math.min(this.alpha(i), this.alpha(other)) * (lit ? 0.9 : 0.45);
    ctx.strokeStyle = this.color(i);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(start, y);
    this.land(ctx, y, x, this.y(other));
    ctx.stroke();
  }

  /** With people: a thread from someone's first commit to their name. */
  private threads(): void {
    const { ctx, f } = this;
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2;
    f.lanes.commits.forEach((list, row) => {
      const y = this.y(row);
      if (!list.length || y < HEAD_H - 20 || y > f.H + 20) return;
      ctx.strokeStyle = withAlphaAny(f.theme.fg, this.strong(row) ? 0.36 : 0.16);
      ctx.beginPath();
      ctx.moveTo(Math.max(0, Math.min(f.edge, this.xOf(list[0]))), y);
      ctx.lineTo(f.edge + 9, y);
      ctx.stroke();
    });
  }

  // --- Commits -----------------------------------------------------------------------------------

  /** The part of a row's commits that is on screen. */
  private range(list: number[]): [number, number] {
    const { axis, cam, edge } = this.f;
    const find = (x: number) => {
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (axis.pos[list[mid]] < x) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    return [find((-R - 4 - cam.tx) / cam.col), find((edge + R + 4 - cam.tx) / cam.col)];
  }

  /** Rows with commits. The ones you point at come last, on top. */
  private rowsOnScreen(): number[] {
    const { lanes, H } = this.f;
    const out: number[] = [];
    lanes.commits.forEach((list, row) => {
      const y = this.y(row);
      if (list.length && y > HEAD_H - 16 && y < H + 16) out.push(row);
    });
    return out.sort((a, b) => Number(this.strong(a)) - Number(this.strong(b)));
  }

  private radius(i: number): number {
    const { cam, model, lanes } = this.f;
    const { chain, parents } = model.data.commits[i];
    const merge = parents.length > 1;
    const upTo = (most: number, part: number) => Math.max(1.8, Math.min(most, cam.col * part));
    if (lanes.people) return upTo(merge ? 4 : 7, 0.3);
    if (this.finished(chain)) return upTo(3.4, 0.24);
    if (this.level === 'faces') return upTo(R, 0.36) / (merge ? 2 : 1);
    return merge ? upTo(3.6, 0.26) : upTo(6, 0.3);
  }

  private disc(x: number, y: number, r: number, color: string): void {
    this.ctx.beginPath();
    this.ctx.arc(x, y, r, 0, Math.PI * 2);
    this.ctx.fillStyle = color;
    this.ctx.fill();
  }

  /** New since your last visit. */
  private spark(x: number, y: number, r: number): void {
    if (r < 6) {
      // Around a small one, or nothing would be left of it.
      this.ctx.beginPath();
      this.ctx.arc(x, y, r + 2, 0, Math.PI * 2);
      this.ctx.lineWidth = 1.6;
      this.ctx.strokeStyle = this.f.theme.accent;
      this.ctx.stroke();
      return;
    }
    this.disc(x + r * 0.75, y - r * 0.75, 5, this.ground.card(x, y));
    this.disc(x + r * 0.75, y - r * 0.75, 3.5, this.f.theme.accent);
  }

  commits(): void {
    if (this.level === 'beads') return this.beads();
    const { ctx, f } = this;
    const { model, lanes, state: s, theme: t } = f;
    const { commits, head } = model.data;
    for (const row of this.rowsOnScreen()) {
      const list = lanes.commits[row];
      const [a, b] = this.range(list);
      const y = this.y(row);
      for (let k = a; k < b; k++) {
        const i = list[k];
        const c = commits[i];
        const x = this.xOf(i);
        const alpha = this.commitAlpha(i);
        const ground = this.ground.card(x, y);
        const color = blend(this.color(c.chain), ground, alpha);
        const merge = c.parents.length > 1;
        const r = this.radius(i);
        ctx.globalAlpha = 1;
        if (this.level === 'faces' && !merge && !lanes.people && !this.finished(c.chain)) {
          drawCommit(ctx, t.font, { x, y, r, color, ground, alpha, author: c.author, photo: f.photo(i), merge, head: i === head });
        } else drawDot(ctx, x, y, r, color, ground, i === head);
        ctx.globalAlpha = 1;
        if (s.fresh?.[i]) this.spark(x, y, r);
        // Only on the newest commit of a branch, where it matters.
        const check = !lanes.people && r >= 5 && model.data.chains[c.chain].tip === i && !this.finished(c.chain) && f.checks.get(c.hash);
        if (check && alpha > 0.5) {
          const [cx, cy] = [x + r * 0.8, y + r * 0.8];
          this.disc(cx, cy, 6, ground);
          drawCheck(ctx, t, cx, cy, 3.2, check);
        }
        if (i === s.selected || i === s.compare) drawRing(ctx, t, x, y, r, i === s.compare);
        else if (i === f.hover.commit) {
          ctx.beginPath();
          ctx.arc(x, y, r + 2.5, 0, Math.PI * 2);
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = withAlphaAny(t.fg, 0.6);
          ctx.stroke();
        }
      }
    }
  }

  /** From far away: a mark per card, bigger the more commits there are. */
  private beads(): void {
    const { ctx, f, hits } = this;
    const { model, lanes, state: s, theme: t, axis, edge } = f;
    const { head } = model.data;
    ctx.globalAlpha = 1;
    const cards = beadCards(axis, hits.unit, f.cam.col);
    const gap = cards === this.list ? GAP : 0.5;
    for (const row of this.rowsOnScreen()) {
      // The arches are close together, so theirs stay out of the way.
      if (!lanes.people && this.finished(row)) continue;
      const y = this.y(row);
      const alpha = lanes.people ? 1 : this.alpha(row);
      for (const { card, commits } of this.painter.marksOf(lanes.commits[row], f, cards)) {
        const x0 = this.x(card.x0) + gap;
        const x1 = this.x(card.x1) - gap;
        if (x1 < 0) continue;
        if (x0 > edge) break;
        const n = s.authorMask ? commits.reduce((sum, i) => sum + s.authorMask![i], 0) : commits.length;
        const r = Math.max(2.5, Math.min(14, (x1 - x0) / 2, 2.6 + 1.8 * Math.sqrt(n)));
        const middle = commits.reduce((sum, i) => sum + axis.pos[i], 0) / commits.length;
        // Always inside its own card, so two never touch.
        const x = Math.max(x0 + r, Math.min(x1 - r, this.x(middle)));
        const ground = this.ground.card(x, y);
        const ink = lanes.people ? blend(t.fg, ground, 0.62) : this.color(row);
        const color = blend(ink, ground, n ? alpha : Math.min(alpha, 0.25));
        const hovered = f.hover.commit >= 0 && commits.includes(f.hover.commit);
        if (!lanes.people && commits.includes(head)) this.disc(x, y, r + 4, withAlpha(color, 0.35));
        else this.disc(x, y, r + 1.5, ground);
        this.disc(x, y, r, color);
        if (r >= 8 && n > 1) {
          ctx.font = `700 ${n > 99 ? 9 : 10}px ${t.font}`;
          ctx.fillStyle = inkOn(color);
          ctx.textAlign = 'center';
          ctx.fillText(String(n), x, y + 0.5);
          ctx.textAlign = 'left';
        }
        if (s.fresh && commits.some((i) => s.fresh![i])) this.spark(x, y, r);
        const chosen = commits.includes(s.selected);
        if (chosen || commits.includes(s.compare)) drawRing(ctx, t, x, y, r, !chosen);
        else if (hovered) drawRing(ctx, t, x, y, r, false);
        hits.beads.push({ row, card, commits, x, y, r });
      }
    }
  }

  /** Work that isn't committed: a dashed ring at the end, like the one on top of the list. */
  work(): void {
    const { ctx, f, hits } = this;
    const { model, state: s, lanes, theme: t, axis } = f;
    const { head, commits } = model.data;
    if (s.uncommitted <= 0 || lanes.people || !this.onMap(head)) return;
    const x = this.x(axis.length) + WORK_W / 2;
    const y = this.y(commits[head].chain);
    if (x > f.edge || x < 0) return;
    ctx.globalAlpha = 1;
    this.disc(x, y, R + 1, this.ground.behind(x, y));
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = model.colors[commits[head].chain];
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = `700 ${s.uncommitted > 99 ? 8 : 10}px ${t.font}`;
    ctx.fillStyle = t.fg;
    ctx.textAlign = 'center';
    ctx.fillText(s.uncommitted > 99 ? '99+' : String(s.uncommitted), x, y + 0.5);
    ctx.textAlign = 'left';
    hits.work = { x: x - 14, y: y - 14, w: 28, h: 28 };
  }

  // --- Words -------------------------------------------------------------------------------------

  private halo(text: string, x: number, y: number, ink: string): void {
    const { ctx } = this;
    ctx.lineWidth = 4;
    ctx.strokeStyle = this.ground.card(x, y);
    ctx.strokeText(text, x, y);
    ctx.fillStyle = ink;
    ctx.fillText(text, x, y);
  }

  /** The names of finished branches, on their arch. */
  names(): void {
    const { ctx, f, hits } = this;
    const { model, lanes, theme: t } = f;
    if (lanes.people) return;
    model.data.chains.forEach((ch, i) => {
      if (!this.finished(i) || Number.isNaN(lanes.rows.y[i])) return;
      const y = this.y(i) - 9;
      if (y < HEAD_H - 10 || y > f.H) return;
      const [a, b] = this.span(i);
      const bend = this.bend * 2;
      // It stays in view for as long as its arch does.
      const x = Math.max(8, a + bend);
      const room = Math.min(b - bend, f.edge - 8) - x;
      if (room < 34) return;
      const strong = this.strong(i);
      ctx.font = `${strong ? 600 : 400} 11px ${t.font}`;
      const text = fit(ctx, ch.name, room);
      if (text !== ch.name && text.length < 6) return;
      ctx.globalAlpha = this.alpha(i) < 0.5 ? 0.35 : 1;
      this.halo(text, x, y, strong ? t.fg : quietInk(t));
      hits.labels.push({ box: { x: x - 3, y: y - 8, w: ctx.measureText(text).width + 6, h: 16 }, chain: i });
    });
  }

  /** Tags, and branches that point to a commit of another one. Gives where each ends, so the message goes below it. */
  flags(): Map<number, number> {
    const { ctx, f, hits } = this;
    const { model, lanes, state: s, theme: t } = f;
    const { chains, commits } = model.data;
    const below = new Map<number, number>();
    if (lanes.people) return below;
    const all: { commit: number; names: string[]; tag: boolean; release: boolean }[] = [];
    for (const commit of new Set([...model.refsAt.keys(), ...f.stashes.keys()])) {
      const refs = model.refsAt.get(commit) ?? [];
      const { chain } = commits[commit];
      if (!this.onMap(commit) || this.finished(chain)) continue;
      const x = this.xOf(commit);
      const y = this.y(chain);
      if (x < -10 || x > f.edge || y < HEAD_H - 30 || y > f.H) continue;
      const own = chains[chain].name;
      const tags = refs.filter((r) => r.kind === 'tag').map((r) => r.name);
      const release = tags.some(isRelease);
      if (this.level === 'beads' && !release) continue;
      const others = refs.filter((r) => r.kind !== 'tag' && r.name !== own && !(commit === chains[chain].tip && r.name.replace(/^[^/]+\//, '') === own)).map((r) => r.name);
      const stashes = f.stashes.get(commit)?.length ?? 0;
      if (stashes) others.push(plural(stashes, 'stash', 'stashes'));
      const names = [...tags.sort((a, b) => Number(isRelease(b)) - Number(isRelease(a))), ...others];
      if (names.length) all.push({ commit, names, tag: tags.length > 0, release });
    }
    // When there isn't room for all of them: full versions first, then the newest.
    all.sort((a, b) => Number(b.release) - Number(a.release) || b.commit - a.commit);
    const work = hits.work;
    for (const { commit, names, tag } of all) {
      const { chain } = commits[commit];
      ctx.font = `600 10.5px ${t.font}`;
      const mark = tag ? 12 : 0;
      const text = fit(ctx, names[0], 150) + (names.length > 1 ? ` +${names.length - 1}` : '');
      const w = ctx.measureText(text).width + 14 + mark;
      // One at the right edge moves over, so you can read all of it.
      const box = { x: Math.round(Math.min(this.xOf(commit) - 7, f.edge - w - 6)), y: Math.round(this.y(chain) + (this.level === 'faces' ? R : 7) + 5), w, h: 17 };
      const covers = (o: Rect) => box.x - 4 < o.x + o.w && box.x + box.w + 4 > o.x && box.y < o.y + o.h && box.y + box.h > o.y;
      if (hits.tags.some((o) => covers(o.box)) || (work && covers(work))) continue;
      hits.tags.push({ box, commit, names });
      below.set(commit, box.y + box.h);
      const c = this.color(chain);
      ctx.globalAlpha = this.commitAlpha(commit) < 0.5 ? 0.35 : 1;
      roundRect(ctx, box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1, 5);
      ctx.fillStyle = this.ground.card(box.x, box.y);
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = commit === s.selected ? t.fg : withAlpha(c, 0.65);
      ctx.stroke();
      if (tag) {
        ctx.fillStyle = c;
        ctx.fillText('◆', box.x + 7, box.y + 9);
      }
      ctx.fillStyle = t.fg;
      ctx.fillText(text, box.x + 7 + mark, box.y + 9);
    }
    return below;
  }

  /** What each commit says, once there is room. */
  messages(below: Map<number, number>): void {
    const { ctx, f } = this;
    const { model, lanes, state: s, theme: t, cam } = f;
    const { commits } = model.data;
    if (cam.col < MESSAGES_AT) return;
    ctx.font = `11px ${t.font}`;
    for (const row of this.rowsOnScreen()) {
      if (!lanes.people && this.finished(row)) continue;
      const list = lanes.commits[row];
      const [a, b] = this.range(list);
      const y = this.y(row);
      const end = y + lanes.rows.rowH - R - 1;
      for (let k = a; k < b; k++) {
        const i = list[k];
        if (this.commitAlpha(i) < 0.3) continue;
        const top = below.get(i) ?? y + R + 2;
        const lines = Math.min(3, Math.floor((end - top) / LINE));
        if (lines < 1) continue;
        const x = this.xOf(i) - 7;
        // Up to the next message in this row, which may be days away.
        const next = Math.min(f.edge, k + 1 < list.length ? this.xOf(list[k + 1]) - 7 : Infinity);
        ctx.globalAlpha = this.commitAlpha(i) < 0.5 ? 0.45 : 1;
        const ink = i === s.selected || i === f.hover.commit ? t.fg : commits[i].parents.length > 1 ? t.muted : quietInk(t);
        wrap(ctx, commits[i].subject, Math.min(210, next - x - 10), lines).forEach((line, n) => this.halo(line, x, top + LINE / 2 + 1 + n * LINE, ink));
      }
    }
  }

  // --- Dates --------------------------------------------------------------------------------------

  headings(): void {
    const { ctx, f, hits } = this;
    const { theme: t, edge, cam, axis } = f;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, edge - GAP, HEAD_H + 1);
    ctx.clip();
    ctx.globalAlpha = 1;

    const over = OVER[hits.unit];
    const strip = STRIP_H / 2 + 1;
    ctx.font = `600 12px ${t.font}`;
    ctx.fillStyle = t.fg;
    if (over) {
      // From right to left, so the newest one always has its place.
      let free = edge;
      for (const [s, x0, x1] of [...this.visible(stretches(axis, over))].reverse()) {
        const text = overName(s.time, over);
        const w = ctx.measureText(text).width;
        // A date stays in view for as long as any of its cards do.
        const x = Math.max(x0 + 10, Math.min(12, x1 - w - 10));
        if (x + w > free) continue;
        ctx.fillText(text, x, strip);
        free = x - 16;
      }
    } else {
      const count = axis.days.reduce((n, d) => n + d.count, 0);
      ctx.fillText(`${plural(count, 'commit')} since ${overName(axis.days[0].since, 'month')}`, 12, strip);
    }

    let before: { time: number; x1: number } | null = null;
    for (const [s, x0, x1, at] of this.visible()) {
      const prev: { time: number; x1: number } | null = before ?? (at ? { time: this.list[at - 1].time, x1: this.x(this.list[at - 1].x1) } : null);
      if (prev) this.nothing(prev.time, s.since, prev.x1, x0);
      this.heading(s, x0, x1);
      before = { time: s.time, x1 };
    }
    // Rows slide under the dates.
    if (cam.top > 0) {
      ctx.fillStyle = withAlphaAny(t.fg, 0.14);
      for (const [, x0, x1] of this.visible()) ctx.fillRect(x0 + 1, HEAD_H - 1, x1 - x0 - 2, 1);
    }
    ctx.restore();
  }

  /** How long nothing happened, in the space between two cards. */
  private nothing(from: number, to: number, x0: number, x1: number): void {
    const { ctx } = this;
    ctx.font = `11px ${this.f.theme.font}`;
    const text = [pause(from, to, false), pause(from, to, true)].find((p) => p && ctx.measureText(p).width + 6 < x1 - x0);
    if (!text) return;
    ctx.fillStyle = this.f.theme.muted;
    ctx.textAlign = 'center';
    ctx.fillText(text, (x0 + x1) / 2, STRIP_H + 14);
    ctx.textAlign = 'left';
  }

  /** The date, how many commits, and whose. */
  private heading(s: Stretch, x0: number, x1: number): void {
    const { ctx, f } = this;
    const { theme: t, edge } = f;
    const pad = x1 - x0 < 60 ? 6 : 10;
    const people = x1 - x0 > 128 ? this.painter.facesOf(s, f) : [];
    const faces = Math.min(x1 - x0 > 240 ? 5 : 3, people.length);
    const facesW = faces ? 18 + (faces - 1) * 14 : 0;
    const room = x1 - x0 - pad * 2 - (faces ? facesW + 8 : 0);
    /** The longest that fits, kept in view while its card slides out. */
    const write = (options: string[], y: number): number => {
      const text = options.find((o) => ctx.measureText(o).width <= room);
      if (!text) return 0;
      const w = ctx.measureText(text).width;
      const x = Math.max(x0 + pad, Math.min(12, x1 - w - pad));
      ctx.fillText(text, x, y);
      return x + w;
    };
    ctx.font = `600 12.5px ${t.font}`;
    ctx.fillStyle = t.fg;
    const end = write(cardNames(s.time, this.hits.unit), STRIP_H + 14);
    // Too narrow for a date: a number alone says nothing.
    if (!end) return;
    ctx.font = `11.5px ${t.font}`;
    ctx.fillStyle = t.muted;
    write([plural(s.count, 'commit'), s.count.toLocaleString('en')], STRIP_H + 29);
    const right = Math.min(x1, edge - GAP) - pad;
    if (right - facesW < end + 8) return;
    // Whoever did most is on the left, on top of the others.
    for (let k = faces - 1; k >= 0; k--) drawPerson(ctx, t, this.ground.card(right, STRIP_H + 21), people[k], f.photo(people[k].commit), right - facesW + 9 + k * 14, STRIP_H + 21);
  }
}
