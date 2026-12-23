/** The panel on the right that shows one commit: message, people, files. */
import { pullTitle } from '../../core/pullStars';
import type { Check, CommitDetails, FileChange, GraphData, PullCommits, Stash } from '../../core/types';
import { CheckChip } from './Check';
import { fullDate, plural, relTime, stashName } from './format';
import { Icon } from './icons';
import { Avatar } from './People';
import { post } from './vscode';

interface Props {
  data: GraphData;
  colors: string[];
  index: number;
  details: CommitDetails | undefined;
  /** Why the details couldn't be read. */
  error: string | undefined;
  onRetry(): void;
  onClose(): void;
  onGoTo(commit: number): void;
  onFocus(chain: number): void;
  /** The author's GitHub photo, when there is one. */
  photo?: string | null;
  /** Open pull request on this commit's branch. */
  pull?: { number: number; title: string; url: string };
  /** This commit is a whole pull request, squashed. */
  squashed?: Squashed;
  check?: Check | null;
  /** "owner/repo" on GitHub. */
  repo?: string;
  /** Put aside while this was the newest commit. */
  stashes?: Stash[];
  onStash(hash: string): void;
  /** Show every commit that changed a file. */
  onHistory(path: string, from?: string): void;
}

interface Squashed {
  number: number;
  /** The colour of its star. */
  color: string | undefined;
  /** What GitHub said. Undefined while waiting. */
  found: PullCommits | undefined;
  onRetry(): void;
}

/** Original commits listed before a link to the rest. */
const LISTED = 12;

export function Details({ data, colors, index, details, error, onRetry, onClose, onGoTo, onFocus, photo, pull, squashed, check, repo, stashes, onStash, onHistory }: Props) {
  const c = data.commits[index];
  const ch = data.chains[c.chain];
  const refs = data.refs.filter((r) => r.commit === index && !(r.name === ch.name && ch.tip === index));
  const body = details ? details.message.split('\n').slice(1).join('\n').trim() : '';
  const firstParent = c.parents.length ? data.commits[c.parents[0]].hash : undefined;
  const files = details?.files ?? [];
  const added = files.reduce((n, f) => n + (f.added ?? 0), 0);
  const deleted = files.reduce((n, f) => n + (f.deleted ?? 0), 0);

  return (
    <aside class="details" aria-label="Commit details" style={{ '--c': colors[c.chain] }}>
      <header class="d-top">
        <span class="d-kicker">{squashed ? `Pull request #${squashed.number}` : c.parents.length > 1 ? 'Merge commit' : 'Commit'}</span>
        <button class="icon-btn" onClick={onClose} title="Close (Esc)" aria-label="Close details">
          <Icon name="close" />
        </button>
      </header>
      <div class="d-scroll">
        <h2 class="d-title">{(squashed ? pullTitle(c.subject) : c.subject) || '(no message)'}</h2>
        <div class="d-person">
          <Avatar name={c.author} email={c.email} photo={photo} big />
          <div>
            <div class="d-name">{c.author}</div>
            <div class="d-when" title={fullDate(c.time)}>
              {relTime(c.time)}, {fullDate(c.time)}
            </div>
          </div>
        </div>

        <div class="d-chips">
          <button class="chip branch" style={{ '--c': colors[c.chain] }} onClick={() => onFocus(c.chain)} title="Focus this branch">
            <span class="dot" style={{ background: colors[c.chain] }} />
            {ch.name}
          </button>
          {index === data.head && <span class="chip here">HEAD, you are here</span>}
          {pull && (
            <button class="chip pr" title={`Open pull request on GitHub: ${pull.title}`} onClick={() => post({ type: 'openUrl', url: pull.url })}>
              <Icon name="pr" size={12} />#{pull.number}
            </button>
          )}
          {squashed?.found?.repo && squashed.found.state !== 'none' && (
            <button class="chip pr" title="Open on GitHub" onClick={() => post({ type: 'openUrl', url: `https://github.com/${squashed.found!.repo}/pull/${squashed.number}` })}>
              <Icon name="external" size={12} />#{squashed.number}
            </button>
          )}
          {check && <CheckChip check={check} repo={repo} hash={c.hash} />}
          {stashes?.map((s) => (
            <button key={s.hash} class="chip stash" title="Show this stash" onClick={() => onStash(s.hash)}>
              <Icon name="stash" size={12} />
              <span>{stashName(s)}</span>
            </button>
          ))}
          {refs.map((r) => (
            <span key={r.name} class="chip ref">
              {r.kind === 'tag' && <Icon name="tag" size={12} />}
              {r.name}
            </span>
          ))}
        </div>

        <div class="d-hash">
          <code>{c.hash}</code>
          <button class="icon-btn small" title="Copy hash" aria-label="Copy hash" onClick={() => post({ type: 'copy', text: c.hash, label: 'hash' })}>
            <Icon name="copy" size={14} />
          </button>
        </div>

        {squashed && <OriginalCommits {...squashed} />}

        {body && <pre class="d-body">{body}</pre>}

        {c.parents.length > 0 && (
          <div class="d-parents">
            <span class="muted">{c.parents.length > 1 ? 'Parents' : 'Parent'}</span>
            {c.parents.map((p) => (
              <button key={p} class="link mono" onClick={() => onGoTo(p)} title={data.commits[p].subject}>
                {data.commits[p].hash.slice(0, 7)}
              </button>
            ))}
          </div>
        )}

        <div class="d-files-head">
          <span>{details ? plural(files.length, 'file') + ' changed' : 'Changes'}</span>
          {details && files.length > 0 && (
            <span>
              <span class="add">+{added}</span> <span class="del">−{deleted}</span>
            </span>
          )}
        </div>
        <FileList
          files={details?.files}
          error={error}
          onRetry={onRetry}
          onOpen={(f) => post({ type: 'openDiff', hash: c.hash, firstParent, path: f.path, oldPath: f.oldPath })}
          onHistory={(f) => onHistory(f.path, c.hash)}
        />
      </div>
    </aside>
  );
}

