/** The right-hand panel when two commits are compared. */
import type { CompareResult, GraphData } from '../../core/types';
import { FileList } from './Details';
import { fullDate, plural, relTime } from './format';
import { Icon } from './icons';
import { post } from './vscode';

interface Props {
  data: GraphData;
  colors: string[];
  /** Commit indices, older first. */
  older: number;
  newer: number;
  result: CompareResult | undefined;
  /** Why the comparison couldn't be read. */
  error: string | undefined;
  onRetry(): void;
  onClose(): void;
  onGoTo(commit: number): void;
  /** Show every commit that changed a file. */
  onHistory(path: string, from?: string): void;
}

export function Compare({ data, colors, older, newer, result, error, onRetry, onClose, onGoTo, onHistory }: Props) {
  const a = data.commits[older];
  const b = data.commits[newer];
  const files = result?.files;
  const added = (files ?? []).reduce((n, f) => n + (f.added ?? 0), 0);
  const deleted = (files ?? []).reduce((n, f) => n + (f.deleted ?? 0), 0);
  const days = Math.round(Math.abs(b.time - a.time) / 86400);

  const card = (i: number, role: string) => {
    const c = data.commits[i];
    return (
      <button class="cmp-card" onClick={() => onGoTo(i)} title={`Go to this commit · ${fullDate(c.time)}`}>
        <span class="cmp-role">{role}</span>
        <span class="cmp-line">
          <span class="dot" style={{ background: colors[c.chain] }} />
          <code>{c.hash.slice(0, 7)}</code>
          <span class="cmp-subject">{c.subject || '(no message)'}</span>
        </span>
        <span class="cmp-meta">
          {data.chains[c.chain].name} · {c.author} · {relTime(c.time)}
        </span>
      </button>
    );
  };

  return (
    <aside class="details" aria-label="Compare commits">
      <header class="d-top">
        <span class="d-kicker">Compare</span>
        <button class="icon-btn" onClick={onClose} title="Stop comparing (Esc)" aria-label="Stop comparing">
          <Icon name="close" />
        </button>
      </header>
      <div class="d-scroll">
        <div class="cmp">
          {card(older, 'From (older)')}
          <div class="cmp-arrow">
            <Icon name="arrowDown" size={14} />
            <span>{days === 0 ? 'same day' : `${plural(days, 'day')} later`}</span>
          </div>
          {card(newer, 'To (newer)')}
        </div>
        <p class="muted small cmp-help">Ctrl+click another commit to change the second one.</p>

        <div class="d-files-head">
          <span>{files ? `${plural(files.length, 'file')} changed` : 'Changes'}</span>
          {files && files.length > 0 && (
            <span>
              <span class="add">+{added}</span> <span class="del">−{deleted}</span>
            </span>
          )}
        </div>
        <FileList files={files} error={error} onRetry={onRetry} onOpen={(f) => post({ type: 'openDiff', hash: b.hash, firstParent: a.hash, path: f.path, oldPath: f.oldPath })} onHistory={(f) => onHistory(f.path, b.hash)} />
        <button class="btn secondary block" onClick={() => post({ type: 'copy', text: `${a.hash.slice(0, 7)}..${b.hash.slice(0, 7)}`, label: 'range' })}>
          <Icon name="copy" size={14} /> Copy range {a.hash.slice(0, 7)}..{b.hash.slice(0, 7)}
        </button>
      </div>
    </aside>
  );
}
