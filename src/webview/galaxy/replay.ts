/**
 * The clock of the replay: how much of history exists right now. The galaxy asks
 * it every frame, and the bar at the bottom of the view shows and moves it.
 */
import { buildTimeline, countAt, playTime, timeOf, type Timeline } from '../../core/replay';
import type { GraphData } from '../../core/types';

/** Seconds a new star flares up. */
const BIRTH = 0.9;

export class Replay {
  timeline: Timeline = { times: new Float64Array(0), start: 0, end: 0 };
  /** The bar is open. Until then, and at its end, everything is there. */
  active = false;
  playing = false;
  /** Commits that exist, with a fraction while playing. */
  count = Infinity;
  /** Commits that arrive while one star flares up. Close to zero when time stands still. */
  birth = 1e-3;
  /** The bar, which labels keep away from. */
  element: HTMLElement | null = null;
  /** Tells the bar that something changed. */
  onChange: (() => void) | null = null;

  /** `wake` asks for a new frame, `onPlay` runs when it starts from the beginning. */
  constructor(private wake: () => void, private onPlay: () => void) {}

  get total(): number {
    return this.timeline.times.length;
  }

  /** Some of history doesn't exist yet. */
  get past(): boolean {
    return this.active && this.count < this.total;
  }

  /** The date it shows, in seconds. */
  get time(): number {
    return timeOf(this.timeline, Math.min(this.count, this.total));
  }

  /** Commits per second while playing. */
  get speed(): number {
    return this.total / playTime(this.total);
  }

  load(data: GraphData): void {
    const { past, time } = this;
    this.timeline = buildTimeline(data);
    this.playing = false;
    // The same date in the new history, or simply everything.
    this.count = past ? Math.max(1, countAt(this.timeline, time)) : this.total;
    this.changed();
  }

  play(): void {
    if (!this.total) return;
    const again = !this.past;
    this.active = true;
    this.playing = true;
    if (again) this.count = 1;
    if (again) this.onPlay();
    this.changed();
  }

  pause(): void {
    this.playing = false;
    this.changed();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(time: number): void {
    this.active = true;
    this.playing = false;
    this.count = Math.max(1, countAt(this.timeline, time));
    this.changed();
  }

  /** Closes the bar and brings everything back. */
  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.playing = false;
    this.count = this.total;
    this.changed();
  }

  /** Moves the clock. Returns true while something changes. */
  step(dt: number, motion: boolean): boolean {
    if (!this.active) return false;
    if (this.playing) {
      this.birth = motion ? this.speed * BIRTH : 1e-3;
      this.count += this.speed * dt;
      if (this.count >= this.total) {
        this.count = this.total;
        this.playing = false;
      }
      this.onChange?.();
      return true;
    }
    // Let the last flares burn out.
    if (this.birth <= 0.002) return false;
    this.birth *= Math.exp(-dt * 7);
    return true;
  }

  private changed(): void {
    this.wake();
    this.onChange?.();
  }
}
