/** The panel on the right that shows one stash: what is in it, and how to get it back. */
import type { CommitDetails, GraphData, Stash } from '../../core/types';
import { FileList } from './Details';
import { fullDate, plural, relTime, stashName } from './format';
import { Icon } from './icons';
import { post } from './vscode';

interface Props {
  data: GraphData;
  stash: Stash;
  /** The commit it was made on, or -1 when that isn't loaded. */
  base: number;
  /** The colour of that commit's branch. */
  color: string | undefined;
  details: CommitDetails | undefined;
  /** Why the changes couldn't be read. */
  error: string | undefined;
  onRetry(): void;
  onClose(): void;
  onGoTo(commit: number): void;
  /** Show every commit that changed a file. */
  onHistory(path: string, from?: string): void;
}

export function StashPanel({ data, stash, base, color, details, error, onRetry, onClose, onGoTo, onHistory }: Props) {
  const files = details?.files;
  const added = (files ?? []).reduce((n, f) => n + (f.added ?? 0), 0);
  const deleted = (files ?? []).reduce((n, f) => n + (f.deleted ?? 0), 0);
  const run = (kind: 'stashApply' | 'stashPop' | 'stashDrop') => post({ type: 'action', action: { kind, hash: stash.hash } });
  return (
    <aside class="details" aria-label="Stash" style={{ '--c': color }}>
      <header class="d-top">
        <span class="d-kicker">Stash</span>
        <button class="icon-btn" onClick={onClose} title="Close (Esc)" aria-label="Close stash">
          <Icon name="close" />
        </button>
      </header>
      <div class="d-scroll" key={stash.hash}>
        <h2 class="d-title">{stashName(stash)}</h2>
        <p class="d-when stash-when" title={fullDate(stash.time)}>
          Put aside {relTime(stash.time)}
          {stash.branch && ' on '}
          {stash.branch && <strong>{stash.branch}</strong>}
        </p>
        {base >= 0 && (
          <button class="b-merge" title="Go to this commit" onClick={() => onGoTo(base)}>
            <Icon name="branch" size={14} />
            <span>On top of “{data.commits[base].subject || '(no message)'}”</span>
          </button>
        )}
        <div class="b-actions">
          <button class="btn" title="Put these changes back in your files, and keep the stash" onClick={() => run('stashApply')}>
            Apply
          </button>
          <button class="btn secondary" title="Put these changes back in your files, then delete the stash" onClick={() => run('stashPop')}>
            Apply and delete
          </button>
          <button class="btn secondary" title="Throw these changes away" onClick={() => run('stashDrop')}>
            Delete…
          </button>
        </div>
        <div class="d-files-head">
          <span>{files ? `${plural(files.length, 'file')} changed` : 'Changes'}</span>
          {files && files.length > 0 && (
            <span>
              <span class="add">+{added}</span> <span class="del">−{deleted}</span>
            </span>
          )}
        </div>
        <FileList
          files={files}
          error={error}
          onRetry={onRetry}
          onOpen={(f) => post({ type: 'openDiff', hash: f.at ?? stash.hash, firstParent: f.at ? undefined : stash.base, path: f.path, oldPath: f.oldPath })}
          onHistory={(f) => onHistory(f.oldPath ?? f.path, stash.base)}
        />
      </div>
    </aside>
  );
}