/** The commits a pull request had before it was squashed: the moons around its star. */
function OriginalCommits({ number, color, found, onRetry }: Squashed) {
  // Nothing to say when GitHub is off, or the number belongs to an issue.
  if (found?.state === 'off' || found?.state === 'none') return null;
  const note = (text: string, button: string, run: () => void) => (
    <div class="d-note">
      <p class="muted">{text}</p>
      <button class="btn secondary" onClick={run}>
        {button}
      </button>
    </div>
  );
  const signIn = () => post({ type: 'signInGitHub' });
  return (
    <section class="d-squashed">
      <div class="d-files-head">
        <span>{found?.state === 'ok' ? `${plural(found.commits.length, 'original commit')}${found.more ? ' or more' : ''}` : 'Original commits'}</span>
      </div>
      {!found && (
        <div class="skeleton">
          <span />
          <span />
        </div>
      )}
      {found?.state === 'signin' && note('GitHub didn’t share this pull request. If the repository is private, sign in to see its commits.', 'Sign in with GitHub', signIn)}
      {found?.state === 'limit' && note('GitHub’s limit for this hour is used up. It’s much higher when you’re signed in.', 'Sign in with GitHub', signIn)}
      {found?.state === 'error' && note('Couldn’t reach GitHub. Check your connection.', 'Try again', onRetry)}
      {found?.state === 'ok' && (
        <ul class="d-moons">
          {found.commits.slice(0, LISTED).map((m) => (
            <li key={m.hash}>
              <button title={`${m.author} · ${fullDate(m.time)} · open on GitHub`} onClick={() => post({ type: 'openUrl', url: m.url })}>
                <span class="dot" style={{ background: color }} />
                <span>{m.subject || '(no message)'}</span>
              </button>
            </li>
          ))}
          {found.commits.length > LISTED && (
            <li>
              <button class="link" onClick={() => post({ type: 'openUrl', url: `https://github.com/${found.repo}/pull/${number}/commits` })}>
                {found.commits.length - LISTED} more on GitHub
              </button>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

interface FileListProps {
  files: FileChange[] | undefined;
  /** Why the files couldn't be read. */
  error: string | undefined;
  onRetry(): void;
  onOpen(f: FileChange): void;
  /** Show every commit that changed this file. */
  onHistory(f: FileChange): void;
}

/** Changed files with +/− bars. While `files` is undefined, shows a loading skeleton. */
export function FileList({ files, error, onRetry, onOpen, onHistory }: FileListProps) {
  const maxChange = Math.max(1, ...(files ?? []).map((f) => (f.added ?? 0) + (f.deleted ?? 0)));
  return (
    <>
      {!files && error !== undefined && (
        <div class="d-note" role="alert">
          <p>Couldn’t read the changes.</p>
          <p class="muted small">{error}</p>
          <button class="btn secondary" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}
      {!files && error === undefined && (
        <div class="skeleton">
          <span />
          <span />
          <span />
        </div>
      )}
      {files && files.length === 0 && <p class="muted">No file changes.</p>}
      {files && files.length > 0 && (
        <ul class="files">
          {files.map((f) => {
            const slash = f.path.lastIndexOf('/');
            const name = f.path.slice(slash + 1);
            const dir = slash >= 0 ? f.path.slice(0, slash) : '';
            const a = f.added ?? 0;
            const d = f.deleted ?? 0;
            return (
              <li key={f.path}>
                <button
                  class="file"
                  title={`Open diff: ${f.oldPath ? `${f.oldPath} → ` : ''}${f.path}`}
                  onClick={() => onOpen(f)}
                >
                  <Icon name="file" size={14} />
                  <span class="fname">{name}</span>
                  {dir && <span class="fdir">{dir}</span>}
                </button>
                <button class="icon-btn small file-history" title="Show only the commits that changed this file" aria-label={`History of ${f.path}`} onClick={() => onHistory(f)}>
                  <Icon name="history" size={14} />
                </button>
                {f.added === null ? (
                  <span class="muted small">binary</span>
                ) : (
                  <span class="fstat" title={`+${a} −${d}`}>
                    <span class="fnum">{(a + d).toLocaleString('en')}</span>
                    <span class="bar">
                      <span class="bar-add" style={{ width: `${(a / maxChange) * 100}%` }} />
                      <span class="bar-del" style={{ width: `${(d / maxChange) * 100}%` }} />
                    </span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
