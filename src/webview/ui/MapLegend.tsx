/** Says what the kinds of branches on the map are, and shows or hides each of them. */
import type { BranchState } from '../../core/branches';
import { plural } from './format';

export type Kind = Extract<BranchState, 'active' | 'quiet' | 'merged'>;

const KINDS: { kind: Kind; name: string; about: string }[] = [
  { kind: 'active', name: 'Active', about: 'with commits in the last month' },
  { kind: 'quiet', name: 'Quiet', about: 'without commits for over a month' },
  { kind: 'merged', name: 'Merged', about: 'already merged' },
];

const MARKS: Record<Kind, preact.JSX.Element> = {
  active: <path class="mk-active" d="M4 7h16" />,
  quiet: <path class="mk-quiet" d="M4 7h16" />,
  merged: <path class="mk-merged" d="M1 12c4 0 2-9 6-9h10c4 0 2 9 6 9" />,
};

interface Props {
  states: BranchState[];
  off: string[];
  onToggle(kind: Kind): void;
}

export function MapLegend({ states, off, onToggle }: Props) {
  const kinds = KINDS.map((k) => ({ ...k, count: states.filter((s) => s === k.kind).length })).filter((k) => k.count);
  if (!kinds.length) return null;
  return (
    <div class="map-legend" role="group" aria-label="Branches on the map">
      {kinds.map(({ kind, name, about, count }) => {
        const on = !off.includes(kind);
        return (
          <button key={kind} class={on ? '' : 'off'} aria-pressed={on} title={`${on ? 'Hide' : 'Show'} ${plural(count, 'branch', 'branches')} ${about}`} onClick={() => onToggle(kind)}>
            <svg class="mk" viewBox="0 0 24 14" width="24" height="14" aria-hidden="true">
              {MARKS[kind]}
              {kind !== 'merged' && <circle class={`mk-${kind}`} cx="5" cy="7" r="3" />}
            </svg>
            {name}
            <span class="legend-count">{count}</span>
          </button>
        );
      })}
    </div>
  );
}
