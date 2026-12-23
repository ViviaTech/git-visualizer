/** The branch list: where you are, and every other branch growing out of main's line. Find one, fly to it, or hide it. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { barPart, branchSections, splitName } from '../../core/branchList';
import type { Distance } from '../../core/branches';
import type { Stash } from '../../core/types';
import type { Model } from '../map/model';
import { plural, relTime, shortTime, stashName } from './format';
import { Icon } from './icons';
import { Avatar, personKey } from './People';

const MIN_W = 220;
const MAX_W = 520;
const clampWidth = (w: number) => Math.round(Math.max(MIN_W, Math.min(MAX_W, w)));

interface Props {
  /** Lies over the history instead of next to it. */
  over: boolean;
  model: Model;
  focus: number;
  hidden: Set<number>;
  folded: string[];
  uncommitted: number;
  /** Photo URL per person key. */
  avatars: Map<string, string | null>;
  width: number;
  /** While dragging, and once more with `done` when you let go. No width means the usual one. */
  onWidth(width: number | undefined, done: boolean): void;
  onFocus(chain: number): void;
  onToggleHidden(chain: number): void;
  onSetHidden(chains: number[], hide: boolean): void;
  onToggleFold(section: string): void;
  onGoToCommit(commit: number): void;
  onOpenChanges(): void;
  /** Open pull request number per chain. */
  pulls: Map<number, number>;
  /** New commits per branch since your last visit. */
  fresh?: Map<number, number>;
  onContext(chain: number, x: number, y: number): void;
  stashes: Stash[];
  /** The hash of the one that shows. */
  stash: string | null;
  onStash(hash: string | null): void;
  onStashContext(hash: string, x: number, y: number): void;
}

/** "17 ahead, 175 behind main", as on the map. */
function farText(far: Distance | null): string {
  if (!far) return '';
  const parts = [far.ahead && `${far.ahead.toLocaleString('en')} ahead`, far.behind && `${far.behind.toLocaleString('en')} behind`].filter(Boolean);
  return parts.length ? `${parts.join(', ')} ${far.behind ? 'main' : 'of main'}` : 'Even with main';
}

