/**
 * The list for screen readers. The picture is a canvas, which says nothing to
 * them, so every row on screen is also an invisible option of a real listbox,
 * lying exactly on top of what is drawn.
 */
import type { Check, GraphData } from '../../core/types';
import { CHECK_TEXT, fullDate, plural } from '../ui/format';

interface About {
  /** It arrived since your last visit. */
  fresh?: boolean;
  stats: [number, number] | undefined;
  pull: number | undefined;
  /** What the tests said. */
  check?: Check | null;
  /** How many stashes were made here. */
  stashes?: number;
}

/** Everything a row shows, in words. The message comes first, because that's what you listen for. */
export function describeCommit(d: GraphData, i: number, about: About): string {
  const c = d.commits[i];
  const ch = d.chains[c.chain];
  const parts = [c.subject || 'No message', `${c.author}, ${fullDate(c.time)}`];
  if (about.fresh) parts.splice(1, 0, 'New');
  if (i === d.head) parts.push('HEAD, you are here');
  if (c.parents.length > 1) parts.push('Merge commit');
  if (ch.nameSource !== 'none') parts.push(`On ${ch.name}${ch.merged && !ch.isMain ? ', merged' : ''}`);
  if (i === ch.tip && about.pull) parts.push(`Pull request ${about.pull}`);
  const others = d.refs.filter((r) => r.commit === i && r.name !== ch.name);
  const tags = others.filter((r) => r.kind === 'tag').map((r) => r.name);
  const branches = others.filter((r) => r.kind !== 'tag').map((r) => r.name);
  if (branches.length) parts.push(`Also ${branches.join(', ')}`);
  if (tags.length) parts.push(`${tags.length === 1 ? 'Tag' : 'Tags'} ${tags.join(', ')}`);
  if (about.stashes) parts.push(plural(about.stashes, 'stash', 'stashes'));
  if (about.check) parts.push(CHECK_TEXT[about.check]);
  if (about.stats) parts.push(`${plural(about.stats[0], 'line')} added, ${about.stats[1].toLocaleString('en')} deleted`);
  return parts.join('. ');
}

export interface Row {
  /** 0 is the top of the list. */
  row: number;
  text: string;
  selected: boolean;
}

export class ListRows {
  readonly el = document.createElement('div');
  private options = new Map<number, HTMLElement>();

  constructor(
    private rowHeight: () => number,
    /** Where a row starts, from the top of the list. */
    private topOf: (row: number) => number,
    onPick: (row: number) => void,
    onMenu: (row: number, x: number, y: number) => void,
  ) {
    this.el.className = 'list-rows';
    this.el.setAttribute('role', 'listbox');
    this.el.setAttribute('aria-label', 'Commits, newest first');
    this.el.tabIndex = 0;
    this.el.addEventListener('click', (e) => {
      const option = (e.target as HTMLElement).closest<HTMLElement>('[role=option]');
      if (option) onPick(Number(option.dataset.row));
    });
    // The mouse goes through to the picture, so this is the menu key or Shift+F10.
    this.el.addEventListener('contextmenu', (e) => {
      const id = this.el.getAttribute('aria-activedescendant');
      const option = id && document.getElementById(id);
      if (!option) return;
      e.preventDefault();
      const r = option.getBoundingClientRect();
      onMenu(Number(option.dataset.row), r.left + 140, r.bottom);
    });
  }

  /** `rows` from top to bottom. Options that stay keep their element, so a screen reader doesn't lose its place. */
  show(rows: Row[], total: number, height: number): void {
    const keep = new Set(rows.map((r) => r.row));
    for (const [row, el] of this.options) {
      if (keep.has(row)) continue;
      el.remove();
      this.options.delete(row);
    }
    let before: Element | null = this.el.firstElementChild;
    let active = '';
    for (const r of rows) {
      let el = this.options.get(r.row);
      if (!el) {
        el = document.createElement('div');
        el.id = `list-row-${r.row}`;
        el.setAttribute('role', 'option');
        el.dataset.row = String(r.row);
        this.options.set(r.row, el);
        this.el.insertBefore(el, before);
      } else before = el.nextElementSibling;
      el.style.top = `${this.topOf(r.row)}px`;
      el.style.height = `${this.rowHeight()}px`;
      if (el.textContent !== r.text) el.textContent = r.text;
      el.setAttribute('aria-posinset', String(r.row + 1));
      el.setAttribute('aria-setsize', String(total));
      el.setAttribute('aria-selected', String(r.selected));
      if (r.selected) active = el.id;
    }
    this.el.style.height = `${height}px`;
    if (active) this.el.setAttribute('aria-activedescendant', active);
    else this.el.removeAttribute('aria-activedescendant');
  }
}
