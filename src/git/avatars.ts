/**
 * Profile photos for commit authors, from GitHub. Uses only Node (global
 * fetch), so the dev preview can use it too.
 *
 * - GitHub "noreply" emails name the account, so no request is needed.
 * - Other emails are looked up through one of their commits in the GitHub
 *   repository (GitHub links commits to accounts by email).
 * Unknown people get null, and the map shows their initials instead.
 */
import type { AvatarRequest } from '../core/types';

const SIZE = 64;

export function avatarFromEmail(email: string): string | null {
  const e = email.trim().toLowerCase();
  let m = /^(\d+)\+[^@]+@users\.noreply\.github\.com$/.exec(e);
  if (m) return `https://avatars.githubusercontent.com/u/${m[1]}?s=${SIZE}&v=4`;
  m = /^([a-z0-9-]+)@users\.noreply\.github\.com$/.exec(e);
  if (m) return `https://github.com/${m[1]}.png?size=${SIZE}`;
  return null;
}

/** The only places photos may come from (the webview's security policy allows these). */
export const AVATAR_HOSTS = ['https://avatars.githubusercontent.com', 'https://github.com'];

export class AvatarResolver {
  private cache = new Map<string, string | null>();
  /** When GitHub said "too many requests", wait until this time before asking again. */
  private pausedUntil = 0;

  constructor(initial?: Record<string, string | null>) {
    if (initial) for (const [k, v] of Object.entries(initial)) this.cache.set(k, v);
  }

  snapshot(): Record<string, string | null> {
    return Object.fromEntries(this.cache);
  }

  async resolve(repo: string | null, people: AvatarRequest[], token?: string): Promise<Record<string, string | null>> {
    const out: Record<string, string | null> = {};
    const lookups: AvatarRequest[] = [];
    for (const p of people.slice(0, 80)) {
      const known = this.cache.get(p.key);
      if (known !== undefined) {
        out[p.key] = known;
        continue;
      }
      const direct = avatarFromEmail(p.email);
      if (direct || !repo) {
        this.cache.set(p.key, direct);
        out[p.key] = direct;
      } else lookups.push(p);
    }
    if (!repo || !lookups.length || Date.now() < this.pausedUntil) return out;

    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'git-graph-map',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    // A few at a time, and not too many per call: GitHub limits requests.
    const batch = lookups.slice(0, token ? 40 : 12);
    let i = 0;
    const worker = async () => {
      while (i < batch.length && Date.now() >= this.pausedUntil) {
        const p = batch[i++];
        if (!/^[0-9a-f]{7,64}$/.test(p.hash)) continue;
        try {
          const res = await fetch(`https://api.github.com/repos/${repo}/commits/${p.hash}`, { headers });
          if (res.status === 403 || res.status === 429) {
            this.pausedUntil = Date.now() + 15 * 60 * 1000;
            return;
          }
          if (!res.ok) {
            this.cache.set(p.key, null);
            out[p.key] = null;
            continue;
          }
          const j = (await res.json()) as { author?: { avatar_url?: string } | null };
          const url = j.author?.avatar_url;
          const safe = url && AVATAR_HOSTS.some((h) => url.startsWith(h + '/')) ? `${url}${url.includes('?') ? '&' : '?'}s=${SIZE}` : null;
          this.cache.set(p.key, safe);
          out[p.key] = safe;
        } catch {
          return;
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return out;
  }
}
