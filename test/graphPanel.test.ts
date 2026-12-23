import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostMessage, WebviewMessage } from '../src/core/protocol';
import { DEFAULT_PREFS } from '../src/core/settings';

/** A small stand-in for VS Code: one panel, settings in memory. */
const fake = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  posted: [] as unknown[],
  html: '',
  toHost: (_: unknown) => {},
  closePanel: () => {},
  configChanged: (_: unknown) => {},
  errors: [] as string[],
  windowState: { focused: true },
  windowChanged: () => {},
}));
vi.mock('vscode', () => {
  const nothing = { dispose() {} };
  return {
    ViewColumn: { Beside: 2, Active: 1 },
    Uri: { joinPath: (...p: unknown[]) => p.join('/') },
    commands: { executeCommand: () => Promise.resolve() },
    authentication: { getSession: () => Promise.resolve(undefined) },
    workspace: {
      getConfiguration: () => ({ get: (key: string, fallback: unknown) => fake.config[key] ?? fallback }),
      onDidChangeConfiguration: (fn: (e: unknown) => void) => {
        fake.configChanged = fn;
        return nothing;
      },
    },
    window: {
      get state() {
        return fake.windowState;
      },
      onDidChangeWindowState: (fn: () => void) => {
        fake.windowChanged = fn;
        return nothing;
      },
      showErrorMessage: (text: string) => Promise.resolve(void fake.errors.push(text)),
      createWebviewPanel: () => ({
        webview: {
          cspSource: 'x',
          asWebviewUri: (u: unknown) => u,
          postMessage: (m: unknown) => fake.posted.push(m),
          onDidReceiveMessage: (fn: (m: unknown) => void) => {
            fake.toHost = fn;
            return nothing;
          },
          set html(h: string) {
            fake.html = h;
          },
        },
        visible: true,
        reveal() {},
        onDidChangeViewState: () => nothing,
        onDidDispose: (fn: () => void) => {
          fake.closePanel = fn;
          return nothing;
        },
      }),
    },
  };
});
const git = vi.hoisted(() => ({ head: 'aaaaaaa', loads: 0, fail: false }));
vi.mock('../src/git/repoReader', async (original) => {
  const refs = () => ({ head: git.head, headBranch: 'main', refs: [{ name: 'main', kind: 'branch', hash: git.head }], stashes: [], sync: null });
  return {
    ...(await original<object>()),
    readRefs: () => Promise.resolve(refs()),
    readSnapshot: () => Promise.resolve({ ...refs(), commits: [], truncated: false, loads: ++git.loads }),
    readMe: () => Promise.resolve(null),
    readTips: () => Promise.resolve([git.head]),
    // Every head that wasn't seen counts as one new commit.
    readNewSince: (_: string, __: string, seen: string[], tips: string[]) => Promise.resolve(tips.filter((t) => !seen.includes(t))),
    readRemotes: () => Promise.resolve([{ name: 'origin', url: 'https://github.com/o/r.git' }]),
    readCommitDetails: (_: string, __: string, hash: string) => (git.fail ? Promise.reject(new Error('bad object')) : Promise.resolve({ hash, message: 'm', files: [] })),
    readTouched: (_: string, __: string, ranges: { from: string; to: string }[]) => (git.fail ? Promise.reject(new Error('bad object')) : Promise.resolve(Object.fromEntries(ranges.map((r) => [`${r.from}..${r.to}`, ['a.ts']])))),
  };
});
import { GraphPanel } from '../src/vscode/graphPanel';

const memento = () => {
  const map = new Map<string, unknown>();
  return { get: (k: string, d: unknown) => map.get(k) ?? d, update: (k: string, v: unknown) => Promise.resolve(void map.set(k, v)) };
};
let context: { extensionUri: string; globalState: ReturnType<typeof memento>; workspaceState: ReturnType<typeof memento> };
let repoChanged = () => {};
let fetchBranch = (_remote: string, _ref: string): Promise<void> => Promise.resolve();
const open = (path = '/repo', file?: string) => {
  const list: unknown[] = [];
  const state = {
    indexChanges: list,
    workingTreeChanges: list,
    mergeChanges: list,
    onDidChange: (fn: () => void) => {
      repoChanged = fn;
      return { dispose() {} };
    },
  };
  GraphPanel.show(context as never, { git: { path: 'git' } } as never, { rootUri: { fsPath: path, toString: () => path }, state, fetch: (remote: string, ref: string) => fetchBranch(remote, ref) } as never, file);
};
const send = (m: WebviewMessage) => fake.toHost(m);
const settle = () => vi.advanceTimersByTimeAsync(700);
const got = <T extends HostMessage['type']>(type: T) => fake.posted.filter((m): m is Extract<HostMessage, { type: T }> => (m as HostMessage).type === type);
const savedInPage = () => JSON.parse(/data-settings="([^"]*)"/.exec(fake.html)![1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&amp;/g, '&'));

