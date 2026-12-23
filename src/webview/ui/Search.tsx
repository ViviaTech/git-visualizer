/** Search with a results list: branches first, then files, then commits by message, author or hash. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { GraphData } from '../../core/types';
import { matchFiles } from './files';
import { shortTime } from './format';
import { Icon } from './icons';

interface Props {
  data: GraphData | null;
  colors: string[];
  focusKey: number;
  onPickChain(i: number): void;
  onPickCommit(i: number): void;
  /** Paths of the files in the repository. Null until they were asked for. */
  files: string[] | null;
  onNeedFiles(): void;
  onPickFile(path: string): void;
}

type Result = { chain: number } | { file: string } | { commit: number };
const headingOf = (r: Result | undefined) => (!r ? '' : 'chain' in r ? 'Branches' : 'file' in r ? 'File history' : 'Commits');

export function Search({ data, colors, focusKey, onPickChain, onPickCommit, files, onNeedFiles, onPickFile }: Props) {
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
    // One letter is in almost every path.
    if (files && s.length > 1) matchFiles(files, s, 4).forEach((file) => out.push({ file }));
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
  }, [q, data, files]);

  useEffect(() => setActive(0), [q]);

  const pick = (r: Result) => {
    if ('chain' in r) onPickChain(r.chain);
    else if ('file' in r) onPickFile(r.file);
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

  return (
    <div class="search">
      <Icon name="search" size={14} />
      <input
        ref={input}
        type="text"
        title="Search (/)"
        placeholder="Search branches, commits, files or authors"
        aria-label="Search branches, commits, files or authors"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls="search-results"
        value={q}
        spellcheck={false}
        onInput={(e) => {
          setQ((e.target as HTMLInputElement).value);
          setOpen(true);
        }}
        onFocus={() => {
          setOpen(true);
          onNeedFiles();
        }}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKey}
      />
      {!q && <kbd class="search-kbd">/</kbd>}
      {open && q.trim() && data && (
        <div class="search-results" id="search-results" role="listbox">
          {results.length === 0 && <div class="sr-empty">Nothing matches “{q.trim()}”. Try part of a branch or file name, a word from a commit message, or a hash.</div>}
          {results.map((r, i) => {
            const header = headingOf(r) === headingOf(results[i - 1]) ? null : headingOf(r);
            return (
              <div key={'chain' in r ? `b${r.chain}` : 'file' in r ? `f${r.file}` : `c${r.commit}`}>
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
                  ) : 'file' in r ? (
                    <>
                      <Icon name="file" size={14} />
                      <span class="sr-main">{r.file.slice(r.file.lastIndexOf('/') + 1)}</span>
                      <span class="sr-meta sr-dir">{r.file.slice(0, Math.max(0, r.file.lastIndexOf('/')))}</span>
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
