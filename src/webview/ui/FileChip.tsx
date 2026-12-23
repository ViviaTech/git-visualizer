/** One file's history: only the commits that changed it stay bright. This says which file, and walks through them. */
import { useMemo } from 'preact/hooks';
import type { GraphData } from '../../core/types';
import { plural } from './format';
import { Icon } from './icons';

export interface FileFilter {
  path: string;
  /** A commit that has the file, when HEAD may not. */
  from?: string;
}

export interface FileCommits {
  /** 1 for each commit that changed it. */
  mask: Uint8Array;
  /** Newest first, like the list. */
  list: number[];
}

/** Finds the commits that changed the file, without those in branches you hid. Null while git is looking. */
export function useFileCommits(graph: GraphData | null, hashes: Set<string> | null, hidden: Set<number>): FileCommits | null {
  return useMemo(() => {
    if (!graph || !hashes) return null;
    const found: FileCommits = { mask: new Uint8Array(graph.commits.length), list: [] };
    for (let i = graph.commits.length - 1; i >= 0; i--) {
      const { hash, chain } = graph.commits[i];
      if (!hashes.has(hash) || hidden.has(chain)) continue;
      found.mask[i] = 1;
      found.list.push(i);
    }
    return found;
  }, [graph, hashes, hidden]);
}

interface Props {
  file: FileFilter;
  found: FileCommits | null;
  onNext(): void;
  onStop(): void;
}

export function FileChip({ file, found, onNext, onStop }: Props) {
  return (
    <div class="focus-chip file-chip" role="group" aria-label="File history">
      <Icon name="file" size={14} />
      <span class="file-chip-name" title={file.path}>
        History of <strong>{file.path.slice(file.path.lastIndexOf('/') + 1)}</strong>
      </span>
      {found ? <span class="muted">{found.list.length ? plural(found.list.length, 'commit') : 'No commits here'}</span> : <span class="spinner small" />}
      {!!found?.list.length && (
        <button class="icon-btn small" title="Next commit that changed it (N)" aria-label="Next commit that changed it" onClick={onNext}>
          <Icon name="arrowDown" size={14} />
        </button>
      )}
      <button class="link" onClick={onStop}>
        Stop
      </button>
    </div>
  );
}
