/**
 * Finds the best side to look at a commit from.
 *
 * In 3D, branches that are far apart can still cover each other on screen. This
 * tries many camera angles around a commit, flattens its surroundings to 2D from
 * each one, and keeps the angle where branches overlap the least, so the result
 * reads like a flat drawing.
 *
 * The search can be kept close to a preferred angle (`within`), so the camera
 * always ends up on the same side and never seems to turn at random.
 */

export interface Angles {
  /** Turn around the up axis, and height above the disc, in radians. */
  yaw: number;
  pitch: number;
}

export interface Surroundings {
  /** x, y, z for each commit. */
  positions: Float32Array;
  chainOf(i: number): number;
  /** How visible a commit is, 0 to 1. Hidden ones can't cover anything. */
  weight(i: number): number;
}

export interface ViewOptions {
  /** Distance from the camera to the commit. */
  dist: number;
  /** Half the width and height of the view at that distance, in world units. */
  halfW: number;
  halfH: number;
  /** The preferred angle. The closer to it the better. */
  from: Angles;
  /** How far from `from` the camera may turn sideways, and the heights it may use. Anywhere by default. */
  within?: { yaw: number; low: number; high: number };
  /** How much leaving the preferred angle costs. Higher keeps the camera steadier. */
  stay?: number;
  /** Size of a window to show next to the commit, and its distance from it, in world units. */
  window?: { w: number; h: number; gap: number };
}

/** A diagonal direction on screen: x 1 is right, y 1 is down. */
export interface Corner {
  x: 1 | -1;
  y: 1 | -1;
}

export interface Viewpoint extends Angles {
  /** Where a window next to the commit covers the least, above all of the commit's own branch. */
  corner: Corner;
}

/** Closest commits compared with each other, and others checked as background. */
const NEAR = 90;
const BACKGROUND = 260;
/** Two stars closer than this on screen (in world units) get in each other's way. */
const TOUCH = 5;
const YAWS = 24;
const PITCHES = [-0.35, 0.1, 0.35, 0.6, 0.85, 1.1, 1.3, 1.48];

interface Point {
  x: number;
  y: number;
  z: number;
  chain: number;
  weight: number;
  /** 1 at the commit, fading with distance. */
  close: number;
}

/** Points around `focus`, relative to it: the closest ones, and a sample of the rest. */
function gather(s: Surroundings, focus: number, reach: number): { near: Point[]; back: Point[] } {
  const p = s.positions;
  const [fx, fy, fz] = [p[focus * 3], p[focus * 3 + 1], p[focus * 3 + 2]];
  const all: { i: number; d: number }[] = [];
  const n = p.length / 3;
  for (let i = 0; i < n; i++) {
    if (i !== focus && s.weight(i) > 0) all.push({ i, d: Math.hypot(p[i * 3] - fx, p[i * 3 + 1] - fy, p[i * 3 + 2] - fz) });
  }
  const point = ({ i, d }: { i: number; d: number }): Point => ({
    x: p[i * 3] - fx,
    y: p[i * 3 + 1] - fy,
    z: p[i * 3 + 2] - fz,
    chain: s.chainOf(i),
    weight: s.weight(i),
    close: Math.exp(-d / reach),
  });
  const inside = all.filter((a) => a.d < reach * 1.6).sort((a, b) => a.d - b.d);
  const near = inside.slice(0, NEAR);
  const used = new Set(near.map((a) => a.i));
  const rest = all.filter((a) => !used.has(a.i));
  const every = Math.max(1, Math.floor(rest.length / BACKGROUND));
  return { near: near.map(point), back: rest.filter((_, k) => k % every === 0).map(point) };
}

/** Flattens points to 2D as the camera sees them. `depth` is the distance in front of it. */
function flatten(points: Point[], a: Angles, dist: number) {
  const cy = Math.cos(a.yaw);
  const sy = Math.sin(a.yaw);
  const cp = Math.cos(a.pitch);
  const sp = Math.sin(a.pitch);
  return points.map((p) => {
    const back = p.x * sy * cp + p.y * sp + p.z * cy * cp;
    const depth = dist - back;
    const k = depth > 1 ? dist / depth : 0;
    return { x: (p.x * cy - p.z * sy) * k, y: (-p.x * sy * sp + p.y * cp - p.z * cy * sp) * k, depth };
  });
}

const touch = (d2: number, size: number) => (d2 > size * size * 6 ? 0 : Math.exp(-d2 / (size * size)));

