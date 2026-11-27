/** Open pull requests from GitHub, matched to branches on the map. */
import type { GraphData, PullRequest, PullsInfo } from '../../core/types';
import { Icon } from './icons';
import { Popover } from './Menu';
import { post } from './vscode';

/** For each chain, the open pull request whose branch it is. */
export function matchPulls(data: GraphData, pulls: PullsInfo | null): Map<number, PullRequest> {
  const out = new Map<number, PullRequest>();
  if (!pulls || pulls.state !== 'ok') return out;
  const byBranch = new Map(pulls.items.map((p) => [p.branch, p]));
  data.chains.forEach((ch, i) => {
    if (ch.nameSource !== 'ref') return;
    let branch: string | undefined;
    if (ch.kind === 'branch') branch = ch.name;
    else if (ch.kind === 'remote' && pulls.remote && ch.name.startsWith(pulls.remote + '/')) branch = ch.name.slice(pulls.remote.length + 1);
    const pr = branch ? byBranch.get(branch) : undefined;
    if (pr) out.set(i, pr);
  });
  return out;
}

interface Props {
  pulls: PullsInfo;
  matched: Map<number, PullRequest>;
  colors: string[];
  onGo(chain: number): void;
  onClose(): void;
}

export function PullsPopover({ pulls, matched, colors, onGo, onClose }: Props) {
  const chainOf = new Map<number, number>();
  matched.forEach((pr, chain) => !chainOf.has(pr.number) && chainOf.set(pr.number, chain));
  const open = (url: string) => post({ type: 'openUrl', url });

  return (
    <Popover class="pulls" label="Pull requests" onClose={onClose}>
      <div class="pop-head">
        <span>Open pull requests</span>
        {pulls.repo && <span class="muted">{pulls.repo}</span>}
      </div>
      {pulls.state === 'signin' && (
        <div class="pop-note">
          <p>GitHub didn’t share this repository’s pull requests. If it’s private, sign in to see them.</p>
          <button class="btn" onClick={() => post({ type: 'signInGitHub' })}>
            Sign in with GitHub
          </button>
        </div>
      )}
      {pulls.state === 'error' && (
        <div class="pop-note">
          <p>Couldn’t reach GitHub. Check your connection, then refresh.</p>
          <button class="btn secondary" onClick={() => post({ type: 'refresh' })}>
            Refresh
          </button>
        </div>
      )}
      {pulls.state === 'ok' && pulls.items.length === 0 && <p class="pop-note muted">No open pull requests from branches in this repository.</p>}
      {pulls.state === 'ok' && pulls.items.length > 0 && (
        <ul class="pop-list">
          {pulls.items.map((pr) => {
            const chain = chainOf.get(pr.number);
            return (
              <li key={pr.number} class="pr-row">
                <button
                  class="pop-row"
                  disabled={chain === undefined}
                  title={chain === undefined ? `${pr.branch} isn’t on the map. Fetch to get it.` : `Go to ${pr.branch}`}
                  onClick={() => {
                    if (chain === undefined) return;
                    onGo(chain);
                    onClose();
                  }}
                >
                  <span class="pr-num">#{pr.number}</span>
                  <span class="pop-main">
                    <span class="pr-title">
                      {pr.draft && <span class="pr-draft">Draft</span>}
                      {pr.title}
                    </span>
                    <span class="pr-branch">
                      {chain !== undefined && <span class="dot" style={{ background: colors[chain] }} />}
                      {pr.branch} · {pr.author}
                    </span>
                  </span>
                </button>
                <button class="icon-btn small" title="Open on GitHub" aria-label={`Open pull request ${pr.number} on GitHub`} onClick={() => open(pr.url)}>
                  <Icon name="external" size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Popover>
  );
}
