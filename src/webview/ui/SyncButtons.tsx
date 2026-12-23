/** Push and pull the branch you are on, with how many commits are waiting on each side. */
import type { Sync } from '../../core/types';
import { plural } from './format';
import { Icon } from './icons';

interface Props {
  sync: Sync;
  branch: string;
  /** What is happening now. */
  busy: 'push' | 'pull' | null;
  onSync(way: 'push' | 'pull'): void;
}

export function SyncButtons({ sync, branch, busy, onSync }: Props) {
  const { upstream, remote, ahead, behind } = sync;
  if (!upstream) {
    const title = `${branch} is only on this computer. Publish it to ${remote}`;
    return (
      <div class="sync" role="group" aria-label="Sync">
        <button class="some" disabled={!!busy} title={title} aria-label={title} onClick={() => onSync('push')}>
          {busy ? <span class="spinner small" /> : <Icon name="publish" size={14} />}
          <span class="sync-word">Publish</span>
        </button>
      </div>
    );
  }
  const button = (way: 'push' | 'pull', n: number, title: string) => (
    <button class={n ? 'some' : ''} disabled={!!busy || (way === 'push' && !n)} title={title} aria-label={title} onClick={() => onSync(way)}>
      {busy === way ? <span class="spinner small" /> : <Icon name={way === 'pull' ? 'arrowDown' : 'arrowUp'} size={14} />}
      {n > 0 && <span>{n > 999 ? '999+' : n}</span>}
    </button>
  );
  return (
    <div class="sync" role="group" aria-label={`Sync with ${upstream}`}>
      {button('pull', behind, behind ? `Pull ${plural(behind, 'commit')} from ${upstream}` : `Check ${upstream} for new commits and pull them`)}
      {button('push', ahead, ahead ? `Push ${plural(ahead, 'commit')} to ${upstream}` : `Nothing to push to ${upstream}`)}
    </div>
  );
}
