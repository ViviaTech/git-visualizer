import { afterEach, describe, expect, it, vi } from 'vitest';
import { CheckReader, PullCommitReader, checksOf, pickPullsRepo, githubRepoOf, pickGitHubRemote } from '../src/git/github';

describe('githubRepoOf', () => {
  it('reads https and ssh remotes', () => {
    expect(githubRepoOf('https://github.com/vitejs/vite.git')).toBe('vitejs/vite');
    expect(githubRepoOf('https://github.com/vitejs/vite')).toBe('vitejs/vite');
    expect(githubRepoOf('git@github.com:viviatech/git-graph.git')).toBe('viviatech/git-graph');
    expect(githubRepoOf('ssh://git@github.com/a/b.git')).toBe('a/b');
  });

  it('ignores other hosts', () => {
    expect(githubRepoOf('https://gitlab.com/a/b.git')).toBeNull();
    expect(githubRepoOf('C:/repos/local')).toBeNull();
  });
});

describe('pickGitHubRemote', () => {
  it('prefers origin, then upstream', () => {
    const remotes = [
      { name: 'upstream', url: 'https://github.com/up/r.git' },
      { name: 'origin', url: 'https://github.com/me/r.git' },
    ];
    expect(pickGitHubRemote(remotes)).toEqual({ name: 'origin', repo: 'me/r' });
    expect(pickGitHubRemote([remotes[0]])).toEqual({ name: 'upstream', repo: 'up/r' });
    expect(pickGitHubRemote([{ name: 'origin', url: 'https://example.com/x.git' }])).toBeNull();
  });
});

describe('PullCommitReader', () => {
  const answer = (status: number, body: unknown = [], headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
  const one = [{ sha: 'abc', html_url: 'https://github.com/o/r/commit/abc', commit: { message: 'Fix\n\nbody', author: { name: 'Ana', date: '2024-01-01T00:00:00Z' } } }];
  afterEach(() => vi.unstubAllGlobals());

  it('asks only for the first pull request without a sign-in, and remembers it', async () => {
    const fetch = vi.fn(() => Promise.resolve(answer(200, one)));
    vi.stubGlobal('fetch', fetch);
    const r = new PullCommitReader();
    const got = await r.read('o/r', [5, 6, 7], undefined, true);
    expect(got).toEqual({ 5: { state: 'ok', repo: 'o/r', more: false, commits: [{ hash: 'abc', subject: 'Fix', author: 'Ana', time: 1704067200, url: 'https://github.com/o/r/commit/abc' }] } });
    await r.read('o/r', [5], undefined, true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(Object.keys(await r.read('o/r', [5, 6, 7], 'token', true))).toEqual(['5', '6', '7']);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('tells a missing pull request from a private repository, and stops at the limit', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(answer(404))));
    expect((await new PullCommitReader().read('o/r', [1], undefined, true))[1].state).toBe('none');
    expect((await new PullCommitReader().read('o/r', [1], undefined, false))[1].state).toBe('signin');
    const limited = vi.fn(() => Promise.resolve(answer(403, {}, { 'x-ratelimit-remaining': '0' })));
    vi.stubGlobal('fetch', limited);
    const r = new PullCommitReader();
    expect((await r.read('o/r', [1], undefined, true))[1].state).toBe('limit');
    expect((await r.read('o/r', [2], undefined, true))[2].state).toBe('limit');
    expect(limited).toHaveBeenCalledTimes(1);
  });

  it('looks in the original repository of a fork', () => {
    const fork = { name: 'origin', url: 'git@github.com:me/r.git' };
    expect(pickPullsRepo([fork, { name: 'upstream', url: 'https://github.com/o/r' }])).toBe('o/r');
    expect(pickPullsRepo([fork])).toBe('me/r');
    expect(pickPullsRepo([{ name: 'origin', url: 'https://gitlab.com/o/r' }])).toBeNull();
  });
});

describe('CheckReader', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(40));
  const run = (head_sha: string, workflow_id: number, conclusion: string | null) => ({ head_sha, workflow_id, status: conclusion ? 'completed' : 'in_progress', conclusion });
  const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
  afterEach(() => vi.unstubAllGlobals());

  it('gives a commit one answer, from the last time each workflow ran', () => {
    const got = checksOf([run(a, 1, 'success'), run(a, 1, 'failure'), run(a, 2, 'skipped'), run(b, 1, 'success'), run(b, 2, 'failure'), run(b, 3, null), run(c, 1, null), run(c, 2, 'success')]);
    expect(Object.fromEntries(got)).toEqual({ [a]: 'passed', [b]: 'failed', [c]: 'running' });
    expect(checksOf([run(a, 1, 'cancelled')]).size).toBe(0);
  });

  it('asks once for all commits without a sign-in', async () => {
    const fetch = vi.fn(() => Promise.resolve(answer({ workflow_runs: [run(a, 1, 'success')] })));
    vi.stubGlobal('fetch', fetch);
    const r = new CheckReader();
    expect(await r.read('o/r', [a, b, '--not-a-hash'], undefined)).toEqual({ [a]: 'passed', [b]: null });
    await r.read('o/r', [c], undefined);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('asks about exactly these commits when signed in', async () => {
    const fetch = vi.fn((_: string, _init: RequestInit) => Promise.resolve(answer({ data: { repository: { c0: { statusCheckRollup: { state: 'FAILURE' } }, c1: null, c2: { statusCheckRollup: null } } } })));
    vi.stubGlobal('fetch', fetch);
    expect(await new CheckReader().read('o/r', [a, b, c], 'token')).toEqual({ [a]: 'failed', [b]: null, [c]: null });
    expect(JSON.parse(String(fetch.mock.calls[0][1].body)).variables).toEqual({ owner: 'o', name: 'r' });
  });

  it('waits when GitHub says it is too much, until you sign in', async () => {
    const fetch = vi.fn(() => Promise.resolve(answer({}, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600) })));
    vi.stubGlobal('fetch', fetch);
    const r = new CheckReader();
    expect(await r.read('o/r', [a], undefined)).toEqual({});
    expect(await r.read('o/r', [a], undefined)).toEqual({});
    expect(fetch).toHaveBeenCalledTimes(1);
    r.resume();
    await r.read('o/r', [a], undefined);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
