/**
 * Owns the galaxy view: canvases, input, camera and frame loop. The Preact UI
 * drives it with the same methods and callbacks as the flat map.
 */
import type { Hue, Look } from '../../core/settings';
import { MathUtils, Vector3 } from 'three';
import { STEP, buildGalaxy, type Galaxy } from '../../core/galaxy';
import { pullTitle } from '../../core/pullStars';
import type { GraphData, PullCommit } from '../../core/types';
import { bestViewpoint } from '../../core/viewpoint';
import type { MapCallbacks, MapState } from '../map/controller';
import type { LabelHit, Rect } from '../map/render';
import { branchColor, readTheme } from '../map/theme';
import { relTime } from '../ui/format';
import { Card, GAP } from './card';
import { ARRIVE, Flight, type Pose } from './flight';
import { drawInk, type Projected } from './ink';
import { reach, type MoonSystem } from './moons';
import { Replay } from './replay';
import { GalaxyScene } from './scene';

/** How main looks when its commits are squashed pull requests. */
export interface PullLook {
  /** Pull request number per commit, 0 for none. */
  numbers: Int32Array;
  /** Size of the star (world units) and its colour, per commit. */
  size: Float32Array;
  color: string[];
  /** 1 for the commits that stay bright when one group is picked, or null. */
  shining: Uint8Array | null;
  /** The biggest pull requests first. */
  biggest: number[];
  /** The colour of most pull requests around a generation, for the clouds. */
  cloud(gen: number): string | null;
}

export interface GalaxyCallbacks extends MapCallbacks {
  /** How far away the camera is. */
  onStatus(text: string): void;
  /** A moon was clicked: open that commit on GitHub. */
  onOpenUrl(url: string): void;
  /** False while a menu or dialog is open, so flying keys do nothing. */
  canFly(): boolean;
  /** The person moved for the first time, so the controls hint can go. */
  onMoved(): void;
  /** The details window was parked somewhere, or follows its star again. */
  onPark(parked: boolean): void;
}

/** Physical keys, so flying works the same on every keyboard layout. */
const FLY_KEYS: Record<string, [ahead: number, side: number, rise: number]> = {
  KeyW: [1, 0, 0],
  KeyS: [-1, 0, 0],
  KeyD: [0, 1, 0],
  KeyA: [0, -1, 0],
  KeyE: [0, 0, 1],
  KeyQ: [0, 0, -1],
};
/** Time between frames when only stars twinkle. */
const IDLE_MS = 33;
/** Moons show around this many stars at most, up to this distance from the camera. */
const MOON_STARS = 14;
const MOON_DIST = 170;
/** The usual height of the camera above the disc when it visits a commit, and its limits. */
const HEIGHT = { usual: 0.9, low: 0.7, high: 1.15 };

export class GalaxyController {
  private canvas = document.createElement('canvas');
  private inkCanvas = document.createElement('canvas');
  private ctx = this.inkCanvas.getContext('2d')!;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private scene: GalaxyScene;
  private flight = new Flight();
  private data: GraphData | null = null;
  private galaxy: Galaxy | null = null;
  private pulls: PullLook | null = null;
  private pullCommits = new Map<number, PullCommit[]>();
  /** The stars that have moons now, to see when that changes. */
  private moonKey = '';
  /** A panel over the view that labels keep away from. */
  legend: HTMLElement | null = null;
  private colors: string[] = [];
  private at: Projected = { x: new Float32Array(0), y: new Float32Array(0), depth: new Float32Array(0) };
  private W = 1;
  private H = 1;
  private font = readTheme().font;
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
  private keys = new Set<string>();
  private boost = false;
  private drag: { x: number; y: number; moved: number; pan: boolean; button: number } | null = null;
  private hover = -1;
  private hoverChain = -1;
  private hoverSent = false;
  private labels: LabelHit[] = [];
  private work: Rect | null = null;
  private wayBack: Rect | null = null;
  readonly card: Card;
  /** Plays history from the first commit to now. */
  readonly replay = new Replay(
    () => (this.dirty = true),
    () => this.startFilm(),
  );
  /** The camera follows the replay, until you take over. */
  private film = false;
  /** For each number of commits: how far out the galaxy reached, and how far along the arm. */
  private grown = { radius: new Float32Array(0), turn: new Float32Array(0) };
  /** While part of history doesn't exist yet: the newest commit there is on each branch, or -1. */
  private tips: Int32Array | null = null;
  /**
   * The star the zoom holds on to. `held` means you chose it by travelling there;
   * otherwise it's the one closest to the mouse, picked again when the mouse moves.
   */
  private anchor: { index: number; held: boolean; x: number; y: number } | null = null;
  /** When the anchor's marker was last needed. */
  private pivotAt = -1e9;
  /** How far the view is moved to make room for the details window. */
  private shift = { x: 0, y: 0 };
  private visibleStars = 0;
  /** Distance from the camera to the closest commit. Sets the flying speed. */
  private clearance = Infinity;
  /** The commit closest to the point the camera looks at. */
  private nearest = { index: -1, dist: Infinity };
  private lastEye = new Vector3();
  private velocity = new Vector3();
  private lastFrame = 0;
  private lastStatus = '';
  private moved = false;
  private dirty = true;
  private raf = 0;
  private disposers: (() => void)[] = [];

