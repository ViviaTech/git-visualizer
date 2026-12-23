/**
 * Plays history in the galaxy. Closed it is one button. Open, it shows when the work
 * was done, and you can drag to any date to see the galaxy as it was then.
 */
import { useEffect, useMemo, useReducer } from 'preact/hooks';
import { activity, type Timeline } from '../../core/replay';
import type { Replay } from '../galaxy/replay';
import { plural } from './format';
import { Icon } from './icons';

const SLICES = 120;
/** Steps of the slider. */
const STEPS = 1000;

const day = (unix: number) => new Date(unix * 1000).toLocaleDateString('en', { dateStyle: 'medium' });

/** One bar per slice of time. Square roots, so one busy week doesn't flatten the rest. */
function bars(timeline: Timeline): string {
  const counts = activity(timeline, SLICES);
  const top = Math.sqrt(Math.max(1, ...counts));
  return counts.map((c, i) => (c ? `M${i} 28h.7v-${(3 + (Math.sqrt(c) / top) * 23).toFixed(1)}h-.7z` : `M${i} 28h.7v-1h-.7z`)).join('');
}

export function ReplayBar({ replay }: { replay: Replay }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    replay.onChange = () => redraw(0);
    redraw(0);
    return () => {
      replay.onChange = null;
      replay.element = null;
    };
  }, [replay]);
  const { timeline, active, playing, total } = replay;
  const path = useMemo(() => (active ? bars(timeline) : ''), [timeline, active]);
  const keep = (el: HTMLElement | null) => {
    if (el) replay.element = el;
  };

  if (!active) {
    return (
      <div class="replay" ref={keep}>
        <button class="replay-start" title="Watch the galaxy grow from the first commit (P)" onClick={() => replay.play()}>
          <Icon name="play" size={14} />
          Replay history
        </button>
      </div>
    );
  }

  const { time } = replay;
  const span = timeline.end - timeline.start;
  const count = Math.min(total, Math.floor(replay.count));
  // When everything happened at the same moment, there are no dates to move along.
  const part = count >= total ? 1 : span > 0 ? (time - timeline.start) / span : count / total;
  const label = playing ? 'Pause' : replay.past ? 'Continue' : 'Replay from the start';
  const drawing = (done: boolean) => (
    <svg class={done ? 'done' : ''} viewBox={`0 0 ${SLICES} 28`} preserveAspectRatio="none" aria-hidden="true" style={done ? { clipPath: `inset(0 ${(1 - part) * 100}% 0 0)` } : undefined}>
      <path d={path} />
    </svg>
  );
  return (
    <div class="replay open" ref={keep} role="group" aria-label="Replay history">
      <button class="icon-btn" title={`${label} (P)`} aria-label={label} onClick={() => replay.toggle()}>
        <Icon name={playing ? 'pause' : 'play'} />
      </button>
      <div class="replay-track">
        {drawing(false)}
        {drawing(true)}
        <i style={{ left: `${part * 100}%` }} />
        <input
          type="range"
          min={0}
          max={STEPS}
          value={Math.round(part * STEPS)}
          disabled={span <= 0}
          aria-label="Date"
          aria-valuetext={`${day(time)}, ${plural(count, 'commit')}`}
          onInput={(e) => replay.seek(timeline.start + (Number(e.currentTarget.value) / STEPS) * span)}
          // Give the keyboard back, so flying works right after dragging.
          onPointerUp={(e) => e.currentTarget.blur()}
        />
      </div>
      <div class="replay-now">
        {day(time)}
        <span>{plural(count, 'commit')}</span>
      </div>
      <button class="icon-btn" title="Back to today (Esc)" aria-label="Close the replay" onClick={() => replay.stop()}>
        <Icon name="close" />
      </button>
    </div>
  );
}
