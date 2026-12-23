/** The branch list: find a branch, fly to it, or hide it from the map. */
import { useMemo, useState } from 'preact/hooks';
import type { GraphData } from '../../core/types';
import { plural, shortTime } from './format';
import { Icon } from './icons';

interface Props {
  /** Lies over the history instead of next to it. */
  over: boolean;
  data: GraphData;
  colors: string[];
  focus: number;
  hidden: Set<number>;
  folded: string[];
  onFocus(chain: number): void;
  onToggleHidden(chain: number): void;
  onSetHidden(chains: number[], hide: boolean): void;
  onToggleFold(section: string): void;
  onGoToCommit(commit: number): void;
  /** Open pull request number per chain. */
  pulls: Map<number, number>;
  /** New commits per branch since your last visit. */
  fresh?: Map<number, number>;
  onContext(chain: number, x: number, y: number): void;
}

interface Section {
  id: string;
  title: string;
  chains: number[];
}

export function Sidebar(p: Props) {
  const [filter, setFilter] = useState('');
  const { data } = p;

  const sections = useMemo<Section[]>(() => {
    const byRecent = (a: number, b: number) => data.commits[data.chains[b].tip].time - data.commits[data.chains[a].tip].time;
    const all = data.chains.map((_, i) => i);
    const current = all.filter((i) => data.chains[i].isHead);
    const local = all.filter((i) => !data.chains[i].isHead && data.chains[i].nameSource === 'ref' && data.chains[i].kind === 'branch').sort(byRecent);
    // main first among local branches
    local.sort((a, b) => Number(data.chains[b].isMain) - Number(data.chains[a].isMain));
    const remote = all.filter((i) => !data.chains[i].isHead && data.chains[i].nameSource === 'ref' && data.chains[i].kind === 'remote').sort(byRecent);
    const merged = all.filter((i) => data.chains[i].nameSource === 'merge').sort(byRecent);
    return [
      { id: 'current', title: 'You are here', chains: current },
      { id: 'local', title: 'Branches', chains: local },
      { id: 'remote', title: 'Remote', chains: remote },
      { id: 'merged', title: 'Merged and deleted', chains: merged },
    ].filter((s) => s.chains.length);
  }, [data]);

  const tags = useMemo(() => data.refs.filter((r) => r.kind === 'tag').sort((a, b) => b.commit - a.commit), [data]);
  const q = filter.trim().toLowerCase();
  const match = (name: string) => !q || name.toLowerCase().includes(q);

  return (
    <aside class={`sidebar ${p.over ? 'drawer' : ''}`} aria-label="Branches">
      <div class="side-filter">
        <Icon name="search" size={14} />
        <input
          type="text"
          placeholder="Filter branches"
          aria-label="Filter branches"
          value={filter}
          onInput={(e) => setFilter((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => e.key === 'Escape' && setFilter('')}
          spellcheck={false}
        />
      </div>
      <div class="side-scroll">
        {sections.map((s) => {
          const rows = s.chains.filter((i) => match(data.chains[i].name));
          if (!rows.length) return null;
          const folded = !q && p.folded.includes(s.id);
          const allHidden = rows.every((i) => p.hidden.has(i));
          return (
            <section key={s.id} class="side-section">
              <div class="side-head">
                <button class="side-title" onClick={() => p.onToggleFold(s.id)} aria-expanded={!folded}>
                  <span class={`chev ${folded ? '' : 'open'}`}>
                    <Icon name="chevron" size={12} />
                  </span>
                  {s.title}
                  <span class="count">{rows.length}</span>
                </button>
                {s.id !== 'current' && (
                  <button
                    class="icon-btn small"
                    title={allHidden ? 'Show all on the map' : 'Hide all from the map'}
                    aria-label={allHidden ? `Show all ${s.title}` : `Hide all ${s.title}`}
                    onClick={() => p.onSetHidden(rows, !allHidden)}
                  >
                    <Icon name={allHidden ? 'eyeOff' : 'eye'} size={14} />
                  </button>
                )}
              </div>
              {!folded && (
                <ul>
                  {rows.map((i) => {
                    const ch = data.chains[i];
                    const hidden = p.hidden.has(i);
                    return (
                      <li key={i} class={`side-row ${p.focus === i ? 'active' : ''} ${hidden ? 'hidden' : ''}`}>
                        <button
                          class="side-main"
                          onClick={() => p.onFocus(p.focus === i ? -1 : i)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            p.onContext(i, e.clientX, e.clientY);
                          }}
                          title={ch.name}
                        >
                          <span class="dot" style={{ background: p.colors[i] }} />
                          <span class="name">{ch.name}</span>
                          {p.pulls.has(i) && <span class="pr-tag">#{p.pulls.get(i)}</span>}
                          {p.fresh?.has(i) && (
                            <span class="side-new" title={`${plural(p.fresh.get(i)!, 'new commit')} since your last visit`}>
                              +{p.fresh.get(i)}
                            </span>
                          )}
                          <span class="meta">{shortTime(data.commits[ch.tip].time)}</span>
                        </button>
                        {!ch.isHead && (
                          <button
                            class="icon-btn small eye"
                            title={hidden ? 'Show on the map' : 'Hide from the map'}
                            aria-label={hidden ? `Show ${ch.name}` : `Hide ${ch.name}`}
                            onClick={() => p.onToggleHidden(i)}
                          >
                            <Icon name={hidden ? 'eyeOff' : 'eye'} size={14} />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
        {tags.some((t) => match(t.name)) && (
          <section class="side-section">
            <div class="side-head">
              <button class="side-title" onClick={() => p.onToggleFold('tags')} aria-expanded={!p.folded.includes('tags')}>
                <span class={`chev ${!q && p.folded.includes('tags') ? '' : 'open'}`}>
                  <Icon name="chevron" size={12} />
                </span>
                Tags
                <span class="count">{tags.filter((t) => match(t.name)).length}</span>
              </button>
            </div>
            {(q || !p.folded.includes('tags')) && (
              <ul>
                {tags
                  .filter((t) => match(t.name))
                  .map((t) => (
                    <li key={t.name} class="side-row">
                      <button class="side-main" onClick={() => p.onGoToCommit(t.commit)} title={t.name}>
                        <span class="tag-icon">
                          <Icon name="tag" size={13} />
                        </span>
                        <span class="name">{t.name}</span>
                        <span class="meta">{shortTime(data.commits[t.commit].time)}</span>
                      </button>
                    </li>
                  ))}
              </ul>
            )}
          </section>
        )}
        {q && !sections.some((s) => s.chains.some((i) => match(data.chains[i].name))) && !tags.some((t) => match(t.name)) && (
          <p class="side-empty">No branch matches “{filter}”.</p>
        )}
      </div>
    </aside>
  );
}