  /** Throws when WebGL is not available. */
  constructor(private host: HTMLElement, private cb: GalaxyCallbacks) {
    this.scene = new GalaxyScene(this.canvas, this.dpr);
    this.canvas.className = 'galaxy-stars';
    this.inkCanvas.className = 'galaxy-ink';
    this.inkCanvas.setAttribute('role', 'img');
    this.inkCanvas.setAttribute('aria-label', 'The git history as a galaxy. The oldest commits are at the centre, the newest on the rim. The list view has the same commits as text.');
    host.append(this.canvas, this.inkCanvas);
    this.card = new Card(() => (this.dirty = true), cb.onPark);
    this.bindInput();
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(host);
    this.disposers.push(() => ro.disconnect());
    this.resize();
    const tick = (now: number) => {
      this.frame(now);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.disposers.forEach((d) => d());
    this.card.dispose();
    this.scene.dispose();
    this.canvas.remove();
    this.inkCanvas.remove();
  }

  // --- Data and state ---------------------------------------------------------------

  /**
   * Shows a repository. Starts at `pose`, or from outside with everything in view.
   * With 'stay', the camera carries on as if nothing happened, even in the middle of a trip.
   * `pulls`: main is made of pull requests; `setPulls` follows with how they look.
   */
  setGraph(data: GraphData, pose: Pose | 'stay' | null, pulls: boolean, palette: Look['palette'], picked: Record<string, Hue>): void {
    const held = pose === 'stay' && this.anchor && this.data ? { ...this.anchor, hash: this.data.commits[this.anchor.index].hash } : null;
    this.data = data;
    this.pulls = null;
    this.moonKey = '';
    this.galaxy = buildGalaxy(data, pulls);
    // Space is always dark, whatever the VS Code theme.
    this.colors = data.chains.map((c) => branchColor(c.name, c.isMain, true, palette, picked));
    const n = data.commits.length;
    this.at = { x: new Float32Array(n), y: new Float32Array(n), depth: new Float32Array(n) };
    this.hover = -1;
    this.hoverChain = -1;
    this.scene.build(data, this.galaxy, this.colors, pulls);
    this.measureGrowth(data, this.galaxy);
    this.film = false;
    this.replay.load(data);
    this.setLimits();
    const index = held ? data.commits.findIndex((c) => c.hash === held.hash) : -1;
    this.anchor = held && index >= 0 ? { index, held: held.held, x: held.x, y: held.y } : null;
    if (pose !== 'stay') {
      this.flight.stop();
      this.flight.set(pose ?? this.wholeView());
      this.flight.position(this.lastEye);
    }
    this.applyGlow(true);
  }

  /** Gives the pull requests on main their size and colour. */
  setPulls(look: PullLook): void {
    const d = this.data;
    if (!d || look.size.length !== d.commits.length) return;
    this.pulls = look;
    this.moonKey = '';
    this.scene.restyleStars((i) => (d.chains[d.commits[i].chain].isMain ? { size: Math.max(look.size[i], i === d.head ? 1.9 : 0), color: look.color[i] } : null));
    this.scene.restyleClouds(look.cloud);
    this.applyGlow();
  }

  /** The original commits of pull requests, by the index of the commit they became. */
  setPullCommits(commits: Map<number, PullCommit[]>): void {
    this.pullCommits = commits;
    this.moonKey = '';
    this.dirty = true;
  }

  private colorOf = (i: number): string => {
    const { chain } = this.data!.commits[i];
    return this.pulls && this.data!.chains[chain].isMain ? this.pulls.color[i] : this.colors[chain];
  };

  setState(s: Partial<MapState>): void {
    this.state = { ...this.state, ...s };
    this.applyGlow();
  }

  pose(): Pose {
    return this.flight.pose();
  }

  /** Brightness of a branch from filters and focus, before looking at the selection. */
  private baseGlow = (i: number): number => {
    const { focus, hidden, dimMerged, chainMask } = this.state;
    const ch = this.data!.chains[i];
    if (hidden.has(i)) return 0;
    const mask = chainMask && !chainMask[i] ? 0.3 : 1;
    if (focus >= 0) return (i === focus ? 1 : 0.13) * mask;
    return (dimMerged && ch.merged && !ch.isMain ? 0.5 : 1) * mask;
  };

  private chainGlow = (i: number): number => {
    const g = this.baseGlow(i);
    const { selected, compare, focus } = this.state;
    if (selected < 0 || focus >= 0) return g;
    // With a commit selected, other branches step back a little.
    const { commits } = this.data!;
    return i === commits[selected].chain || (compare >= 0 && i === commits[compare].chain) ? 1 : g * 0.6;
  };

  private applyGlow(instant = this.reducedMotion): void {
    this.dirty = true;
    const d = this.data;
    if (!d) return;
    const { authorMask, focus } = this.state;
    const hole = this.galaxy!.hole;
    const glow = {
      hole: hole < 0 ? 0 : this.baseGlow(d.commits[hole].chain) && Math.max(0.55, this.chainGlow(d.commits[hole].chain)),
      chain: this.chainGlow,
      commit: (i: number) => {
        let g = this.chainGlow(d.commits[i].chain);
        if (this.pulls && d.chains[d.commits[i].chain].isMain) {
          // Commits that came without a pull request (releases, mostly) stay in the background.
          if (!this.pulls.numbers[i] && i !== d.head) g *= 0.5;
          if (this.pulls.shining && !this.pulls.shining[i] && i !== this.state.selected) g = Math.min(0.1, g);
        }
        return authorMask && !authorMask[i] ? Math.min(0.16, g) : g;
      },
      pulse: focus >= 0 ? focus : d.head >= 0 ? d.commits[d.head].chain : -1,
    };
    this.scene.setGlow(glow, instant);
    this.scene.setFresh(this.state.fresh, this.state.selected);
  }

  private resize(): void {
    this.W = Math.max(1, this.host.clientWidth);
    this.H = Math.max(1, this.host.clientHeight);
    this.scene.resize(this.W, this.H);
    this.setLimits();
    this.inkCanvas.width = Math.round(this.W * this.dpr);
    this.inkCanvas.height = Math.round(this.H * this.dpr);
    // Resizing clears a canvas; draw right away so it doesn't blink.
    this.dirty = true;
    this.draw(performance.now());
  }

  // --- Views ----------------------------------------------------------------------------

  /** Distance from which a ball of this radius fills the view. */
  private distanceFor(radius: number): number {
    const half = Math.tan((this.scene.camera.fov * Math.PI) / 360) * Math.min(1, this.W / this.H);
    return radius / half;
  }

  /** Fixes the far end of the zoom, where the whole galaxy fits in the view. */
  private setLimits(): void {
    if (!this.galaxy) return;
    const r = this.galaxy.radius + 12;
    // The near side looks bigger, so aim a little below the disc to centre it.
    this.flight.home.set(0, -r * 0.21, 0);
    this.flight.maxDist = this.distanceFor(r) * 1.06;
    this.flight.bounds = r;
  }

  /** Turned so that HEAD is on the near side, unless told otherwise. */
  private wholeView(yaw = this.data!.head >= 0 ? this.galaxy!.outside(this.data!.head) : 0): Pose {
    const { home, maxDist } = this.flight;
    return { x: home.x, y: home.y, z: home.z, yaw, pitch: 0.82, dist: maxDist };
  }

  private travel(p: Pose): void {
    this.film = false;
    this.flight.travel(p, performance.now(), this.reducedMotion);
    this.dirty = true;
  }

  /** Remembers how big the galaxy was at every moment. */
  private measureGrowth(data: GraphData, galaxy: Galaxy): void {
    const n = data.commits.length;
    this.grown = { radius: new Float32Array(n), turn: new Float32Array(n) };
    let radius = 0;
    let turn = 0;
    data.commits.forEach((c, i) => {
      radius = Math.max(radius, Math.hypot(galaxy.positions[i * 3], galaxy.positions[i * 3 + 2]));
      turn = Math.max(turn, galaxy.angle(c.gen));
      this.grown.radius[i] = radius;
      this.grown.turn[i] = turn;
    });
  }

  /** The replay starts at the beginning. Without motion the camera stays where it is. */
  private startFilm(): void {
    this.film = !this.reducedMotion;
    this.anchor = null;
    this.emitHover(null);
    // The selected commit is about to disappear.
    this.cb.onSelect(-1);
    if (this.film) this.flight.stop();
  }

  /** Starts close to the black hole and moves back as the galaxy grows. Ends with all of it in view and HEAD in front. Returns true while it moves. */
  private followFilm(dt: number): boolean {
    const { count, total } = this.replay;
    const whole = this.wholeView();
    const done = Math.min(1, count / Math.max(1, total));
    const size = Math.min(1, (this.grown.radius[Math.min(total, Math.ceil(count)) - 1] + 45) / this.flight.bounds);
    const now = this.flight.pose();
    const ease = 1 - Math.exp(-dt * 1.7);
    const mix = (a: number, b: number) => a + (b - a) * ease;
    const yaw = whole.yaw - (1 - done) * 1.5;
    const turn = Math.atan2(Math.sin(yaw - now.yaw), Math.cos(yaw - now.yaw));
    this.flight.set({
      x: mix(now.x, 0),
      y: mix(now.y, whole.y * size),
      z: mix(now.z, 0),
      yaw: now.yaw + turn * ease,
      pitch: mix(now.pitch, 0.5 + 0.32 * done),
      dist: Math.exp(mix(Math.log(now.dist), Math.log(whole.dist * size))),
    });
    // After the last commit, the camera still glides to its place.
    const there = !this.replay.playing && Math.abs(turn) < 0.002 && Math.abs(now.dist / (whole.dist * size) - 1) < 0.002;
    if (there && !this.replay.past) this.film = false;
    return !there;
  }

  /** Hands the moment in history to everything that draws. */
  private applyPast(): void {
    const { replay, data } = this;
    const count = Math.min(replay.count, replay.total);
    // Also at the end, until the last star has flared up.
    if (!replay.active || !data || (count >= replay.total && replay.birth <= 0.002)) {
      this.tips = null;
      this.scene.setPast(null);
      return;
    }
    const at = Math.max(0, count - 1);
    const i = Math.floor(at);
    const { turn } = this.grown;
    const next = turn[Math.min(turn.length - 1, i + 1)];
    this.scene.setPast({ count, birth: replay.birth, turn: count >= replay.total ? 1e9 : turn[i] + (next - turn[i]) * (at - i) });
    if (this.tips?.length !== data.chains.length) this.tips = new Int32Array(data.chains.length);
    this.tips.fill(-1);
    for (let k = 0; k <= i; k++) this.tips[data.commits[k].chain] = k;
  }

  /** Whether a commit exists at the moment the replay shows. The black hole is always there. */
  private exists = (i: number): boolean => !this.replay.past || i <= this.replay.count - 1 || i === this.galaxy!.hole;

  /** Going to something that doesn't exist yet ends the replay. */
  private reveal(i: number): void {
    if (!this.exists(i)) this.replay.stop();
  }

  fitAll(): void {
    if (!this.galaxy) return;
    this.anchor = null;
    this.travel(this.wholeView(this.flight.yaw));
  }

  /** Zooms with the buttons or keys, around the star in focus. */
  zoom(f: number): void {
    this.zoomAround(1 / f, null);
  }

  private zoomAround(f: number, mouse: { x: number; y: number } | null): void {
    const p = this.galaxy?.positions;
    if (!p) return;
    const now = performance.now();
    const index = this.pickAnchor(f < 1, mouse);
    if (index < 0) return;
    this.pivotAt = now;
    this.flight.zoomBy(f, new Vector3().fromArray(p, index * 3), now, this.reducedMotion);
    this.noteMove();
  }

  /** Decides which star a zoom goes to. Keeps the same one for as long as that makes sense. */
  private pickAnchor(closer: boolean, mouse: { x: number; y: number } | null): number {
    const a = this.anchor;
    // A commit or branch you picked stays the centre of every zoom until you let go of it.
    if (a?.held && (this.state.selected >= 0 || this.state.focus >= 0)) return a.index;
    const still = !mouse || (!!a && Math.hypot(mouse.x - a.x, mouse.y - a.y) < 40);
    // Pointing right at another star is a clear wish to go there.
    if (closer && mouse && !still) {
      const pointed = this.pick(mouse.x, mouse.y);
      if (pointed >= 0) {
        this.anchor = { index: pointed, held: false, ...mouse };
        return pointed;
      }
    }
    if (a && (!closer || still)) return a.index;
    const spot = closer && mouse ? mouse : { x: this.W / 2 + this.shift.x, y: this.H / 2 + this.shift.y };
    const index = this.closestOnScreen(spot.x, spot.y);
    this.anchor = index < 0 ? null : { index, held: false, ...spot };
    return index;
  }

  /** The commit closest to a point on screen, or to the middle of the view when none is in front. */
  private closestOnScreen(x: number, y: number): number {
    let best = -1;
    let low = Infinity;
    this.data?.commits.forEach((c, i) => {
      if (this.at.depth[i] <= 0 || this.state.hidden.has(c.chain)) return;
      const d = Math.hypot(this.at.x[i] - x, this.at.y[i] - y);
      if (d < low) {
        low = d;
        best = i;
      }
    });
    return best >= 0 ? best : this.nearest.index;
  }

  /** Travels to a commit and turns to the side where branches cover each other the least. */
  flyToCommit(i: number): void {
    const p = this.galaxy?.positions;
    const d = this.data;
    if (!p || !d || i < 0) return;
    this.reveal(i);
    const goal = this.flight.goal();
    const dist = MathUtils.clamp(goal.dist, ARRIVE * 0.7, ARRIVE);
    const last = this.anchor?.held ? this.anchor.index : -1;
    // The hole has its own low view, which is no angle to keep.
    const hop = last >= 0 && last !== this.galaxy!.hole && Math.hypot(p[i * 3] - goal.x, p[i * 3 + 1] - goal.y, p[i * 3 + 2] - goal.z) < STEP * 3 && goal.dist < ARRIVE * 1.5;
    if (i === this.galaxy!.hole) return this.flyToHole(i);
    const halfH = Math.tan((this.scene.camera.fov * Math.PI) / 360) * dist;
    const { w, h } = this.card.size();
    const unit = (halfH * 2) / this.H;
    const around = { positions: p, chainOf: (k: number) => d.commits[k].chain, weight: (k: number) => this.baseGlow(d.commits[k].chain) };
    const view = bestViewpoint(around, i, {
      dist,
      halfW: (halfH * this.W) / this.H,
      halfH,
      // Always the same side: from outside the disc, looking at the centre. The galaxy
      // turns to bring the commit to you, like a record. Only the height changes, to
      // where branches cover each other the least. Between neighbours, the camera
      // keeps the angle you gave it and just follows the curve.
      from: hop
        ? { yaw: goal.yaw + this.galaxy!.outside(i) - this.galaxy!.outside(last), pitch: goal.pitch }
        : { yaw: this.galaxy!.outside(i), pitch: HEIGHT.usual },
      within: { yaw: hop ? 0.05 : 0.1, low: Math.min(HEIGHT.low, goal.pitch), high: HEIGHT.high },
      stay: hop ? 5 : 1.5,
      window: { w: w * unit, h: h * unit, gap: GAP * unit },
    });
    this.card.corner = view.corner;
    this.anchor = { index: i, held: true, x: -1e6, y: -1e6 };
    this.travel({ x: p[i * 3], y: p[i * 3 + 1], z: p[i * 3 + 2], yaw: view.yaw, pitch: view.pitch, dist });
  }

  /** The black hole looks best from low above its disc, and from farther away. */
  private flyToHole(i: number): void {
    this.card.corner = { x: 1, y: -1 };
    this.anchor = { index: i, held: true, x: -1e6, y: -1e6 };
    this.travel({ x: 0, y: 0, z: 0, yaw: this.flight.goal().yaw, pitch: 0.24, dist: this.scene.hole!.radius * 9 });
  }

  flyToChain(i: number): void {
    const p = this.galaxy?.positions;
    if (!p || !this.data || i < 0) return;
    this.reveal(this.data.chains[i].tip);
    if (this.data.chains[i].isMain) return this.fitAll();
    const min = new Vector3(Infinity, Infinity, Infinity);
    const max = new Vector3(-Infinity, -Infinity, -Infinity);
    const v = new Vector3();
    this.anchor = { index: this.data.chains[i].tip, held: true, x: -1e6, y: -1e6 };
    this.data.commits.forEach((c, k) => {
      if (c.chain !== i) return;
      v.fromArray(p, k * 3);
      min.min(v);
      max.max(v);
    });
    const mid = min.clone().add(max).multiplyScalar(0.5);
    const radius = Math.max(22, min.distanceTo(max) / 2);
    this.travel({ x: mid.x, y: mid.y, z: mid.z, yaw: Math.PI / 2 - Math.atan2(mid.z, mid.x), pitch: HEIGHT.usual, dist: this.distanceFor(radius) * 1.15 });
  }

  /** The next commit on the same branch: 1 is newer, -1 is older. -1 when there is none. */
  neighbour(from: number, delta: number): number {
    const d = this.data;
    if (!d) return -1;
    if (from < 0) return d.head >= 0 ? d.head : d.commits.length - 1;
    const c = d.commits[from];
    // Off the start of a branch, continue on the branch it came from.
    if (delta < 0) return c.parents[0] ?? -1;
    return d.commits.findIndex((x, i) => i > from && x.chain === c.chain && x.parents[0] === from);
  }

  // --- Input --------------------------------------------------------------------------------

  private local(e: MouseEvent) {
    const r = this.inkCanvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private inside = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

  private labelAt(x: number, y: number): number {
    return this.labels.find((l) => this.inside(l.box, x, y))?.chain ?? -1;
  }

  /** The commit under the mouse. Close ones win over far ones behind them. */
  private pick(x: number, y: number): number {
    const d = this.data;
    if (!d) return -1;
    const px = this.scene.pixelsPerUnit(this.H);
    let best = -1;
    let score = 1;
    for (let i = 0; i < d.commits.length; i++) {
      const depth = this.at.depth[i];
      if (depth <= 0 || this.state.hidden.has(d.commits[i].chain)) continue;
      const reach = i === this.galaxy!.hole ? Math.max(12, (px / depth) * this.scene.hole!.radius) : Math.max(MathUtils.clamp((px / depth) * 1.4, 9, 26), this.scene.discOnScreen(i, depth, this.H) + 3);
      const s = Math.hypot(this.at.x[i] - x, this.at.y[i] - y) / reach;
      if (s < score) {
        score = s;
        best = i;
      }
    }
    return best;
  }

  /** The moon under the mouse. */
  private pickMoon(x: number, y: number): PullCommit | null {
    let best: PullCommit | null = null;
    let low = 11;
    for (const m of this.scene.moons?.list ?? []) {
      const p = this.toScreen(m.x, m.y, m.z);
      const d = p ? Math.hypot(p.x - x, p.y - y) : Infinity;
      if (d < low) {
        low = d;
        best = m.commit;
      }
    }
    return best;
  }

  private toScreen(x: number, y: number, z: number): { x: number; y: number } | null {
    const v = new Vector3(x, y, z).project(this.scene.camera);
    return v.z > 1 ? null : { x: (v.x * 0.5 + 0.5) * this.W, y: (0.5 - v.y * 0.5) * this.H };
  }

  /** Shows moons around the closest stars that have them. */
  private updateMoons(now: number): void {
    const { moons } = this.scene;
    if (!moons || !this.data) return;
    const near = [...this.pullCommits.keys()]
      .filter((i) => this.at.depth[i] > 0 && this.at.depth[i] < MOON_DIST && !this.state.hidden.has(this.data!.commits[i].chain) && this.pullCommits.get(i)!.length)
      .sort((a, b) => this.at.depth[a] - this.at.depth[b])
      .slice(0, MOON_STARS)
      .sort((a, b) => a - b);
    const key = near.join();
    if (key === this.moonKey) return;
    this.moonKey = key;
    const p = this.galaxy!.positions;
    moons.set(
      near.map((i): MoonSystem => {
        const v = parseInt(this.colorOf(i).slice(1), 16);
        return {
          index: i,
          commits: this.pullCommits.get(i)!,
          center: [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]],
          star: this.scene.discOf(i),
          color: [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255],
        };
      }),
      now / 1000,
    );
    moons.update(now / 1000, this.reducedMotion ? 0 : now / 1000, !this.reducedMotion);
  }

  private setHover(commit: number, chain: number): void {
    if (commit !== this.hover || chain !== this.hoverChain) this.dirty = true;
    this.hover = commit;
    this.hoverChain = chain;
  }

  private emitHover(h: Parameters<MapCallbacks['onHover']>[0]): void {
    if (!h && !this.hoverSent) return;
    this.hoverSent = !!h;
    this.cb.onHover(h);
  }

  private noteMove(): void {
    this.dirty = true;
    this.film = false;
    this.emitHover(null);
    if (this.moved) return;
    this.moved = true;
    this.cb.onMoved();
  }

  private bindInput(): void {
    const c = this.inkCanvas;
    const on = <E extends Event>(el: EventTarget, type: string, fn: (e: E) => void, opts?: AddEventListenerOptions) => {
      el.addEventListener(type, fn as EventListener, opts);
      this.disposers.push(() => el.removeEventListener(type, fn as EventListener, opts));
    };

    on<PointerEvent>(c, 'pointerdown', (e) => {
      if (this.drag) return;
      if (e.button === 1) e.preventDefault();
      this.drag = { x: e.clientX, y: e.clientY, moved: 0, pan: e.button !== 0 || e.shiftKey, button: e.button };
      this.flight.stop();
      c.setPointerCapture(e.pointerId);
      this.host.classList.add('dragging');
    });

    on<PointerEvent>(c, 'pointermove', (e) => {
      const d = this.drag;
      if (!d) {
        const p = this.local(e);
        this.updateHover(p.x, p.y);
        return;
      }
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      d.x = e.clientX;
      d.y = e.clientY;
      d.moved += Math.abs(dx) + Math.abs(dy);
      if (d.moved <= 4) return;
      if (d.pan) {
        this.flight.pan(dx, dy, this.flight.dist / this.scene.pixelsPerUnit(this.H));
        this.anchor = null;
      } else this.flight.orbit(dx, dy);
      this.noteMove();
    });

    on<PointerEvent>(c, 'pointerup', (e) => {
      const d = this.drag;
      this.drag = null;
      this.host.classList.remove('dragging');
      if (!d || d.button !== 0 || d.moved > 4) {
        // The browser asks for a menu right after a right-drag; remember not to show it.
        if (d?.button === 2 && d.moved > 4) this.skipMenu = true;
        return;
      }
      const p = this.local(e);
      if (this.wayBack && this.inside(this.wayBack, p.x, p.y)) return this.fitAll();
      if (this.work && this.inside(this.work, p.x, p.y)) return this.cb.onOpenChanges();
      const chain = this.labelAt(p.x, p.y);
      if (chain >= 0) {
        const off = this.state.focus === chain;
        this.cb.onFocus(off ? -1 : chain);
        if (!off) this.flyToChain(chain);
        return;
      }
      const moon = this.pickMoon(p.x, p.y);
      if (moon) return this.cb.onOpenUrl(moon.url);
      const hit = this.pick(p.x, p.y);
      // A click on nothing lets go of the branch, and so does one on another branch's commit.
      const { focus } = this.state;
      if (focus >= 0 && (hit < 0 || this.data!.commits[hit].chain !== focus)) this.cb.onFocus(-1);
      if (hit >= 0 && (e.ctrlKey || e.metaKey || e.shiftKey)) return this.cb.onCompare(hit);
      this.cb.onSelect(hit);
      if (hit >= 0) {
        this.flyToCommit(hit);
        this.noteMove();
      }
    });

    on(c, 'pointercancel', () => {
      this.drag = null;
      this.host.classList.remove('dragging');
    });

    on(c, 'pointerleave', () => {
      if (this.drag) return;
      this.setHover(-1, -1);
      this.emitHover(null);
    });

    on<MouseEvent>(c, 'contextmenu', (e) => {
      e.preventDefault();
      if (this.skipMenu) {
        this.skipMenu = false;
        return;
      }
      const p = this.local(e);
      const chain = this.labelAt(p.x, p.y);
      const hit = chain < 0 ? this.pick(p.x, p.y) : -1;
      this.emitHover(null);
      this.cb.onContext(chain >= 0 ? { kind: 'chain', index: chain } : hit >= 0 ? { kind: 'commit', index: hit } : { kind: 'map' }, e.clientX, e.clientY);
    });

    on<WheelEvent>(
      c,
      'wheel',
      (e) => {
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.H : 1;
        this.zoomAround(Math.exp(MathUtils.clamp(e.deltaY * unit, -400, 400) * 0.0015), this.local(e));
      },
      { passive: false },
    );

    on<KeyboardEvent>(window, 'keydown', (e) => {
      this.boost = e.shiftKey;
      const typing = (e.target as HTMLElement).tagName === 'INPUT';
      if (!FLY_KEYS[e.code] || typing || e.ctrlKey || e.metaKey || e.altKey || !this.cb.canFly()) return;
      e.preventDefault();
      this.keys.add(e.code);
      this.anchor = null;
      this.noteMove();
    });
    on<KeyboardEvent>(window, 'keyup', (e) => {
      this.boost = e.shiftKey;
      this.keys.delete(e.code);
    });
    on(window, 'blur', () => this.keys.clear());
  }

  private skipMenu = false;

  private updateHover(x: number, y: number): void {
    if (!this.data) return;
    const work = !!this.work && this.inside(this.work, x, y);
    const chain = work ? -1 : this.labelAt(x, y);
    const back = !!this.wayBack && this.inside(this.wayBack, x, y);
    const moon = work || back || chain >= 0 ? null : this.pickMoon(x, y);
    const hit = work || back || chain >= 0 || moon ? -1 : this.pick(x, y);
    this.setHover(hit, chain);
    this.inkCanvas.style.cursor = work || back || chain >= 0 || hit >= 0 || moon ? 'pointer' : '';
    if (moon) this.emitHover({ kind: 'moon', commit: moon, x, y });
    else if (hit >= 0) this.emitHover({ kind: 'commit', index: hit, x, y });
    else if (work) this.emitHover({ kind: 'work', x, y });
    else this.emitHover(null);
  }

  // --- Frame -----------------------------------------------------------------------------------

  private frame(now: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000));
    const push: [number, number, number] = [0, 0, 0];
    if (this.keys.size && !this.cb.canFly()) this.keys.clear();
    for (const k of this.keys) FLY_KEYS[k].forEach((v, i) => (push[i] += v));
    // Fast in open space, slow among the stars.
    const speed = MathUtils.clamp(this.clearance * 0.9, 45, (this.galaxy?.radius ?? 100) + 60) * (this.boost ? 3 : 1);
    const flying = this.flight.fly(push[0], push[1], push[2], speed, dt);
    const playing = this.replay.step(dt, !this.reducedMotion);
    const filming = this.film && this.followFilm(dt);
    const moving = this.flight.step(now) || flying || playing || filming;
    // Clouds, stars and the black hole keep moving, also while you work in another window.
    const alive = !this.reducedMotion && document.visibilityState === 'visible' && now - this.lastFrame >= IDLE_MS - 4;
    if (this.dirty || moving || alive) this.draw(now);
  }

  private draw(now: number): void {
    const d = this.data;
    if (!d) return;
    const dt = Math.max(0.001, (now - this.lastFrame) / 1000);
    const cam = this.scene.camera;
    this.flight.apply(cam);
    // Slide the picture, so a star and its details window are centred together.
    const want = this.state.selected >= 0 && this.anchor?.held ? this.card.shift(this.W, this.H) : { x: 0, y: 0 };
    const settled = this.reducedMotion || Math.hypot(want.x - this.shift.x, want.y - this.shift.y) < 0.5;
    const ease = settled ? 1 : 1 - Math.exp(-Math.min(dt, 0.05) * 7);
    this.shift = { x: this.shift.x + (want.x - this.shift.x) * ease, y: this.shift.y + (want.y - this.shift.y) * ease };
    cam.setViewOffset(this.W, this.H, -this.shift.x, -this.shift.y, this.W, this.H);
    const speedNow = cam.position.clone().sub(this.lastEye).divideScalar(dt);
    // A long pause between frames is not speed.
    if (dt > 0.2) speedNow.set(0, 0, 0);
    this.velocity.lerp(speedNow, 0.4);
    this.lastEye.copy(cam.position);
    this.lastFrame = now;
    const speed = this.velocity.length();
    const motion = !this.reducedMotion;

    const fading = this.scene.fade(Math.min(dt, 0.05));
    this.applyPast();
    const warping = this.flight.warping || (this.boost && this.keys.size > 0);
    this.scene.render(now / 1000, this.velocity, motion, warping);
    this.project();
    this.updateMoons(now);
    const sel = this.state.selected;
    const star = sel >= 0 && this.at.depth[sel] > 0 ? { x: this.at.x[sel], y: this.at.y[sel] } : null;
    const hole = this.holeOnScreen();
    const moonCount = star ? (this.pullCommits.get(sel)?.length ?? 0) : 0;
    const wide = star && this.pulls ? (reach(this.scene.discOf(sel), moonCount) * this.scene.pixelsPerUnit(this.H)) / this.at.depth[sel] : 0;
    const card = this.card.place(star, hole && hole.index === sel ? hole.r * 1.5 : wide * 0.8, this.W, this.H, this.flight.warping, Math.min(dt, 0.05));
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const res = drawInk(this.ctx, {
      W: this.W,
      H: this.H,
      data: d,
      colors: this.colors,
      colorOf: this.colorOf,
      discOf: (i) => this.scene.discOnScreen(i, this.at.depth[i], this.H),
      pulls: this.pulls && { title: this.titleOf, biggest: this.pulls.biggest, shining: this.pulls.shining },
      at: this.at,
      state: this.state,
      chainGlow: this.chainGlow,
      past: this.tips && { tips: this.tips, playing: this.replay.playing, speed: this.replay.speed },
      hover: this.hover,
      hoverChain: this.hoverChain,
      font: this.font,
      now,
      motion,
      rushing: this.flight.warping && speed > 500,
      card: card.box,
      hole,
      pivot: this.anchor && motion ? { index: this.anchor.index, alpha: Math.max(0, 1 - (now - this.pivotAt) / 900) } : null,
      wayBack: this.visibleStars === 0 && !this.flight.travelling ? this.centreDirection() : null,
      reserved: [
        { x: this.W - 52, y: 0, w: 52, h: 170 },
        { x: 0, y: this.H - 38, w: 300, h: 38 },
        ...(this.legend ? [{ x: 0, y: this.legend.offsetTop - 6, w: this.legend.offsetLeft + this.legend.offsetWidth + 8, h: this.legend.offsetHeight + 12 }] : []),
        ...(card.box ? [card.box] : []),
        ...[this.replay.element].flatMap((el) => (el ? [{ x: el.offsetLeft - 6, y: el.offsetTop - 6, w: el.offsetWidth + 12, h: el.offsetHeight + 12 }] : [])),
      ],
    });
    this.labels = res.labels;
    this.work = res.work;
    this.wayBack = res.wayBack;
    this.sendStatus();
    this.dirty = fading || this.velocity.lengthSq() > 1 || card.sliding || !settled || (motion && now - this.pivotAt < 900);
  }

  private titleOf = (i: number, short = false): string => {
    const { subject } = this.data!.commits[i];
    const n = this.pulls?.numbers[i];
    return n ? (short ? '' : `#${n} `) + pullTitle(subject) : subject;
  };

  private holeOnScreen(): { index: number; r: number } | null {
    const index = this.galaxy!.hole;
    const depth = index < 0 ? 0 : this.at.depth[index];
    return depth > 0 && this.scene.hole ? { index, r: (this.scene.pixelsPerUnit(this.H) / depth) * this.scene.hole.radius } : null;
  }

  /** The way to the centre of the galaxy on screen, as an angle (0 is right, a quarter turn is down). */
  private centreDirection(): number {
    const v = new Vector3().applyMatrix4(this.scene.camera.matrixWorldInverse);
    return Math.atan2(-v.y, v.x);
  }

  private project(): void {
    const p = this.galaxy!.positions;
    const cam = this.scene.camera;
    const m = cam.projectionMatrix.clone().multiply(cam.matrixWorldInverse).elements;
    const { x, y, depth } = this.at;
    const { target } = this.flight;
    this.nearest = { index: -1, dist: Infinity };
    this.clearance = Infinity;
    this.visibleStars = 0;
    for (let i = 0; i < depth.length; i++) {
      const px = p[i * 3];
      const py = p[i * 3 + 1];
      const pz = p[i * 3 + 2];
      // What doesn't exist yet can't be seen, named or clicked.
      if (!this.exists(i)) {
        depth[i] = 0;
        this.visibleStars++;
        continue;
      }
      const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
      this.clearance = Math.min(this.clearance, Math.hypot(px - cam.position.x, py - cam.position.y, pz - cam.position.z));
      const dist = Math.hypot(px - target.x, py - target.y, pz - target.z);
      if (dist < this.nearest.dist) this.nearest = { index: i, dist };
      if (w <= cam.near) {
        depth[i] = 0;
        continue;
      }
      depth[i] = w;
      x[i] = (((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w) * 0.5 + 0.5) * this.W;
      y[i] = (0.5 - ((m[1] * px + m[5] * py + m[9] * pz + m[13]) / w) * 0.5) * this.H;
      if (x[i] > 0 && x[i] < this.W && y[i] > 0 && y[i] < this.H) this.visibleStars++;
    }
  }

  private sendStatus(): void {
    const { index } = this.nearest;
    let text = 'Oldest at the centre, newest on the rim';
    if (index >= 0 && this.clearance < 120) {
      const c = this.data!.commits[index];
      text = `Near ${this.data!.chains[c.chain].name}, ${relTime(c.time)}`;
    }
    if (text === this.lastStatus) return;
    this.lastStatus = text;
    this.cb.onStatus(text);
  }
}
