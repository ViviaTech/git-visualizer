/**
 * The names at the right edge of the map: every line ends at one. They are real buttons
 * on top of the canvas, so the keyboard and screen readers get them too, and scrolling
 * them scrolls the rows.
 */
import { render } from 'preact';
import type { Overlap } from '../../core/overlap';
import { groundOf } from '../paint';
import { plural, shortTime } from '../ui/format';
import { Icon } from '../ui/icons';
import { Avatar } from '../ui/People';
import type { FlatMapState } from './controller';
import type { Model } from './model';
import { BELOW, type Lanes } from './render';
import { isFinished } from './rows';
import { inkOn, openPlate, quietInk, quietPlate, withAlpha, type Theme } from './theme';

/** Finished and quiet branches, which can be left off the map. */
export type Kind = 'merged' | 'quiet';

export interface NameRow {
  row: number;
  /** The middle, from the top of the rows. */
  y: number;
  name: string;
  /** Colours of the pill, as on the list. */
  plate: string;
  /** Only for the row you choose, and in high contrast. */
  edge: string;
  ink: string;
  /** Below the name. The short one is for a narrow map. */
  about: string;
  short: string;
  head: boolean;
  /** You chose this one. */
  on: boolean;
  /** You chose another one. */
  faded: boolean;
  pull?: number;
  /** New commits since your last visit. */
  fresh: number;
  /** Other branches that changed the same files, or only the one you chose. */
  overlaps: Overlap[];
  /** With people instead of branches. */
  person?: { email: string; photo: string | null | undefined };
}

export interface NamesState {
  rows: NameRow[];
  rowH: number;
  height: number;
  /** Extra space above the rows. */
  lift: number;
  /** Where the title above the quiet branches goes, or -1. */
  quietAt: number;
  narrow: boolean;
  /** You chose a branch. */
  focused: boolean;
  people: number;
  kinds: { kind: Kind; count: number; on: boolean }[];
}

export interface NamesCallbacks {
  onPick(row: number): void;
  onContext(row: number, x: number, y: number): void;
  onHover(row: number, y: number): void;
  onScroll(top: number): void;
  onWheel(e: WheelEvent): void;
  onKind(kind: Kind): void;
}

/** From this width there is room for "17 ahead, 175 behind". */
const WIDE = 196;

const ABOUT: Record<Kind, [string, string]> = { merged: ['Merged', 'that are finished'], quiet: ['Quiet', 'without commits for over a month'] };

export class Names {
  private readonly head = document.createElement('div');
  private readonly scroller = document.createElement('div');
  private lit = -1;

  constructor(
    host: HTMLElement,
    private readonly cb: NamesCallbacks,
  ) {
    this.head.className = 'names-head';
    this.scroller.className = 'names';
    this.scroller.setAttribute('role', 'group');
    host.append(this.head, this.scroller);
    this.scroller.addEventListener('scroll', () => cb.onScroll(this.scroller.scrollTop), { passive: true });
    this.scroller.addEventListener('wheel', (e) => cb.onWheel(e), { passive: false });
    this.scroller.addEventListener('pointermove', (e) => cb.onHover(this.rowOf(e.target), e.clientY));
    this.scroller.addEventListener('pointerleave', () => cb.onHover(-1, 0));
  }

  private rowOf(target: EventTarget | null): number {
    const el = (target as Element | null)?.closest<HTMLElement>('[data-row]');
    return el ? Number(el.dataset.row) : -1;
  }

  /** Follows the map. Gives back where it really is: there may be less to scroll. */
  scrollTo(top: number): number {
    if (Math.abs(this.scroller.scrollTop - top) >= 1) this.scroller.scrollTop = top;
    return this.scroller.scrollTop;
  }

  /** The row under the mouse, wherever the mouse is. */
  highlight(row: number): void {
    if (row === this.lit) return;
    this.lit = row;
    this.scroller.querySelector('.name-row.lit')?.classList.remove('lit');
    if (row >= 0) this.scroller.querySelector(`[data-row="${row}"]`)?.classList.add('lit');
  }

