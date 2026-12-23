/**
 * Pull requests from GitHub, for repositories whose remote is on github.com: the
 * open ones, and the commits that squashed ones had.
 * Uses only Node (global fetch), so the dev preview can use it too.
 */
import type { PullCommits, PullRequest, PullsInfo } from '../core/types';

/** "owner/repo" from a GitHub remote URL, or null for other hosts. */
export function githubRepoOf(url: string): string | null {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** Picks the remote to ask GitHub about: "origin" first, then "upstream", then any. */
export function pickGitHubRemote(remotes: { name: string; url: string }[]): { name: string; repo: string } | null {
  const gh = remotes.map((r) => ({ name: r.name, repo: githubRepoOf(r.url) })).filter((r): r is { name: string; repo: string } => !!r.repo);
  return gh.find((r) => r.name === 'origin') ?? gh.find((r) => r.name === 'upstream') ?? gh[0] ?? null;
}

interface ApiPull {
  number: number;
  title: string;
  html_url: string;
  draft?: boolean;
  user?: { login?: string };
  head?: { ref?: string; repo?: { full_name?: string } | null };
}

const headersFor = (token?: string): Record<string, string> => ({
  Accept: 'application/vnd.github+json',
  'User-Agent': 'git-graph-map',
  'X-GitHub-Api-Version': '2022-11-28',
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

export async function fetchPulls(remote: { name: string; repo: string }, token?: string): Promise<PullsInfo> {
  const headers = headersFor(token);
  const base = { remote: remote.name, repo: remote.repo, items: [] as PullRequest[] };
  try {
    const res = await fetch(`https://api.github.com/repos/${remote.repo}/pulls?state=open&per_page=100`, { headers });
    // A private repository looks like "not found" until you sign in.
    if (res.status === 404 || res.status === 401 || res.status === 403) return { ...base, state: token ? 'error' : 'signin' };
    if (!res.ok) return { ...base, state: 'error' };
    const list = (await res.json()) as ApiPull[];
    const items = list
      // Only branches that live in this repository can match a branch on the map.
      .filter((p) => p.head?.ref && p.head.repo?.full_name?.toLowerCase() === remote.repo.toLowerCase())
      .map((p) => ({
        number: p.number,
        title: p.title,
        branch: p.head!.ref!,
        url: p.html_url,
        draft: !!p.draft,
        author: p.user?.login ?? '',
      }));
    return { ...base, state: 'ok', items };
  } catch {
    return { ...base, state: 'error' };
  }
}

/** Where the numbers in commit messages come from: in a fork, that's the original repository. */
export function pickPullsRepo(remotes: { name: string; url: string }[]): string | null {
  const upstream = remotes.find((r) => r.name === 'upstream');
  return (upstream && githubRepoOf(upstream.url)) || (pickGitHubRemote(remotes)?.repo ?? null);
}

interface ApiCommit {
  sha: string;
  html_url: string;
  commit: { message: string; author?: { name?: string; date?: string } | null };
}

const PAGE = 100;

/** Finds the commits a pull request had before it was squashed. Answers are kept, because they don't change. */
export class PullCommitReader {
  private cache = new Map<string, PullCommits>();
  /** When GitHub said "too many requests", wait until this time before asking again. */
  private pausedUntil = 0;

  /** `isPublic`: GitHub already showed this repository without a sign-in, so "not found" means just that. */
  async read(repo: string, numbers: number[], token: string | undefined, isPublic: boolean): Promise<Record<number, PullCommits>> {
    const out: Record<number, PullCommits> = {};
    const todo: number[] = [];
    for (const n of new Set(numbers.filter((x) => Number.isInteger(x) && x > 0))) {
      const known = this.cache.get(`${repo}#${n}`);
      if (known) out[n] = known;
      else todo.push(n);
    }
    // Without a sign-in GitHub allows 60 requests an hour, so only the one that matters.
    const batch = token ? todo.slice(0, 24) : todo.filter((n) => n === numbers[0]);
    let i = 0;
    const worker = async () => {
      while (i < batch.length) {
        const n = batch[i++];
        const answer = await this.fetchOne(repo, n, token, isPublic);
        out[n] = answer;
        if (answer.state === 'ok' || answer.state === 'none') this.cache.set(`${repo}#${n}`, answer);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return out;
  }

  /** After signing in, the limit is a different one. */
  resume(): void {
    this.pausedUntil = 0;
  }

  private async fetchOne(repo: string, n: number, token: string | undefined, isPublic: boolean): Promise<PullCommits> {
    const none = (state: PullCommits['state']): PullCommits => ({ state, repo, commits: [] });
    if (Date.now() < this.pausedUntil) return none('limit');
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/pulls/${n}/commits?per_page=${PAGE}`, { headers: headersFor(token) });
      if (res.status === 429 || (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after')))) {
        const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
        this.pausedUntil = reset > Date.now() ? reset : Date.now() + 15 * 60 * 1000;
        return none('limit');
      }
      // The number can also be an issue. A private repository looks like "not found" until you sign in.
      if (res.status === 404) return none(token || isPublic ? 'none' : 'signin');
      if (res.status === 401 || res.status === 403) return none(token ? 'error' : 'signin');
      if (!res.ok) return none('error');
      const list = (await res.json()) as ApiCommit[];
      return {
        state: 'ok',
        repo,
        more: list.length === PAGE,
        commits: list.map((c) => ({
          hash: c.sha,
          subject: c.commit.message.split('\n')[0],
          author: c.commit.author?.name ?? '',
          time: Math.floor(Date.parse(c.commit.author?.date ?? '') / 1000) || 0,
          url: c.html_url,
        })),
      };
    } catch {
      return none('error');
    }
  }
}
