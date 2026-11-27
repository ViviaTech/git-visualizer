/**
 * Open pull requests from GitHub, for repositories whose remote is on github.com.
 * Uses only Node (global fetch), so the dev preview can use it too.
 */
import type { PullRequest, PullsInfo } from '../core/types';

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

export async function fetchPulls(remote: { name: string; repo: string }, token?: string): Promise<PullsInfo> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'git-graph-map',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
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