  place(left: number, width: number, top: number, headH: number): void {
    Object.assign(this.head.style, { left: `${left}px`, width: `${width}px`, top: `${top}px`, height: `${headH}px` });
    Object.assign(this.scroller.style, { left: `${left}px`, width: `${width}px`, top: `${top + headH}px` });
  }

  show(s: NamesState): void {
    const { cb } = this;
    this.scroller.setAttribute('aria-label', s.people ? 'People' : 'Branches on the map');
    render(
      s.people ? (
        <strong>{plural(s.people, 'person', 'people')}</strong>
      ) : s.kinds.length ? (
        s.kinds.map(({ kind, count, on }) => (
          <button key={kind} class="kind" aria-pressed={on} title={`${on ? 'Hide' : 'Show'} ${plural(count, 'branch', 'branches')} ${ABOUT[kind][1]}`} onClick={() => cb.onKind(kind)}>
            <Icon name={on ? 'eye' : 'eyeOff'} size={14} />
            <span>{ABOUT[kind][0]}</span>
            <span class="kind-count">{count}</span>
          </button>
        ))
      ) : (
        <strong>{s.rows.length === 1 ? 'Branch' : 'Branches'}</strong>
      ),
      this.head,
    );
    render(
      <div class={`names-in ${s.narrow ? 'narrow' : ''}`} style={{ height: `${s.height + s.lift}px` }}>
        {s.quietAt >= 0 && (
          <div class="names-title" style={{ top: `${s.lift + s.quietAt}px` }}>
            {s.narrow ? 'Quiet' : 'Quiet for over a month'}
          </div>
        )}
        {s.rows.map((r) => (
          <div
            key={r.row}
            data-row={r.row}
            class={`name-row ${r.head ? 'head' : ''} ${r.faded ? 'faded' : ''}`}
            style={{ top: `${s.lift + r.y + (r.person ? 0 : BELOW) - s.rowH / 2}px`, height: `${s.rowH}px`, '--plate': r.plate, '--edge': r.edge, '--ink': r.ink }}
            onContextMenu={(e) => {
              e.preventDefault();
              cb.onContext(r.row, e.clientX, e.clientY);
            }}
          >
            <button class="name-main" aria-pressed={r.on} onClick={() => cb.onPick(r.row)}>
              {r.person && <Avatar name={r.name} email={r.person.email} photo={r.person.photo} />}
              <span class="name-text">
                <span class="name-line">
                  <span class={r.person ? 'name-person' : 'pill'}>
                    <span>{r.name}</span>
                    {r.head && !s.narrow && <b>HEAD</b>}
                  </span>
                  {r.pull && <span class="pr-tag">#{r.pull}</span>}
                </span>
                <span class="name-about">
                  {r.fresh > 0 && <span class="name-new">{r.fresh} new</span>}
                  {s.narrow ? r.short : r.about}
                </span>
              </span>
            </button>
            {r.overlaps.length > 0 && <Shared list={r.overlaps} one={s.focused && !r.on} />}
            {!r.person && (
              <button
                class="icon-btn small name-more"
                title="Check out, merge and more"
                aria-label={`Actions for ${r.name}`}
                aria-haspopup="menu"
                onClick={(e) => {
                  const b = e.currentTarget.getBoundingClientRect();
                  cb.onContext(r.row, b.left, b.bottom + 4);
                }}
              >
                <Icon name="more" size={14} />
              </button>
            )}
          </div>
        ))}
      </div>,
      this.scroller,
    );
    const lit = this.lit;
    this.lit = -1;
    this.highlight(lit);
  }

  dispose(): void {
    render(null, this.head);
    render(null, this.scroller);
    this.head.remove();
    this.scroller.remove();
  }
}

/** Other work in progress on the same files: good to know before you merge. `one` is only about the branch you chose. */
function Shared({ list, one }: { list: Overlap[]; one: boolean }) {
  const text = one ? list[0].files : list.map((o) => `${o.name} (${plural(o.files.length, 'file')})`);
  const lines = [one ? `Files that ${list[0].name} changes too:` : 'Changes the same files as:', ...text.slice(0, 12)];
  if (text.length > 12) lines.push(`and ${text.length - 12} more`);
  return (
    <span class={`name-shared ${one ? 'one' : ''}`} title={lines.join('\n')}>
      <Icon name="overlap" size={13} />
      {one ? plural(text.length, 'file') : text.length}
    </span>
  );
}

interface Source {
  model: Model;
  state: FlatMapState;
  lanes: Lanes;
  theme: Theme;
  lift: number;
  /** New commits per row. */
  news: Map<number, number>;
  width: number;
  photos: Map<string, string | null>;
  mostPeople: number;
}

/** What to say at the end of each row. */
export function namesOf({ model, state: s, lanes, theme: t, lift, news, width, photos, mostPeople }: Source): NamesState {
  const { chains, commits } = model.data;
  const { rows } = lanes;
  const on = { bg: groundOf(t), dark: t.dark };
  const num = (n: number) => n.toLocaleString('en');

  const branch = (i: number): NameRow => {
    const ch = chains[i];
    const other = s.focus >= 0 && s.focus !== i;
    const shared = s.overlaps.get(i) ?? [];
    const overlaps = other ? shared.filter((o) => o.chain === s.focus) : shared;
    const c = model.colors[i];
    const quiet = model.states[i] === 'quiet';
    const last = shortTime(commits[ch.tip].time);
    const far = model.distances.of(i);
    const parts = far ? [far.ahead && `${num(far.ahead)} ahead`, far.behind && `${num(far.behind)} behind`].filter(Boolean) : [plural(ch.size, 'commit')];
    return {
      row: i,
      y: rows.y[i],
      name: ch.name,
      plate: ch.isHead ? c : quiet ? quietPlate(c, on) : openPlate(c, on),
      edge: t.plain ? withAlpha(c, 0.8) : 'transparent',
      ink: ch.isHead ? inkOn(c) : quiet ? quietInk(t) : t.fg,
      about: `${parts.join(', ') || 'Even with main'} · ${last}`,
      short: far && (far.ahead || far.behind) ? `↑${num(far.ahead)} ↓${num(far.behind)} · ${last}` : last,
      head: ch.isHead,
      on: s.focus === i,
      faded: other && !overlaps.length,
      pull: s.pulls.get(i),
      fresh: news.get(i) ?? 0,
      overlaps,
    };
  };

  const person = (row: number): NameRow => {
    const p = row < mostPeople ? s.people[row] : undefined;
    const list = lanes.commits[row];
    const last = list.length ? shortTime(commits[list[list.length - 1]].time) : '';
    return {
      row,
      y: rows.y[row],
      name: p?.name ?? plural(s.people.length - mostPeople, 'other person', 'other people'),
      plate: 'transparent',
      edge: 'transparent',
      ink: t.fg,
      about: [plural(list.length, 'commit'), last].filter(Boolean).join(' · '),
      short: [num(list.length), last].filter(Boolean).join(' · '),
      head: false,
      on: !!p && p.key === s.author,
      faded: !!s.author && p?.key !== s.author,
      fresh: news.get(row) ?? 0,
      overlaps: [],
      person: { email: p?.email ?? '', photo: p && photos.get(p.key) },
    };
  };

  const kinds = (['merged', 'quiet'] as const).map((kind) => ({
    kind,
    count: chains.filter((ch, i) => !ch.isHead && (kind === 'quiet' ? model.states[i] === 'quiet' : isFinished(model.states[i]))).length,
    on: !s.off.includes(kind),
  }));
  return {
    rows: rows.named.map(lanes.people ? person : branch),
    rowH: rows.rowH,
    height: rows.height,
    lift,
    quietAt: rows.quietAt,
    narrow: width < WIDE,
    focused: s.focus >= 0,
    people: lanes.people ? s.people.length : 0,
    kinds: kinds.filter((k) => k.count),
  };
}
