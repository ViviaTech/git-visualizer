/** What you can do with the commit under the mouse, at the end of its row. The same is in its right-click menu. */
import { render } from 'preact';
import { Icon } from '../ui/icons';

export interface ActionsAt {
  /** Of the row, from the top of the list. */
  top: number;
  /** Space to the right edge of the list. */
  right: number;
  commit: number;
  hash: string;
  /** Another commit is selected. */
  canCompare: boolean;
}

export interface ActionCallbacks {
  onCopy(commit: number): void;
  onCompare(commit: number): void;
  onMore(commit: number, x: number, y: number): void;
}

export class RowActions {
  readonly el = document.createElement('div');
  private shown = '';

  constructor(private cb: ActionCallbacks) {
    this.el.className = 'list-actions';
    this.el.hidden = true;
    // Only for the mouse. With the keyboard, the menu key opens the same actions.
    this.el.setAttribute('aria-hidden', 'true');
  }

  show(at: ActionsAt | null): void {
    const key = JSON.stringify(at);
    if (key === this.shown) return;
    this.shown = key;
    this.el.hidden = !at;
    if (!at) return;
    this.el.style.top = `${at.top}px`;
    this.el.style.right = `${at.right}px`;
    render(
      <>
        <button tabIndex={-1} class="list-hash" title="Copy hash" onClick={() => this.cb.onCopy(at.commit)}>
          {at.hash.slice(0, 7)}
          <Icon name="copy" size={13} />
        </button>
        {at.canCompare && (
          <button tabIndex={-1} class="icon-btn small" title="Compare with the selected commit (Ctrl+click)" onClick={() => this.cb.onCompare(at.commit)}>
            <Icon name="compare" size={14} />
          </button>
        )}
        <button
          tabIndex={-1}
          class="icon-btn small"
          title="More actions (right-click)"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            this.cb.onMore(at.commit, r.left, r.bottom + 4);
          }}
        >
          <Icon name="more" size={14} />
        </button>
      </>,
      this.el,
    );
  }

  dispose(): void {
    render(null, this.el);
    this.el.remove();
  }
}
