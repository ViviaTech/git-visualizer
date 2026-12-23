import { describe, expect, it } from 'vitest';
import { bestViewpoint, clutterAt, turnBetween, type Surroundings, type ViewOptions } from '../src/core/viewpoint';

type P = [x: number, y: number, z: number, chain: number, weight?: number];
const scene = (points: P[]): Surroundings => ({
  positions: Float32Array.from(points.flatMap(([x, y, z]) => [x, y, z])),
  chainOf: (i) => points[i][3],
  weight: (i) => points[i][4] ?? 1,
});
const view = (yaw: number, pitch: number, stay?: number): ViewOptions => ({ dist: 46, halfW: 35, halfH: 21, from: { yaw, pitch }, stay });
/** A straight branch along x at the given height and depth. */
const branch = (chain: number, y: number, z: number, weight?: number): P[] => Array.from({ length: 7 }, (_, k) => [(k - 3) * 6, y, z, chain, weight]);
const FOCUS = 3;

describe('bestViewpoint', () => {
  it('turns away when another branch is right behind the commit', () => {
    // Seen from the front (yaw 0, pitch 0) the second branch hides behind the first.
    const s = scene([...branch(0, 0, 0), ...branch(1, 0, -14)]);
    const o = view(0, 0);
    const best = bestViewpoint(s, FOCUS, o);
    expect(clutterAt(s, FOCUS, best, o)).toBeLessThan(clutterAt(s, FOCUS, o.from, o) * 0.25);
    expect(turnBetween(best, o.from)).toBeGreaterThan(0.2);
  });

  it('does not look along the branch, where its commits would stack up', () => {
    const s = scene(branch(0, 0, 0));
    const best = bestViewpoint(s, FOCUS, view(Math.PI / 2, 0));
    const along = Math.abs(Math.cos(best.pitch) * Math.sin(best.yaw));
    expect(along).toBeLessThan(0.75);
  });

  it('stays put when the view is already clear', () => {
    const o = view(0, 0);
    expect(turnBetween(bestViewpoint(scene([...branch(0, 0, 0), ...branch(1, 15, 0)]), FOCUS, o), o.from)).toBeLessThan(0.3);
  });

  it('never leaves the range it is given', () => {
    const within = { yaw: 0.2, low: 0.4, high: 1.2 };
    const best = bestViewpoint(scene([...branch(0, 0, 0), ...branch(1, 0, -14), ...branch(2, 9, -9)]), FOCUS, { ...view(1, 0.8), within });
    expect(Math.abs(best.yaw - 1)).toBeLessThanOrEqual(0.2001);
    expect(best.pitch).toBeGreaterThanOrEqual(0.4);
    expect(best.pitch).toBeLessThanOrEqual(1.2);
  });

  it('ignores hidden branches', () => {
    const o = view(0, 0);
    const best = bestViewpoint(scene([...branch(0, 0, 0), ...branch(1, 0, -14, 0)]), FOCUS, o);
    expect(turnBetween(best, o.from)).toBeLessThan(0.3);
  });

  it('finds a corner for the window that leaves the branch visible', () => {
    // A branch going down and to the right, through the commit.
    const falling: P[] = [-3, -2, -1, 0, 1, 2, 3].map((k) => [k * 6, -k * 4, 0, 0]);
    const o = { ...view(0, 0, 50), window: { w: 16, h: 14, gap: 2 } };
    const a = bestViewpoint(scene(falling), FOCUS, o).corner;
    expect(a.x * a.y).toBe(-1);
    // Mirrored, the other two corners are free.
    const b = bestViewpoint(scene(falling.map(([x, y, z, c]) => [-x, y, z, c])), FOCUS, o).corner;
    expect(b.x * b.y).toBe(1);
  });

  it('copes with a lone commit', () => {
    expect(bestViewpoint(scene([[0, 0, 0, 0]]), 0, view(0.7, 0.5))).toMatchObject({ yaw: 0.7, pitch: 0.5 });
  });
});