beforeEach(() => {
  vi.useFakeTimers();
  fake.closePanel();
  Object.assign(fake, { config: { showPullRequests: false }, posted: [], errors: [], windowState: { focused: true } });
  Object.assign(git, { head: 'aaaaaaa', loads: 0, fail: false });
  context = { extensionUri: '/ext', globalState: memento(), workspaceState: memento() };
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('GraphPanel', () => {
  it('only reads the history again when a branch or HEAD moved', async () => {
    open();
    send({ type: 'ready' });
    await settle();
    expect(git.loads).toBe(1);
    // What happens every time you save a file.
    for (let i = 0; i < 3; i++) {
      repoChanged();
      await settle();
    }
    expect(git.loads).toBe(1);
    expect(got('uncommitted')).toHaveLength(3);
    git.head = 'bbbbbbb';
    repoChanged();
    await settle();
    expect(git.loads).toBe(2);
    expect(got('repo').at(-1)).toMatchObject({ keepView: true });
  });

  it('keeps preferences everywhere and hidden branches per repository, also after closing the tab', async () => {
    const prefs = { ...DEFAULT_PREFS, view: 'galaxy' as const };
    open();
    send({ type: 'savePrefs', prefs });
    send({ type: 'saveRepoSettings', root: '/repo', settings: { hidden: ['a "b" <c> & d'], colors: { 'feat/x': 'red' }, author: null } });
    await settle();
    fake.closePanel();
    open();
    expect(savedInPage()).toEqual({ root: '/repo', prefs, repo: { hidden: ['a "b" <c> & d'], colors: { 'feat/x': 'red' }, author: null } });
    // The same tab, now with another repository.
    open('/other');
    expect(got('repoSettings').at(-1)).toEqual({ type: 'repoSettings', root: '/other', settings: {} });
    fake.closePanel();
    open('/other');
    expect(savedInPage()).toEqual({ root: '/other', prefs, repo: {} });
  });

  it('says when reading a commit failed, and answers when asked again', async () => {
    open();
    git.fail = true;
    send({ type: 'details', hash: 'abcdef1' });
    await settle();
    expect(got('details')).toHaveLength(0);
    expect(got('failed')).toEqual([{ type: 'failed', key: 'abcdef1', message: 'bad object' }]);
    git.fail = false;
    send({ type: 'details', hash: 'abcdef1' });
    await settle();
    expect(got('details')).toHaveLength(1);
  });

  it('tells which files branches changed, and stays quiet when that fails', async () => {
    open();
    send({ type: 'ready' });
    await settle();
    send({ type: 'touched', ranges: [{ from: 'aaaaaaa', to: 'bbbbbbb' }] });
    await settle();
    expect(got('touched')).toEqual([{ type: 'touched', files: { 'aaaaaaa..bbbbbbb': ['a.ts'] } }]);
    git.fail = true;
    send({ type: 'touched', ranges: [{ from: 'aaaaaaa', to: 'ccccccc' }] });
    await settle();
    expect(got('touched')).toHaveLength(1);
    expect(fake.errors).toEqual([]);
  });

  it('sends nothing to GitHub when photos and pull requests are off', async () => {
    const people = [{ key: 'ana', email: 'ana@example.com', hash: 'abcdef1' }];
    fake.config = { showPhotos: false, showPullRequests: false };
    open();
    send({ type: 'ready' });
    send({ type: 'avatars', people });
    send({ type: 'pullCommits', numbers: [12] });
    await settle();
    expect(fetch).not.toHaveBeenCalled();
    expect(got('avatars')).toEqual([{ type: 'avatars', urls: { ana: null } }]);
    expect(got('pullCommits')[0].pulls[12].state).toBe('off');
    // Turned on, it does ask.
    fake.config = { showPhotos: true, showPullRequests: false };
    fake.configChanged({ affectsConfiguration: (k: string) => k === 'gitGraphMap.showPhotos' });
    expect(got('photosChanged')).toHaveLength(1);
    send({ type: 'avatars', people });
    await settle();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('fetches the branch of a pull request, and says so once the history has it', async () => {
    fake.config = { showPullRequests: true };
    const pr = { number: 5, title: 't', html_url: 'u', head: { ref: 'feat/x', repo: { full_name: 'o/r' } } };
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([pr]) })));
    const asked: string[][] = [];
    fetchBranch = (...args) => {
      asked.push(args);
      git.head = 'ccccccc';
      // VS Code notices the new branch too, and the map must not load twice at once.
      repoChanged();
      return Promise.resolve();
    };
    open();
    send({ type: 'ready' });
    await settle();
    // A load is still running when the branch arrives.
    send({ type: 'refresh' });
    send({ type: 'fetch', branch: 'feat/x' });
    await settle();
    expect(asked).toEqual([['origin', '+refs/heads/feat/x:refs/remotes/origin/feat/x']]);
    const kinds = fake.posted.map((m) => (m as HostMessage).type);
    expect(got('fetched')).toEqual([{ type: 'fetched', branch: 'feat/x', ok: true, remotesOff: false }]);
    expect(kinds.lastIndexOf('repo')).toBeLessThan(kinds.indexOf('fetched'));
    expect(got('repo').at(-1)!.payload.snapshot.head).toBe('ccccccc');

    fetchBranch = () => Promise.reject(Object.assign(new Error('Git error'), { stderr: 'no network\n' }));
    send({ type: 'fetch', branch: 'feat/x' });
    await settle();
    // Not a branch name: it never gets to git.
    send({ type: 'fetch', branch: 'x:refs/heads/main' });
    await settle();
    expect(got('fetched').slice(1).map((m) => m.ok)).toEqual([false, false]);
    expect(fake.errors).toEqual(['Couldn’t fetch feat/x. no network', 'Couldn’t fetch x:refs/heads/main. Unknown branch']);
    fetchBranch = () => Promise.resolve();
  });

  it('shows what is new since the last visit, also after a short break, until you mark it as seen', async () => {
    const HOUR = 3600_000;
    const news = () => got('news').at(-1)!.news.hashes;
    const focus = async (focused: boolean) => {
      fake.windowState = { focused };
      fake.windowChanged();
      await settle();
    };
    const reopen = async () => {
      fake.closePanel();
      open();
      send({ type: 'ready' });
      await settle();
    };
    await reopen();
    // The first time, nothing is new.
    expect(news()).toEqual([]);
    const left = Math.floor(Date.now() / 1000);
    await focus(false);
    vi.advanceTimersByTime(12 * HOUR);
    // Someone pushed while you were away. It's on the map, but you haven't seen it.
    git.head = 'bbbbbbb';
    repoChanged();
    await settle();
    await focus(true);
    expect(got('news').at(-1)!.news).toEqual({ since: left, hashes: ['bbbbbbb'] });
    // Closing the tab by accident loses nothing.
    vi.advanceTimersByTime(HOUR);
    await reopen();
    expect(news()).toEqual(['bbbbbbb']);
    // The next day it's old.
    fake.closePanel();
    vi.advanceTimersByTime(20 * HOUR);
    await reopen();
    expect(news()).toEqual([]);
    git.head = 'ccccccc';
    repoChanged();
    await settle();
    expect(news()).toEqual(['ccccccc']);
    send({ type: 'markSeen' });
    await settle();
    expect(news()).toEqual([]);
  });

  it('shows the history of a file from the Explorer, also when the tab was closed', async () => {
    open('/repo', 'src/a.ts');
    expect(got('showFile')).toEqual([]);
    send({ type: 'ready' });
    await settle();
    expect(got('showFile')).toEqual([{ type: 'showFile', path: 'src/a.ts' }]);
    // The page has to know the history before it can go to a commit in it.
    const order = fake.posted.map((m) => (m as HostMessage).type);
    expect(order.indexOf('repo')).toBeLessThan(order.indexOf('showFile'));
    open('/repo', 'src/b.ts');
    expect(got('showFile').at(-1)!.path).toBe('src/b.ts');
  });

  it('asks GitHub about tests only when that is on', async () => {
    open();
    send({ type: 'ready' });
    await settle();
    send({ type: 'checks', hashes: ['a'.repeat(40)] });
    await settle();
    expect(got('checks')).toEqual([{ type: 'checks', checks: {} }]);
    expect(fetch).not.toHaveBeenCalled();
    fake.config.showPullRequests = true;
    send({ type: 'checks', hashes: ['a'.repeat(40)] });
    await settle();
    expect(fetch).toHaveBeenCalled();
  });

  it('always says when a push or pull is over, also when it failed', async () => {
    open();
    send({ type: 'ready' });
    await settle();
    send({ type: 'sync', way: 'push' });
    vi.useRealTimers();
    await vi.waitFor(() => expect(got('synced')).toHaveLength(1), 10000);
    expect(fake.errors).toHaveLength(1);
  });

  it('remembers visits per repository', async () => {
    open();
    send({ type: 'ready' });
    await settle();
    git.head = 'bbbbbbb';
    open('/other');
    await settle();
    expect(got('news').at(-1)!.news.hashes).toEqual([]);
    open('/repo');
    await settle();
    expect(got('news').at(-1)!.news.hashes).toEqual(['bbbbbbb']);
  });
});
