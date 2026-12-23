/** Search with a results list: branches first, then commits by message or hash. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { GraphData } from '../../core/types';
import { shortTime } from './format';
import { Icon } from './icons';

interface Props {
  data: GraphData | null;
  colors: string[];
  focusKey: number;
  onPickChain(i: number): void;
  onPickCommit(i: number): void;
}

type Result = { chain: number } | { commit: number };

export function Search({ data, colors, focusKey, onPickChain, onPickCommit }: Props) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  // The app asks for focus (the "/" shortcut) by bumping focusKey.
  useEffect(() => {
    if (focusKey) {
      input.current?.focus();
      input.current?.select();
    }
  }, [focusKey]);

  const results = useMemo<Result[]>(() => {
    const s = q.trim().toLowerCase();
    if (!data || !s) return [];
    const out: Result[] = [];
    data.chains
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.nameSource !== 'none' && c.name.toLowerCase().includes(s))
      .sort((a, b) => Number(b.c.nameSource === 'ref') - Number(a.c.nameSource === 'ref') || data.commits[b.c.tip].time - data.commits[a.c.tip].time)
      .slice(0, 6)
      .forEach(({ i }) => out.push({ chain: i }));
    const hex = /^[0-9a-f]{4,}$/.test(s);
    let n = 0;
    for (let i = data.commits.length - 1; i >= 0 && n < 8; i--) {
      const c = data.commits[i];
      if ((hex && c.hash.startsWith(s)) || c.subject.toLowerCase().includes(s) || c.author.toLowerCase().includes(s)) {
        out.push({ commit: i });
        n++;
      }
    }
    return out;
  }, [q, data]);

  useEffect(() => setActive(0), [q]);

  const pick = (r: Result) => {
    if ('chain' in r) onPickChain(r.chain);
    else onPickCommit(r.commit);
    setOpen(false);
    input.current?.blur();
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(results.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter' && results[active]) {
      e.preventDefault();
      pick(results[active]);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      if (q) setQ('');
      else input.current?.blur();
    }
  };

  const branchCount = results.filter((r) => 'chain' in r).length;

  return (
    <div class="search">
      <Icon name="search" size={14} />
      <input
        ref={input}
        type="text"
        title="Search (/)"
        placeholder="Search branches, commits, authors or hashes"
        aria-label="Search branches, commits, authors or hashes"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls="search-results"
        value={q}
        spellcheck={false}
        onInput={(e) => {
          setQ((e.target as HTMLInputElement).value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKey}
      />
      {!q && <kbd class="search-kbd">/</kbd>}
      {open && q.trim() && data && (
        <div class="search-results" id="search-results" role="listbox">
          {results.length === 0 && <div class="sr-empty">Nothing matches “{q.trim()}”. Try part of a branch name, a word from a commit message, or a hash.</div>}
          {results.map((r, i) => {
            const header =
              i === 0 && 'chain' in r ? 'Branches' : i === branchCount && 'commit' in r ? 'Commits' : null;
            return (
              <div key={'chain' in r ? `b${r.chain}` : `c${r.commit}`}>
                {header && <div class="sr-head">{header}</div>}
                <button
                  class={`sr-row ${i === active ? 'active' : ''}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(r)}
                >
                  {'chain' in r ? (
                    <>
                      <span class="dot" style={{ background: colors[r.chain] }} />
                      <span class="sr-main">{data.chains[r.chain].name}</span>
                      <span class="sr-meta">{data.chains[r.chain].merged ? 'merged' : data.chains[r.chain].kind === 'remote' ? 'remote' : 'branch'}</span>
                    </>
                  ) : (
                    <>
                      <code class="sr-hash">{data.commits[r.commit].hash.slice(0, 7)}</code>
                      <span class="sr-main">{data.commits[r.commit].subject}</span>
                      <span class="sr-meta">
                        {data.commits[r.commit].author.split(' ')[0]} · {shortTime(data.commits[r.commit].time)}
                      </span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