function clutter(near: Point[], back: Point[], chain: number, a: Angles, o: ViewOptions): number {
  const flat = flatten(near, a, o.dist);
  const seen = flat.map((q) => q.depth > 1 && Math.abs(q.x) < o.halfW && Math.abs(q.y) < o.halfH);
  let cost = 0;
  for (let i = 0; i < near.length; i++) {
    if (!seen[i]) continue;
    const p = near[i];
    const q = flat[i];
    // Nothing may cover the commit itself, least of all something in front of it.
    const front = q.depth < o.dist * 0.6 ? 2 : 1;
    cost += touch(q.x * q.x + q.y * q.y, TOUCH * 1.3) * p.weight * (p.chain === chain ? 2 : 5) * front;
    for (let j = 0; j < i; j++) {
      if (!seen[j]) continue;
      const r = near[j];
      const dx = q.x - flat[j].x;
      const dy = q.y - flat[j].y;
      // Along one branch, stars may sit close, but not on top of each other.
      const size = p.chain === r.chain ? TOUCH * 0.55 : TOUCH;
      const mine = p.chain === chain || r.chain === chain ? 2 : 1;
      cost += touch(dx * dx + dy * dy, size) * p.weight * r.weight * p.close * r.close * mine;
    }
  }
  // Other arms of the galaxy behind the scene make it noisy.
  const far = flatten(back, a, o.dist);
  let behind = 0;
  far.forEach((q, i) => {
    if (q.depth > 1 && Math.abs(q.x) < o.halfW && Math.abs(q.y) < o.halfH) behind += back[i].weight;
  });
  return cost + (back.length ? (behind / back.length) * 9 : 0);
}

/** Angle between two viewing directions, 0 to π. */
export function turnBetween(a: Angles, b: Angles): number {
  const dot = Math.cos(a.pitch) * Math.cos(b.pitch) * Math.cos(a.yaw - b.yaw) + Math.sin(a.pitch) * Math.sin(b.pitch);
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

/** How much gets in the way when looking at a commit from this angle. Lower is better. */
export function clutterAt(s: Surroundings, focus: number, a: Angles, o: ViewOptions): number {
  const { near, back } = gather(s, focus, o.dist);
  return clutter(near, back, s.chainOf(focus), a, o);
}

export function bestViewpoint(s: Surroundings, focus: number, o: ViewOptions): Viewpoint {
  const { near, back } = gather(s, focus, o.dist);
  const chain = s.chainOf(focus);
  const stay = o.stay ?? 1.2;
  const score = (a: Angles) => clutter(near, back, chain, a, o) + turnBetween(a, o.from) * stay;

  let best: Angles = o.from;
  let low = score(best);
  const consider = (a: Angles) => {
    const v = score(a);
    if (v < low) {
      low = v;
      best = a;
    }
  };
  const { within } = o;
  if (within) {
    for (let j = 0; j <= 16; j++) {
      const pitch = within.low + ((within.high - within.low) * j) / 16;
      for (let k = -4; k <= 4; k++) consider({ yaw: o.from.yaw + (k / 4) * within.yaw, pitch });
    }
  } else {
    for (const pitch of PITCHES) for (let k = 0; k < YAWS; k++) consider({ yaw: o.from.yaw + (k / YAWS) * Math.PI * 2, pitch });
  }
  const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
  const limit = (a: Angles): Angles =>
    within
      ? { yaw: clamp(a.yaw, o.from.yaw - within.yaw, o.from.yaw + within.yaw), pitch: clamp(a.pitch, within.low, within.high) }
      : { yaw: a.yaw, pitch: clamp(a.pitch, -1.5, 1.5) };
  // Polish the winner with smaller and smaller turns.
  for (let step = 0.13; step > 0.03; step /= 2) {
    const { yaw, pitch } = best;
    for (const dy of [-step, 0, step]) for (const dp of [-step, 0, step]) if (dy || dp) consider(limit({ yaw: yaw + dy, pitch: pitch + dp }));
  }

  const { w, h, gap } = o.window ?? { w: o.halfW * 0.6, h: o.halfH * 0.8, gap: 4 };
  const flat = flatten(near, best, o.dist);
  const covered = ({ x, y }: Corner) => {
    let sum = 0;
    flat.forEach((q, i) => {
      if (q.depth <= 1) return;
      // Flattened points have y up; corners have y down.
      const [px, py] = [q.x * x, -q.y * y];
      const margin = gap * 0.5;
      if (px > gap - margin && px < gap + w + margin && py > gap - margin && py < gap + h + margin) sum += near[i].weight * (near[i].chain === chain ? 4 : 1);
    });
    return sum;
  };
  const corners: Corner[] = [{ x: 1, y: 1 }, { x: 1, y: -1 }, { x: -1, y: 1 }, { x: -1, y: -1 }];
  const cover = corners.map(covered);
  return { ...best, corner: corners[cover.indexOf(Math.min(...cover))] };
}