export function Sidebar(p: Props) {
  const [filter, setFilter] = useState('');
  const { data, states, distances, colors } = p.model;
  const { chains, commits } = data;

  const sections = useMemo(() => branchSections(data, states), [data, states]);
  const tags = useMemo(() => data.refs.filter((r) => r.kind === 'tag').sort((a, b) => b.commit - a.commit), [data]);
  const trunk = colors[chains.findIndex((c) => c.isMain)];
  const q = filter.trim().toLowerCase();
  const match = (name: string) => !q || name.toLowerCase().includes(q);
  const isOpen = (id: string) => !!q || !p.folded.includes(id);

  const shown = sections.map((s) => ({ ...s, rows: s.chains.filter((i) => match(chains[i].name)) })).filter((s) => s.rows.length);
  const shownTags = tags.filter((t) => match(t.name));
  const shownStashes = p.stashes.filter((s) => match(`${stashName(s)} ${s.branch ?? ''}`));

  /** Only for branches with work main doesn't have. The others have nothing to compare. */
  const farOf = (i: number) => (states[i] === 'active' || states[i] === 'quiet' ? distances.of(i) : null);
  const max = { ahead: 0, behind: 0 };
  for (const s of shown) {
    if (!isOpen(s.id)) continue;
    for (const i of s.rows) {
      const far = farOf(i);
      max.ahead = Math.max(max.ahead, far?.ahead ?? 0);
      max.behind = Math.max(max.behind, far?.behind ?? 0);
    }
  }

  const head = (id: string, title: string, count: number, rows?: number[]) => {
    const allHidden = !!rows && rows.every((i) => p.hidden.has(i));
    return (
      <div class="side-head">
        <button class="side-title" onClick={() => p.onToggleFold(id)} aria-expanded={isOpen(id)}>
          <span class={`chev ${isOpen(id) ? 'open' : ''}`}>
            <Icon name="chevron" size={12} />
          </span>
          {title}
          <span class="count">{count}</span>
        </button>
        {rows && (
          <button
            class={`icon-btn small ${allHidden ? 'stay' : ''}`}
            title={allHidden ? 'Show all of these' : 'Hide all of these'}
            aria-label={allHidden ? `Show all: ${title}` : `Hide all: ${title}`}
            onClick={() => p.onSetHidden(rows, !allHidden)}
          >
            <Icon name={allHidden ? 'eyeOff' : 'eye'} size={14} />
          </button>
        )}
      </div>
    );
  };

  const row = (i: number, last: boolean) => {
    const ch = chains[i];
    const hidden = p.hidden.has(i);
    const done = states[i] === 'merged';
    const far = farOf(i);
    const tip = commits[ch.tip];
    const fresh = p.fresh?.get(i);
    const [folder, own] = splitName(ch.name);
    const about = [ch.name, farText(far) || (done ? 'Merged' : ''), `Last commit ${relTime(tip.time)} by ${tip.author}`, fresh ? `${plural(fresh, 'new commit')} since your last visit` : ''];
    const menu = (x: number, y: number) => p.onContext(i, x, y);
    return (
      <li
        key={i}
        class={`side-row ${p.focus === i ? 'active' : ''} ${hidden ? 'hidden' : ''} ${done ? 'done' : ''}`}
        style={{ '--c': colors[i] }}
        onContextMenu={(e) => {
          e.preventDefault();
          menu(e.clientX, e.clientY);
        }}
      >
        <button class="side-main" aria-pressed={p.focus === i} onClick={() => p.onFocus(p.focus === i ? -1 : i)} title={about.filter(Boolean).join('\n')}>
          <svg class="rail" width="24" height="30" viewBox="0 0 24 30" aria-hidden="true">
            {ch.isMain ? (
              <path class="trunk" d={last ? '' : 'M6 15V30'} />
            ) : (
              <>
                <path class="trunk" d={last ? 'M6 0V6' : 'M6 0V30'} />
                <path class="twig" d="M6 4C6 11 9 15 16 15" />
              </>
            )}
            <circle class="node" cx={ch.isMain ? 6 : 17} cy="15" r={ch.isMain ? 4.5 : 3.5} />
          </svg>
          <span class="name">
            {folder && <span class="folder">{folder}</span>}
            {own}
          </span>
          {p.pulls.has(i) && <span class="pr-tag">#{p.pulls.get(i)}</span>}
          {far && (
            <span class="far" aria-hidden="true">
              <i style={{ width: `${barPart(far.behind, max.behind) * 50}%` }} />
              <b style={{ width: `${barPart(far.ahead, max.ahead) * 50}%` }} />
            </span>
          )}
          {p.fresh && <span class="side-new">{fresh ? `+${fresh}` : ''}</span>}
          <span class="meta">{shortTime(tip.time)}</span>
        </button>
        <span class="side-acts">
          <button class="icon-btn small" title={hidden ? 'Show this branch' : 'Hide this branch'} aria-label={hidden ? `Show ${ch.name}` : `Hide ${ch.name}`} onClick={() => p.onToggleHidden(i)}>
            <Icon name={hidden ? 'eyeOff' : 'eye'} size={14} />
          </button>
          <button
            class="icon-btn small"
            title="Check out, merge and more"
            aria-label={`Actions for ${ch.name}`}
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              menu(r.left, r.bottom + 4);
            }}
          >
            <Icon name="more" size={14} />
          </button>
        </span>
      </li>
    );
  };

  return (
    <aside class={`sidebar ${p.over ? 'drawer' : ''} ${p.fresh ? 'has-new' : ''}`} style={{ '--trunk': trunk }} aria-label="Branches">
      <Here {...p} />
      <div class="side-filter">
        <Icon name="search" size={14} />
        <input
          type="text"
          placeholder="Filter branches and tags"
          aria-label="Filter branches and tags"
          value={filter}
          onInput={(e) => setFilter((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => e.key === 'Escape' && setFilter('')}
          spellcheck={false}
        />
        {filter && (
          <button class="icon-btn small" title="Clear (Esc)" aria-label="Clear the filter" onClick={() => setFilter('')}>
            <Icon name="close" size={12} />
          </button>
        )}
      </div>
      <div class="side-scroll">
        {/* On top, because they are easy to forget. */}
        {shownStashes.length > 0 && (
          <section class="side-section">
            {head('stashes', 'Stashes', shownStashes.length)}
            {isOpen('stashes') && (
              <ul>
                {shownStashes.map((s) => (
                  <li
                    key={s.hash}
                    class={`side-row ${p.stash === s.hash ? 'active' : ''}`}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      p.onStashContext(s.hash, e.clientX, e.clientY);
                    }}
                  >
                    <button
                      class="side-main"
                      aria-pressed={p.stash === s.hash}
                      onClick={() => p.onStash(p.stash === s.hash ? null : s.hash)}
                      title={`${stashName(s)}\nPut aside ${relTime(s.time)}${s.branch ? ` on ${s.branch}` : ''}`}
                    >
                      <span class="tag-icon">
                        <Icon name="stash" size={13} />
                      </span>
                      <span class="name">{stashName(s)}</span>
                      <span class="meta">{shortTime(s.time)}</span>
                    </button>
                    <span class="side-acts">
                      <button
                        class="icon-btn small"
                        title="Apply, delete and more"
                        aria-label={`Actions for ${stashName(s)}`}
                        aria-haspopup="menu"
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();
                          p.onStashContext(s.hash, r.left, r.bottom + 4);
                        }}
                      >
                        <Icon name="more" size={14} />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {shown.map((s) => (
          <section key={s.id} class="side-section">
            {head(s.id, s.title, s.rows.length, s.rows)}
            {isOpen(s.id) && <ul>{s.rows.map((i, n) => row(i, n === s.rows.length - 1))}</ul>}
          </section>
        ))}
        {shownTags.length > 0 && (
          <section class="side-section">
            {head('tags', 'Tags', shownTags.length)}
            {isOpen('tags') && (
              <ul>
                {shownTags.map((t) => (
                  <li key={t.name} class="side-row" style={{ '--c': colors[commits[t.commit].chain] }}>
                    <button class="side-main" onClick={() => p.onGoToCommit(t.commit)} title={`${t.name}\n${commits[t.commit].subject}`}>
                      <span class="tag-icon">
                        <Icon name="tag" size={13} />
                      </span>
                      <span class="name">{t.name}</span>
                      <span class="meta">{shortTime(commits[t.commit].time)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {q && !shown.length && !shownTags.length && !shownStashes.length && (
          <div class="side-empty">
            <p>No branch, tag or stash has “{filter.trim()}” in its name.</p>
            <button class="link" onClick={() => setFilter('')}>
              Clear the filter
            </button>
          </div>
        )}
      </div>
      {!p.over && <Grip width={p.width} onWidth={p.onWidth} />}
    </aside>
  );
}

/** The branch you are on, how far it is from main, and what you did last. */
function Here({ model, uncommitted, avatars, pulls, focus, onFocus, onGoToCommit, onOpenChanges, onContext }: Props) {
  const { data, distances, colors } = model;
  if (data.head < 0) return null;
  const c = data.commits[data.head];
  const ch = data.chains[c.chain];
  // With HEAD further back on the line, the distance of its tip would be wrong.
  const far = ch.isMain ? plural(ch.size, 'commit') : ch.tip === data.head ? farText(distances.of(c.chain)) : '';
  const name = data.headBranch ?? 'Detached HEAD';
  const pr = pulls.get(c.chain);
  return (
    <section class="side-here" style={{ '--c': colors[c.chain] }} aria-label="You are here">
      <button
        class="here-main"
        aria-pressed={focus === c.chain}
        title={focus === c.chain ? 'Show all branches' : `Show only ${ch.name}`}
        onClick={() => onFocus(focus === c.chain ? -1 : c.chain)}
        onContextMenu={(e) => {
          e.preventDefault();
          onContext(c.chain, e.clientX, e.clientY);
        }}
      >
        <span class="here-dot" />
        <span class="here-name">{name}</span>
        {pr && <span class="pr-tag">#{pr}</span>}
      </button>
      <p class="here-far">{data.headBranch ? far || 'You are here' : `On commit ${c.hash.slice(0, 7)}, not a branch`}</p>
      <button class="here-last" title="Go to this commit" onClick={() => onGoToCommit(data.head)}>
        <Avatar name={c.author} email={c.email} photo={avatars.get(personKey(c.author, c.email))} />
        <span class="here-commit">
          <span class="here-subject">{c.subject || '(no message)'}</span>
          <span class="here-who">
            {c.author}, {relTime(c.time)}
          </span>
        </span>
      </button>
      {uncommitted > 0 && (
        <button class="here-work" title="Open Source Control" onClick={onOpenChanges}>
          <span>{plural(uncommitted, 'uncommitted change')}</span>
          <Icon name="chevron" size={12} />
        </button>
      )}
    </section>
  );
}

/** The edge you drag to make the list wider. */
function Grip({ width, onWidth }: Pick<Props, 'width' | 'onWidth'>) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const last = useRef(width);
  last.current = width;
  const step = (to: number) => onWidth(clampWidth(to), true);
  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    onWidth(last.current, true);
  };
  useEffect(() => end, []);
  return (
    <div
      class="side-grip"
      role="separator"
      aria-orientation="vertical"
      aria-label="Width of the branch list"
      aria-valuenow={width}
      aria-valuemin={MIN_W}
      aria-valuemax={MAX_W}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, width };
      }}
      onPointerMove={(e) => drag.current && onWidth(clampWidth(drag.current.width + e.clientX - drag.current.x), false)}
      onPointerUp={end}
      onPointerCancel={end}
      onDblClick={() => onWidth(undefined, true)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        // Otherwise the arrows would also move through the history.
        e.preventDefault();
        e.stopPropagation();
        step(width + (e.key === 'ArrowRight' ? 16 : -16));
      }}
    />
  );
}
