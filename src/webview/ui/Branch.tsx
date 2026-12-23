/** The panel on the right that shows one branch: how far it is, who works on it, what it changed, and what else touches that. */
import { useMemo } from 'preact/hooks';
import type { Overlap } from '../../core/overlap';
import type { Check, CompareResult, PullRequest } from '../../core/types';
import type { Model } from '../map/model';
import { CheckChip } from './Check';
import { FileList } from './Details';
import { fullDate, plural, relTime, shortTime } from './format';
import { Icon } from './icons';
import type { MenuItem } from './Menu';
import { Avatar, personKey } from './People';
import { post } from './vscode';

interface Props {
  model: Model;
  index: number;
  pull: PullRequest | undefined;
  /** New commits since your last visit. */
  fresh: number;
  /** Everything it changed. Null when there is nothing to compare with. */
  range: { from: string; to: string } | null;
  result: CompareResult | undefined;
  /** Why the changes couldn't be read. */
  error: string | undefined;
  onRetry(): void;
  overlaps: Overlap[];
  /** Photo URL per person key. */
  avatars: Map<string, string | null>;
  actions: MenuItem[];
  onClose(): void;
  onGoTo(commit: number): void;
  onFocus(chain: number): void;
  /** What the tests said about its newest commit. */
  check?: Check | null;
  /** "owner/repo" on GitHub. */
  repo?: string;
  /** Show every commit that changed a file. */
  onHistory(path: string, from?: string): void;
}

/** Commits listed before a button for the rest of them. */
const LISTED = 12;
/** Files named under another branch. */
const NAMED = 3;

