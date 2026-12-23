/** Open pull requests from GitHub, matched to branches on the map. */
import type { Check, GraphData, PullRequest, PullsInfo } from '../../core/types';
import { CheckMark } from './Check';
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

/** The newest commit of a pull request's branch, or -1 when it isn't loaded. Its branch may share a line with another. */
export function pullTip(data: GraphData, pulls: PullsInfo, pr: PullRequest): number {
  const at = (kind: string, name: string) => data.refs.find((r) => r.kind === kind && r.name === name)?.commit ?? -1;
  const local = at('branch', pr.branch);
  return local >= 0 ? local : at('remote', `${pulls.remote}/${pr.branch}`);
}

/** Getting the branch of a pull request that isn't in your copy yet. */
export interface Fetching {
  /** The branch on its way. */
  branch: string | null;
  /** Branches that arrived but don't show, with the reason. */
  absent: Map<string, string>;
  start(branch: string): void;
}

interface Props {
  data: GraphData;
  pulls: PullsInfo;
  matched: Map<number, PullRequest>;
  colors: string[];
  fetching: Fetching;
  /** What the tests said, per commit hash. */
  checks: Map<string, Check | null>;
  onGo(chain: number): void;
  onGoToCommit(commit: number): void;
  onClose(): void;
}

export function PullsPopover({ data, pulls, matched, colors, fetching, checks, onGo, onGoToCommit, onClose }: Props) {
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
            const tip = chain === undefined ? pullTip(data, pulls, pr) : -1;
            const here = chain !== undefined || tip >= 0;
            const coming = fetching.branch === pr.branch;
            const absent = here ? undefined : fetching.absent.get(pr.branch);
            const color = here ? colors[chain ?? data.commits[tip].chain] : undefined;
            const check = here && checks.get(data.commits[chain === undefined ? tip : data.chains[chain].tip].hash);
            const go = () => {
              if (!here) return fetching.start(pr.branch);
              if (chain !== undefined) onGo(chain);
              else onGoToCommit(tip);
              onClose();
            };
            return (
              <li key={pr.number} class="pr-row">
                <button
                  class="pop-row"
                  disabled={!here && (!!fetching.branch || !!absent)}
                  title={here ? `Go to ${pr.branch}` : absent ? undefined : `${pr.branch} isn’t in your copy yet. Click to fetch it and go there.`}
                  onClick={go}
                >
                  <span class="pr-num">#{pr.number}</span>
                  <span class="pop-main">
                    <span class="pr-title">
                      {pr.draft && <span class="pr-draft">Draft</span>}
                      {pr.title}
                    </span>
                    <span class="pr-branch">
                      {color && <span class="dot" style={{ background: color }} />}
                      <span>{absent ?? `${pr.branch} · ${pr.author}`}</span>
                    </span>
                  </span>
                  {check && <CheckMark check={check} />}
                  {!here && !absent && (
                    <span class="pr-fetch">
                      {coming ? <span class="spinner small" /> : <Icon name="arrowDown" size={12} />}
                      {coming ? 'Fetching…' : 'Fetch'}
                    </span>
                  )}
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
