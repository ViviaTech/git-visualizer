import { describe, expect, it } from 'vitest';
import { computeLayout } from '../src/core/layout';
import { activity, buildTimeline, countAt, playTime, timeOf } from '../src/core/replay';
import type { RawCommit } from '../src/core/types';
import { Replay } from '../src/webview/galaxy/replay';

/** One commit on main per time, oldest first. */
function repo(times: number[]) {
  const commits: RawCommit[] = times.map((time, i) => ({ hash: `c${i}`, parents: i ? [`c${i - 1}`] : [], author: 'A', email: 'a@x', time, subject: `c${i}` }));
  const hash = `c${times.length - 1}`;
  return computeLayout({ commits: commits.reverse(), refs: [{ name: 'main', kind: 'branch', hash }], head: hash, headBranch: 'main', truncated: false }, 'r');
}

describe('timeline', () => {
  it('counts the commits that existed at a time, and finds the time back', () => {
    const t = buildTimeline(repo([100, 200, 200, 500]));
    expect([99, 100, 199, 200, 499, 500, 900].map((x) => countAt(t, x))).toEqual([0, 1, 1, 3, 3, 4, 4]);
    expect(timeOf(t, 1)).toBe(100);
    expect(timeOf(t, 3.5)).toBe(350);
    expect(timeOf(t, 4)).toBe(500);
  });

  it('never goes back in time, also when a clock was wrong', () => {
    expect([...buildTimeline(repo([100, 900, 300, 1000])).times]).toEqual([100, 900, 900, 1000]);
  });

  it('puts every commit in a slice, also when all have the same date', () => {
    expect(activity(buildTimeline(repo([0, 10, 50, 100])), 4)).toEqual([2, 0, 1, 1]);
    expect(activity(buildTimeline(repo([7, 7, 7])), 4)).toEqual([3, 0, 0, 0]);
  });

  it('handles an empty repository', () => {
    const t = buildTimeline(computeLayout({ commits: [], refs: [], head: null, headBranch: 'main', truncated: false }, 'r'));
    expect(countAt(t, 5)).toBe(0);
    expect(timeOf(t, 1)).toBe(0);
  });

  it('never takes long', () => {
    expect(playTime(3)).toBe(3);
    expect(playTime(50000)).toBe(30);
  });
});

describe('Replay', () => {
  const start = (times: number[]) => {
    const r = new Replay(() => {}, () => {});
    r.load(repo(times));
    return r;
  };

  it('shows everything until you play it, and again at the end', () => {
    const r = start([1, 2, 3, 4, 5]);
    expect(r.past).toBe(false);
    r.play();
    expect(r.count).toBe(1);
    expect(r.past).toBe(true);
    for (let t = 0; t < 4; t += 0.05) r.step(0.05, true);
    expect(r).toMatchObject({ count: 5, playing: false, past: false, active: true });
  });

  it('continues after a pause, and starts over at the end', () => {
    const r = start([1, 2, 3, 4, 5]);
    r.play();
    r.step(0.9, true);
    r.pause();
    const { count } = r;
    expect(r.past).toBe(true);
    r.play();
    expect(r.count).toBe(count);
    r.seek(5);
    r.play();
    expect(r.count).toBe(1);
  });

  it('keeps the date when the history is read again', () => {
    const r = start([10, 20, 30, 40]);
    r.seek(20);
    r.load(repo([10, 15, 20, 30, 40, 50]));
    expect(r.count).toBe(3);
    r.stop();
    expect(r).toMatchObject({ count: 6, past: false, active: false });
  });
});
