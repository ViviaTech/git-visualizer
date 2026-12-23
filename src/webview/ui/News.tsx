/** What's new since your last visit: a short summary that stays until you've seen it. */
import { useMemo } from 'preact/hooks';
import type { GraphData } from '../../core/types';
import type { News } from '../../core/visits';
import { plural, sinceLabel } from './format';
import { Icon } from './icons';

export interface Fresh {
  since: number;
  /** 1 for each new commit. */
  mask: Uint8Array;
  /** Newest first, like the list. */
  list: number[];
  /** New commits per branch. */
  perChain: Map<number, number>;
}

/** Finds the new commits on the map. Null when there are none, or only in branches you hid. */
export function useFresh(graph: GraphData | null, news: News | null, hidden: Set<number>): Fresh | null {
  return useMemo(() => {
    if (!graph || !news?.hashes.length) return null;
    const hashes = new Set(news.hashes);
    const fresh: Fresh = { since: news.since, mask: new Uint8Array(graph.commits.length), list: [], perChain: new Map() };
    for (let i = graph.commits.length - 1; i >= 0; i--) {
      const { hash, chain } = graph.commits[i];
      if (!hashes.has(hash) || hidden.has(chain)) continue;
      fresh.mask[i] = 1;
      fresh.list.push(i);
      fresh.perChain.set(chain, (fresh.perChain.get(chain) ?? 0) + 1);
    }
    return fresh.list.length ? fresh : null;
  }, [graph, news, hidden]);
}

/** "Ana", "Ana and Rui", "Ana, Rui and 3 more": who did most comes first. */
function byWhom(graph: GraphData, list: number[]): string {
  const count = new Map<string, number>();
  for (const i of list) count.set(graph.commits[i].author, (count.get(graph.commits[i].author) ?? 0) + 1);
  const names = [...count].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  if (names.length < 3) return names.join(' and ');
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

interface Props {
  graph: GraphData;
  fresh: Fresh;
  /** Everything else is faded. */
  only: boolean;
  onOnly(on: boolean): void;
  onNext(): void;
  onSeen(): void;
}

export function NewsChip({ graph, fresh, only, onOnly, onNext, onSeen }: Props) {
  return (
    <div class="focus-chip news" role="group" aria-label="New since your last visit">
      <span class="news-dot" />
      <span>
        <strong>{plural(fresh.list.length, 'new commit')}</strong> {sinceLabel(fresh.since)}
      </span>
      <span class="news-who muted">{byWhom(graph, fresh.list)}</span>
      <button class="link" aria-pressed={only} title="Fade everything that isn't new" onClick={() => onOnly(!only)}>
        {only ? 'Show all' : 'Highlight'}
      </button>
      <button class="icon-btn small" title="Next new commit (N)" aria-label="Next new commit" onClick={onNext}>
        <Icon name="arrowDown" size={14} />
      </button>
      <button class="icon-btn small" title="Mark as seen" aria-label="Mark as seen" onClick={onSeen}>
        <Icon name="check" size={14} />
      </button>
    </div>
  );
}