export function Branch({ model, index, pull, fresh, range, result, error, onRetry, overlaps, avatars, actions, onClose, onGoTo, onFocus, check, repo, onHistory }: Props) {
  const { data, states, ends, colors } = model;
  const ch = data.chains[index];
  const state = states[index];
  const main = data.chains.find((c) => c.isMain)?.name ?? 'main';
  const own = model.commitsOf[index];
  const far = state === 'merged' ? null : model.distances.of(index);
  const merge = state === 'merged' && ends.into[index] >= 0 ? data.commits[ends.into[index]] : null;
  const files = result?.files;
  const added = (files ?? []).reduce((n, f) => n + (f.added ?? 0), 0);
  const deleted = (files ?? []).reduce((n, f) => n + (f.deleted ?? 0), 0);

  const who = useMemo(() => {
    const found = new Map<string, { key: string; name: string; email: string; count: number }>();
    for (const i of own) {
      const { author: name, email } = data.commits[i];
      const key = personKey(name, email);
      const p = found.get(key);
      if (p) p.count++;
      else found.set(key, { key, name, email, count: 1 });
    }
    return [...found.values()].sort((a, b) => b.count - a.count);
  }, [data, own]);
  const names = who.length < 3 ? who.map((p) => p.name).join(' and ') : `${who[0].name}, ${who[1].name} and ${who.length - 2} more`;

  const run = (label: RegExp) => actions.find((a): a is Exclude<MenuItem, 'sep'> => a !== 'sep' && label.test(a.label));
  const checkout = run(/^Check out/);
  const into = run(/^Merge into/);
  const kind = { main: 'Main branch', active: 'Branch', quiet: 'Quiet branch', merged: 'Merged branch', loose: 'Only a tag' }[state];

  return (
    <aside class="details" aria-label="Branch details" style={{ '--c': colors[index] }}>
      <header class="d-top">
        <span class="d-kicker">{kind}</span>
        <button class="icon-btn" onClick={onClose} title="Show all branches (Esc)" aria-label="Show all branches">
          <Icon name="close" />
        </button>
      </header>
      <div class="d-scroll" key={index}>
        <h2 class="d-title">{ch.name}</h2>
        <div class="d-person">
          <span class="b-faces">
            {who.slice(0, 3).map((p) => (
              <Avatar key={p.key} name={p.name} email={p.email} photo={avatars.get(p.key)} big />
            ))}
          </span>
          <div>
            <div class="d-name">{names}</div>
            <div class="d-when" title={fullDate(data.commits[ch.tip].time)}>
              Last commit {relTime(data.commits[ch.tip].time)}
            </div>
          </div>
        </div>

        {(ch.isHead || pull || fresh > 0 || check) && (
          <div class="d-chips">
            {ch.isHead && <span class="chip here">HEAD, you are here</span>}
            {pull && (
              <button class="chip pr" title={`Open pull request on GitHub: ${pull.title}`} onClick={() => post({ type: 'openUrl', url: pull.url })}>
                <Icon name="pr" size={12} />#{pull.number}
              </button>
            )}
            {check && <CheckChip check={check} repo={repo} hash={data.commits[ch.tip].hash} />}
            {fresh > 0 && <span class="chip">{plural(fresh, 'new commit')}</span>}
          </div>
        )}

        {far && (
          <dl class="tip-far b-far">
            <dt>↑ {far.ahead.toLocaleString('en')}</dt>
            <dd>
              {far.ahead === 1 ? 'commit' : 'commits'} not on {main} yet
            </dd>
            <dt>↓ {far.behind.toLocaleString('en')}</dt>
            <dd>
              {far.behind === 1 ? 'commit' : 'commits'} on {main} missing here
            </dd>
          </dl>
        )}
        {merge && (
          <button class="b-merge" title="Go to the merge" onClick={() => onGoTo(ends.into[index])}>
            <Icon name="merge" size={14} />
            <span>
              Merged into <strong>{data.chains[merge.chain].name}</strong> {relTime(merge.time)} by {merge.author}
            </span>
          </button>
        )}

        {(checkout || into) && (
          <div class="b-actions">
            {checkout && (
              <button class="btn" title={checkout.label} onClick={() => checkout.run()}>
                Check out
              </button>
            )}
            {into && state !== 'merged' && (
              <button class="btn secondary" title={into.label} onClick={() => into.run()}>
                {into.label}
              </button>
            )}
          </div>
        )}

        {overlaps.length > 0 && (
          <section class="b-shared">
            <div class="d-files-head">
              <span>Changes the same files as</span>
            </div>
            <ul class="b-list">
              {overlaps.slice(0, 6).map((o) => (
                <li key={o.chain}>
                  <button title={`Show ${o.name}. Both change:\n${o.files.slice(0, 20).join('\n')}`} onClick={() => onFocus(o.chain)}>
                    <span class="dot" style={{ background: colors[o.chain] }} />
                    <span class="b-text">
                      <span>{o.name}</span>
                      <span class="b-sub">
                        {o.files
                          .slice(0, NAMED)
                          .map((f) => f.slice(f.lastIndexOf('/') + 1))
                          .join(', ')}
                        {o.files.length > NAMED && ` and ${o.files.length - NAMED} more`}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {overlaps.length > 6 && <p class="muted small">And {plural(overlaps.length - 6, 'other branch', 'other branches')}.</p>}
          </section>
        )}

        <div class="d-files-head">
          <span>{plural(own.length, 'commit')}</span>
        </div>
        <ul class="b-list">
          {own
            .slice(-LISTED)
            .reverse()
            .map((i) => {
              const c = data.commits[i];
              return (
                <li key={c.hash}>
                  <button title={`${c.author}, ${fullDate(c.time)}`} onClick={() => onGoTo(i)}>
                    <Avatar name={c.author} email={c.email} photo={avatars.get(personKey(c.author, c.email))} />
                    <span class="b-text">
                      <span>{c.subject || '(no message)'}</span>
                    </span>
                    <span class="b-when">{shortTime(c.time)}</span>
                  </button>
                </li>
              );
            })}
        </ul>
        {own.length > LISTED && (
          <button class="link b-more" onClick={() => onGoTo(own[own.length - LISTED - 1])}>
            {plural(own.length - LISTED, 'older commit')}
          </button>
        )}

        {range && (
          <>
            <div class="d-files-head b-files">
              <span>{files ? `${plural(files.length, 'file')} changed` : 'Changes'}</span>
              {files && files.length > 0 && (
                <span>
                  <span class="add">+{added}</span> <span class="del">−{deleted}</span>
                </span>
              )}
            </div>
            <FileList files={files} error={error} onRetry={onRetry} onOpen={(f) => post({ type: 'openDiff', hash: range.to, firstParent: range.from, path: f.path, oldPath: f.oldPath })} onHistory={(f) => onHistory(f.path, range.to)} />
          </>
        )}
      </div>
    </aside>
  );
}
