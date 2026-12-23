/**
 * Places the history in 3D, as a spiral galaxy.
 *
 * - Time runs along the spiral: the oldest commit is near the core, the newest
 *   on the outer rim. One generation is one step along the arm.
 * - The first commit of main sits in the very centre, where the arm begins. The
 *   galaxy view draws it as a black hole.
 * - The main branch is the middle of the arm. Every other lane is a strand
 *   that runs next to it, so branches leave main, travel along, and come back.
 * - Everything comes from the commit hashes, so a repository always gets the
 *   same galaxy.
 */
import type { GraphData } from './types';

/** World units between two generations along the arm. */
export const STEP = 15;
/** World units between neighbouring strands. */
export const STRAND_GAP = 7;

/** Commits other than the first stay this far from the centre. */
const CORE = 24;

export type Vec3 = [number, number, number];

export interface Galaxy {
  /** x, y, z for each commit. */
  positions: Float32Array;
  /** Distance from the centre to the farthest commit. */
  radius: number;
  /** How far strands reach from the middle of the arm. */
  armWidth: number;
  /** World units between two turns of the spiral. */
  armGap: number;
  /** Distance from the centre to where the middle of the arm begins. */
  inner: number;
  /** How far around the centre the arm is at a generation, in radians. It keeps counting after a full turn. */
  angle(gen: number): number;
  /** A point near the arm: `side` goes outwards, `up` goes up. */
  at(gen: number, side: number, up: number): Vec3;
  /** The commit in the centre: the first of main. -1 in an empty repository. */
  hole: number;
  /** The camera angle (yaw) that looks at a commit from outside the disc, towards the centre. */
  outside(i: number): number;
  /** Points from commit a to commit b, following the arm instead of cutting across it. */
  path(a: number, b: number): Vec3[];
}

/** A stable number from 0 to 1 for a string. */
export function hash01(s: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/**
 * Where a lane runs next to the middle of the arm. Lane 0 is the middle itself.
 *
 * Strands lie side by side like the lanes of the flat map, in the same order, so
 * from the camera's usual side (outside the disc, above it) they don't cover each
 * other. The arm leans a little towards that side, and strands are not all level.
 */
export function strand(lane: number): { side: number; up: number } {
  if (lane === 0) return { side: 0, up: 0 };
  const side = Math.sign(lane) * STRAND_GAP * Math.abs(lane) ** 0.9;
  return { side, up: side * -0.28 + Math.sin(lane * 2.4) * 2 };
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** How far stars on main stray from the arm when it has no branches next to it. */
const SCATTER = { side: 17, up: 9 };

/** `scatter`: main is all there is, so its stars spread out into a disc instead of one thin line. */
export function buildGalaxy(data: GraphData, scatter = false): Galaxy {
  const n = data.commits.length;
  const lanes = Math.max(Math.abs(data.minLane), Math.abs(data.maxLane));
  const armWidth = strand(lanes).side;
  const armGap = Math.max(40, armWidth * 2 + 26);
  const grow = armGap / (Math.PI * 2);

  // How far the arm reaches towards the centre at each generation.
  const inwards = new Float64Array(data.maxGen + 2);
  for (const c of data.commits) inwards[c.gen] = Math.max(inwards[c.gen], -strand(data.chains[c.chain].lane).side);

  // The spiral's angle at each generation, walking it in equal steps. It starts as
  // close to the centre as the branches of that time allow, so the line out of the
  // first commit stays short. Later, wider parts of the arm are farther out anyway.
  const theta = new Float64Array(data.maxGen + 2);
  let inner = CORE;
  for (let tries = 0; tries < 12; tries++) {
    let missing = 0;
    for (let g = 1; g < theta.length; g++) {
      const r = inner + grow * theta[g - 1];
      theta[g] = theta[g - 1] + STEP / Math.hypot(r, grow);
      missing = Math.max(missing, CORE + inwards[g] - (inner + grow * theta[g]));
    }
    if (missing < 0.5) break;
    inner += missing;
  }
  const angleAt = (gen: number) => {
    const g = Math.max(0, Math.min(theta.length - 1, gen));
    const i = Math.min(theta.length - 2, Math.floor(g));
    return theta[i] + (theta[i + 1] - theta[i]) * (g - i);
  };
  /** `reach` below 1 pulls the point towards the centre, winding around it on the way in. */
  const place = (gen: number, side: number, up: number, reach: number): Vec3 => {
    const a = angleAt(gen);
    const r = (inner + grow * a + side) * reach;
    const b = a - (1 - reach) * 2.6;
    return [Math.cos(b) * r, up * reach, Math.sin(b) * r];
  };
  const at = (gen: number, side: number, up: number) => place(gen, side, up, 1);
  const main = data.chains.find((c) => c.isMain);
  const hole = main ? main.first : n ? 0 : -1;

  const strands = data.chains.map((c) => strand(c.lane));
  const phase = data.chains.map((c) => hash01(c.name, 7) * Math.PI * 2);
  const side = new Float32Array(n);
  const up = new Float32Array(n);
  const positions = new Float32Array(n * 3);
  let radius = inner;
  data.commits.forEach((c, i) => {
    // A slow wave plus a little scatter, so strands look grown and not ruled.
    const wave = c.gen * 0.21 + phase[c.chain];
    side[i] = strands[c.chain].side + Math.sin(wave) * 1.4 + (hash01(c.hash, 1) - 0.5) * 2.2;
    up[i] = strands[c.chain].up + Math.cos(wave * 0.8) * 1.4 + (hash01(c.hash, 2) - 0.5) * 2.2;
    if (scatter && data.chains[c.chain].isMain) {
      side[i] += (hash01(c.hash, 4) - 0.5) * SCATTER.side;
      up[i] += (hash01(c.hash, 5) - 0.5) * SCATTER.up;
    }
    const p = place(c.gen, side[i], up[i], i === hole ? 0 : 1);
    positions.set(p, i * 3);
    radius = Math.max(radius, Math.hypot(p[0], p[1], p[2]));
  });

  const path = (a: number, b: number): Vec3[] => {
    const ca = data.commits[a];
    const cb = data.commits[b];
    const span = Math.abs(cb.gen - ca.gen);
    const same = ca.chain === cb.chain;
    // Enough steps to stay round, however many turns the line makes, and to flow through
    // the commits of a branch instead of making a corner at each.
    const bends = Math.ceil(Math.abs(angleAt(cb.gen) - angleAt(ca.gen)) / 0.08);
    const steps = Math.min(800, a === hole || b === hole ? Math.max(48, bends) : same ? Math.max(7, bends) : Math.max(8, Math.min(64, 8 + Math.ceil(span / 2)), bends));
    const out: Vec3[] = [];
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const e = smooth(t);
      // Lines from the centre climb to the arm within a few generations.
      const from = a === hole ? t : b === hole ? 1 - t : 1;
      const reach = a === hole || b === hole ? smooth(Math.min(1, (from * span) / Math.min(span, 4))) : 1;
      out.push(place(ca.gen + (cb.gen - ca.gen) * t, side[a] + (side[b] - side[a]) * e, up[a] + (up[b] - up[a]) * e, reach));
    }
    return out;
  };

  const outside = (i: number) => Math.PI / 2 - Math.atan2(positions[i * 3 + 2], positions[i * 3]);

  return { positions, radius, armWidth, armGap, inner, angle: angleAt, at, hole, outside, path };
}
