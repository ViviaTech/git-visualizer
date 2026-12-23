/** Says what the colours and sizes of pull request stars mean, and picks out one group. */
import type { Ref } from 'preact';
import type { Preferences } from '../../core/settings';
import { plural } from './format';
import type { PullStars } from './usePullStars';

interface Props {
  pulls: PullStars;
  colorBy: Preferences['starColor'];
  onColorBy(by: Preferences['starColor']): void;
  panel: Ref<HTMLDivElement>;
}

export function Legend({ pulls, colorBy, onColorBy, panel }: Props) {
  const { legend, group, progress, byFiles } = pulls;
  const tab = (by: Preferences['starColor'], label: string) => (
    <button
      class={colorBy === by ? 'on' : ''}
      aria-pressed={colorBy === by}
      onClick={() => {
        pulls.setGroup(null);
        onColorBy(by);
      }}
    >
      {label}
    </button>
  );
  return (
    <div class="legend" ref={panel} role="group" aria-label="Pull requests">
      <div class="legend-head">
        <span>Colour by</span>
        <div class="seg">
          {tab('folder', 'Folder')}
          {tab('author', 'Author')}
        </div>
      </div>
      {legend.length === 0 && <span class="muted small">Reading folders…</span>}
      <ul>
        {legend.map((g) => (
          <li key={g.key}>
            <button
              class={`legend-row ${group === g.key ? 'on' : group !== null ? 'off' : ''}`}
              aria-pressed={group === g.key}
              title={group === g.key ? 'Show all again' : `Show only ${g.label}: ${plural(g.count, 'pull request')}`}
              onClick={() => pulls.setGroup(group === g.key ? null : g.key)}
            >
              <span class="dot" style={{ background: g.color }} />
              <span class="legend-name">{g.label}</span>
              <span class="legend-count">{g.count.toLocaleString('en')}</span>
            </button>
          </li>
        ))}
      </ul>
      <span class="muted small">
        {byFiles ? 'Bigger star: more files changed' : progress < 1 ? `Bigger star: more lines changed (${Math.floor(progress * 100)}% read)` : 'Bigger star: more lines changed'}
      </span>
    </div>
  );
}
