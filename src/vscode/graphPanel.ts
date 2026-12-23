/** The editor tab that shows the map, opened beside the current editor. */
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { HostMessage, WebviewMessage } from '../core/protocol';
import { arrive, see } from '../core/visits';
import type { API, Repository } from '../git/gitApi';
import type { PullCommits, PullsInfo } from '../core/types';
import { AVATAR_HOSTS, AvatarResolver } from '../git/avatars';
import { CheckReader, PullCommitReader, fetchPulls, pickGitHubRemote, pickPullsRepo } from '../git/github';
import {
  firstParentOf,
  isPartialClone,
  readAreas,
  readCommitDetails,
  readCompare,
  readFileHistory,
  readFiles,
  readMe,
  readNewSince,
  readRefs,
  readRemotes,
  readSizes,
  readSnapshot,
  readStashDetails,
  readStats,
  readTips,
  readTouched,
  refKey,
} from '../git/repoReader';
import { runAction } from './actions';
import { SettingsStore } from './settingsStore';
import { runSync } from './sync';

const REFRESH_DELAY_MS = 600;
/** GitHub allows 60 requests an hour without signing in, so pull requests are cached. */
const PULLS_TTL_MS = 3 * 60 * 1000;

/** Photos are looked up once per VS Code session and shared by all repositories. */
const avatars = new AvatarResolver();
const pullCommits = new PullCommitReader();
const checks = new CheckReader();

const seconds = () => Math.floor(Date.now() / 1000);
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
const isOn = (setting: 'showPhotos' | 'showPullRequests' | 'showRemoteBranches') =>
  vscode.workspace.getConfiguration('gitGraphMap').get<boolean>(setting, true);

export class GraphPanel {
  private static current: GraphPanel | undefined;

  private readonly disposables: vscode.Disposable[] = [];
  private repoListener: vscode.Disposable | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private loading = false;
  /** What to do once the current load is done. A full load wins over a check. */
  private next: { keepView: boolean } | 'check' | null = null;
  /** Who waits for that next full load. */
  private waiting: (() => void)[] = [];
  /** The branches, tags and HEAD that are on the map now. */
  private shown: string | null = null;
  private ready = false;
  /** A file whose history shows once the page is there. */
  private file: string | null = null;
  /** The tab is in view and VS Code has the focus: you can see what's on it. */
  private watching: boolean;
  /** Where all branches and tags are in the history on screen. */
  private tips: string[] | null = null;
  /** The repository this visit is about. */
  private visiting: string | null = null;
  private newsRun = 0;
  private headBranch: string | null = null;
  private pulls: { key: string; at: number; info: PullsInfo } | null = null;
  private remotes: Promise<{ name: string; url: string }[]> | null = null;

  /** `file`: show its history, by its path from the top of the repository. */
  static show(context: vscode.ExtensionContext, api: API, repo: Repository, file?: string): void {
    const { extensionUri } = context;
    if (GraphPanel.current) {
      GraphPanel.current.setRepository(repo);
      GraphPanel.current.panel.reveal(undefined, false);
      if (file) GraphPanel.current.showFile(file);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'gitGraphMap',
      'Git Graph',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist'), vscode.Uri.joinPath(extensionUri, 'media')],
      },
    );
    GraphPanel.current = new GraphPanel(panel, extensionUri, new SettingsStore(context), api, repo);
    if (file) GraphPanel.current.showFile(file);
  }

  private showFile(path: string): void {
    if (this.ready) this.post({ type: 'showFile', path });
    else this.file = path;
  }

  static refresh(): void {
    GraphPanel.current?.load(true);
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly extensionUri: vscode.Uri,
    private readonly settings: SettingsStore,
    private readonly api: API,
    private repo: Repository,
  ) {
    panel.iconPath = {
      light: vscode.Uri.joinPath(extensionUri, 'media', 'tab-light.svg'),
      dark: vscode.Uri.joinPath(extensionUri, 'media', 'tab-dark.svg'),
    };
    this.watching = panel.visible && vscode.window.state.focused;
    panel.webview.html = this.html();
    this.updateTitle();
    this.watchRepository();
    void vscode.commands.executeCommand('setContext', 'gitGraphMap.panelOpen', true);

    this.disposables.push(
      panel.onDidDispose(() => this.dispose()),
      panel.onDidChangeViewState(() => this.updateWatching()),
      vscode.window.onDidChangeWindowState(() => this.updateWatching()),
      panel.webview.onDidReceiveMessage((m: WebviewMessage) => this.onMessage(m)),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('gitGraphMap.maxCommits') || e.affectsConfiguration('gitGraphMap.showRemoteBranches') || e.affectsConfiguration('gitGraphMap.showPullRequests')) {
          this.pulls = null;
          this.load(true);
        }
        if (e.affectsConfiguration('gitGraphMap.showPhotos')) this.post({ type: 'photosChanged' });
      }),
    );
  }

  private setRepository(repo: Repository): void {
    if (repo.rootUri.toString() === this.repo.rootUri.toString()) return;
    this.look();
    this.tips = null;
    this.repo = repo;
    this.remotes = null;
    this.shown = null;
    this.updateTitle();
    this.postRepoSettings();
    this.watchRepository();
    this.load(false);
  }

  private updateTitle(): void {
    this.panel.title = `Git Graph · ${path.basename(this.repo.rootUri.fsPath)}`;
  }

  /** Reloads when you commit, switch branch, pull, and so on. */
  private watchRepository(): void {
    this.repoListener?.dispose();
    this.repoListener = this.repo.state.onDidChange(() => {
      // The uncommitted count changes often and is cheap, so send it right away.
      if (this.ready) this.post({ type: 'uncommitted', count: this.uncommitted() });
      if (this.refreshTimer) clearTimeout(this.refreshTimer);
      this.refreshTimer = setTimeout(() => void this.loadIfChanged(), REFRESH_DELAY_MS);
    });
  }

  /** VS Code reports a change after every `git status`, so first look if the history is a different one. */
  private async loadIfChanged(): Promise<void> {
    if (!this.ready) return;
    if (this.loading) {
      this.next ??= 'check';
      return;
    }
    const { cwd } = this;
    const refs = await readRefs(this.api.git.path, cwd, isOn('showRemoteBranches')).then(refKey, () => null);
    if (cwd !== this.cwd || (refs !== null && refs === this.shown)) return;
    await this.load(true);
  }

  private postRepoSettings(): void {
    const { root, repo } = this.settings.load(this.cwd);
    this.post({ type: 'repoSettings', root, settings: repo });
  }

  private post(msg: HostMessage): void {
    void this.panel.webview.postMessage(msg);
  }

  /** Coming back after a while starts a new visit. Leaving remembers what you saw. */
  private updateWatching(): void {
    const now = this.panel.visible && vscode.window.state.focused;
    if (now === this.watching) return;
    if (!now) this.look();
    this.watching = now;
    if (!now || !this.tips) return;
    this.arrive();
    this.look();
    void this.postNews();
  }

  private arrive(): void {
    const before = this.settings.loadVisits(this.cwd);
    const visits = arrive(before, seconds());
    if (visits && visits !== before) void this.settings.saveVisits(this.cwd, visits);
  }

  /** Remembers what is on screen as seen, if you are looking. */
  private look(): void {
    if (!this.tips || !this.watching) return;
    void this.settings.saveVisits(this.cwd, see(this.settings.loadVisits(this.cwd), this.tips, seconds()));
  }

  private async postNews(): Promise<void> {
    const { cwd, tips } = this;
    const run = ++this.newsRun;
    const since = this.settings.loadVisits(cwd)?.base;
    let hashes: string[] = [];
    try {
      const maxCommits = vscode.workspace.getConfiguration('gitGraphMap').get<number>('maxCommits', 3000);
      if (since && tips) hashes = await readNewSince(this.api.git.path, cwd, since.tips, tips, maxCommits);
    } catch (err) {
      console.error('[git-graph-map] looking for new commits failed', err);
    }
    if (run === this.newsRun && cwd === this.cwd) this.post({ type: 'news', news: { since: since?.at ?? 0, hashes } });
  }

  /** Files with changes that are not committed yet. */
  private uncommitted(): number {
    const s = this.repo.state;
    const files = new Set<string>();
    for (const list of [s.indexChanges, s.workingTreeChanges, s.mergeChanges, s.untrackedChanges ?? []]) {
      for (const c of list as { uri?: vscode.Uri }[]) files.add(c.uri?.toString() ?? String(files.size));
    }
    return files.size;
  }

  private get cwd(): string {
    return this.repo.rootUri.fsPath;
  }

  /** Done when the history was read, also when another load had to finish first. */
  private async load(keepView: boolean): Promise<void> {
    if (!this.ready) return;
    if (this.loading) {
      const waiting = this.next && this.next !== 'check' ? this.next.keepView : true;
      this.next = { keepView: keepView && waiting };
      return new Promise((done) => this.waiting.push(done));
    }
    this.loading = true;
    const { cwd } = this;
    this.post({ type: 'loading' });
    try {
      const cfg = vscode.workspace.getConfiguration('gitGraphMap');
      const [snap, me, tips] = await Promise.all([
        readSnapshot(this.api.git.path, cwd, {
          maxCommits: cfg.get<number>('maxCommits', 3000),
          includeRemotes: isOn('showRemoteBranches'),
        }),
        readMe(this.api.git.path, cwd),
        readTips(this.api.git.path, cwd),
      ]);
      // Another repository was opened meanwhile; its own load comes next.
      if (cwd !== this.cwd) return;
      this.shown = refKey(snap);
      this.headBranch = snap.headBranch;
      this.post({
        type: 'repo',
        payload: { repoName: path.basename(cwd), snapshot: snap, uncommitted: this.uncommitted(), me },
        keepView,
      });
      this.tips = tips;
      if (this.visiting !== cwd) {
        this.visiting = cwd;
        this.arrive();
      }
      this.look();
      void this.postNews();
      void this.loadPulls(false);
    } catch (err) {
      if (cwd !== this.cwd) return;
      this.shown = null;
      this.post({ type: 'error', message: messageOf(err) });
    } finally {
      this.loading = false;
      const { next } = this;
      this.next = null;
      if (next === 'check') void this.loadIfChanged();
      else if (next) {
        const { waiting } = this;
        this.waiting = [];
        void this.load(next.keepView).then(() => waiting.forEach((done) => done()));
      }
    }
  }

  private async onMessage(m: WebviewMessage): Promise<void> {
    switch (m.type) {
      case 'ready':
        this.ready = true;
        this.postRepoSettings();
        await this.load(false);
        if (this.file) this.showFile(this.file);
        this.file = null;
        break;
      case 'refresh':
        this.pulls = null;
        this.remotes = null;
        checks.resume();
        await this.load(true);
        break;
      case 'markSeen':
        if (!this.tips) break;
        await this.settings.saveVisits(this.cwd, see(null, this.tips, seconds()));
        await this.postNews();
        break;
      case 'details':
        try {
          const details = m.stash
            ? await readStashDetails(this.api.git.path, this.cwd, m.hash)
            : await readCommitDetails(this.api.git.path, this.cwd, m.hash, m.firstParent);
          this.post({ type: 'details', details });
        } catch (err) {
          this.post({ type: 'failed', key: m.hash, message: messageOf(err) });
          console.error('[git-graph-map] details failed', err);
        }
        break;
      case 'compare':
        try {
          this.post({ type: 'compare', result: await readCompare(this.api.git.path, this.cwd, m.from, m.to) });
        } catch (err) {
          this.post({ type: 'failed', key: `${m.from}..${m.to}`, message: messageOf(err) });
          console.error('[git-graph-map] compare failed', err);
        }
        break;
      case 'touched':
        try {
          this.post({ type: 'touched', files: await readTouched(this.api.git.path, this.cwd, m.ranges) });
        } catch (err) {
          console.error('[git-graph-map] changed files failed', err);
        }
        break;
      case 'openUrl':
        // Only pull request links from GitHub are opened.
        if (/^https:\/\/github\.com\//.test(m.url)) await vscode.env.openExternal(vscode.Uri.parse(m.url));
        break;
      case 'signInGitHub':
        try {
          await vscode.authentication.getSession('github', ['repo'], { createIfNone: true });
          this.pulls = null;
          pullCommits.resume();
          checks.resume();
          this.post({ type: 'signedIn' });
          await this.loadPulls(true);
        } catch {
          /* The person closed the sign-in. */
        }
        break;
      case 'fetch':
        await this.fetchBranch(m.branch);
        break;
      case 'action':
        try {
          const text = await runAction(this.api.git.path, this.cwd, m.action, this.headBranch);
          if (text) {
            this.post({ type: 'toast', text });
            this.load(true);
          }
        } catch (err) {
          void vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
        }
        break;
      case 'sync':
        await this.sync(m.way);
        break;
      case 'checks': {
        const remote = isOn('showPullRequests') ? await this.githubRemote() : null;
        this.post({ type: 'checks', checks: remote ? await checks.read(remote.repo, m.hashes, await this.githubToken()) : {} });
        break;
      }
      case 'fileHistory':
        try {
          this.post({ type: 'fileHistory', path: m.path, hashes: await readFileHistory(this.api.git.path, this.cwd, m.path, { includeRemotes: isOn('showRemoteBranches'), from: m.from }) });
        } catch (err) {
          this.post({ type: 'fileHistory', path: m.path, hashes: null });
          console.error('[git-graph-map] file history failed', err);
        }
        break;
      case 'files':
        try {
          this.post({ type: 'files', paths: await readFiles(this.api.git.path, this.cwd) });
        } catch (err) {
          console.error('[git-graph-map] list of files failed', err);
        }
        break;
      case 'stats':
        try {
          this.post({ type: 'stats', stats: await readStats(this.api.git.path, this.cwd, m.hashes) });
        } catch (err) {
          console.error('[git-graph-map] stats failed', err);
        }
        break;
      case 'avatars': {
        const none = Object.fromEntries(m.people.map((p) => [p.key, null]));
        if (!isOn('showPhotos')) {
          this.post({ type: 'avatars', urls: none });
          break;
        }
        const remote = await this.githubRemote();
        const urls = await avatars.resolve(remote?.repo ?? null, m.people, await this.githubToken());
        // The setting may have changed while GitHub was answering.
        this.post({ type: 'avatars', urls: isOn('showPhotos') ? urls : none });
        break;
      }
      case 'savePrefs':
        await this.settings.savePrefs(m.prefs);
        break;
      case 'saveRepoSettings':
        await this.settings.saveRepo(m.root, m.settings);
        break;
      case 'areas':
        try {
          const [areas, partial] = await Promise.all([readAreas(this.api.git.path, this.cwd, m.hashes), isPartialClone(this.api.git.path, this.cwd)]);
          this.post({ type: 'areas', areas, sizes: !partial });
        } catch (err) {
          console.error('[git-graph-map] folders failed', err);
        }
        break;
      case 'sizes':
        try {
          this.post({ type: 'sizes', sizes: await readSizes(this.api.git.path, this.cwd, m.hashes) });
        } catch (err) {
          console.error('[git-graph-map] sizes failed', err);
        }
        break;
      case 'pullCommits':
        this.post({ type: 'pullCommits', pulls: await this.readPullCommits(m.numbers) });
        break;
      case 'copy':
        await vscode.env.clipboard.writeText(m.text);
        this.post({ type: 'toast', text: `Copied ${m.label}` });
        break;
      case 'openChanges':
        await vscode.commands.executeCommand('workbench.view.scm');
        break;
      case 'openDiff':
        await this.openDiff(m.hash, m.firstParent, m.path, m.oldPath);
        break;
    }
  }

  /** Open pull requests for the branches on the map. Cached, because GitHub limits requests. */
  private async loadPulls(force: boolean): Promise<void> {
    if (!isOn('showPullRequests')) {
      this.post({ type: 'pulls', pulls: { state: 'none', items: [] } });
      return;
    }
    const remote = await this.githubRemote();
    if (!remote) {
      this.post({ type: 'pulls', pulls: { state: 'none', items: [] } });
      return;
    }
    const key = remote.repo;
    if (!force && this.pulls && this.pulls.key === key && Date.now() - this.pulls.at < PULLS_TTL_MS) {
      this.post({ type: 'pulls', pulls: this.pulls.info });
      return;
    }
    const info = await fetchPulls(remote, await this.githubToken());
    this.pulls = { key, at: Date.now(), info };
    this.post({ type: 'pulls', pulls: info });
  }

  /** Gets only this branch, also in clones that were set up to follow a single one. */
  private async fetchBranch(branch: string): Promise<void> {
    const { cwd, repo } = this;
    const remote = (await this.githubRemote())?.name;
    try {
      if (!remote || !/^[^\s:*?^~\\[]+$/.test(branch)) throw new Error('Unknown branch');
      await repo.fetch(remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`);
    } catch (err) {
      const said = (err as { stderr?: string }).stderr?.trim() || messageOf(err);
      this.post({ type: 'fetched', branch, ok: false });
      void vscode.window.showErrorMessage(`Couldn’t fetch ${branch}. ${said}`);
      return;
    }
    if (cwd !== this.cwd) return;
    await this.load(true);
    this.post({ type: 'fetched', branch, ok: true, remotesOff: !isOn('showRemoteBranches') });
  }

  private async sync(way: 'push' | 'pull'): Promise<void> {
    const { cwd, repo } = this;
    try {
      const text = await runSync(this.api.git.path, cwd, repo, way, this.headBranch);
      if (text && cwd === this.cwd) this.post({ type: 'toast', text });
    } catch (err) {
      void vscode.window.showErrorMessage(messageOf(err));
    }
    // Also when it failed: a fetch may have worked before that.
    if (cwd === this.cwd) await this.loadIfChanged();
    this.post({ type: 'synced' });
  }

  private async readPullCommits(numbers: number[]): Promise<Record<number, PullCommits>> {
    const repo = isOn('showPullRequests') ? pickPullsRepo(await this.readRemotes()) : null;
    if (!repo) return Object.fromEntries(numbers.map((n) => [n, { state: 'off', commits: [] }]));
    const isPublic = this.pulls?.key === repo && this.pulls.info.state === 'ok';
    return pullCommits.read(repo, numbers, await this.githubToken(), isPublic);
  }

  /** Read once per repository. */
  private readRemotes(): Promise<{ name: string; url: string }[]> {
    this.remotes ??= readRemotes(this.api.git.path, this.cwd).catch(() => []);
    return this.remotes;
  }

  /** The GitHub remote, if any. */
  private async githubRemote(): Promise<{ name: string; repo: string } | null> {
    return pickGitHubRemote(await this.readRemotes());
  }

  /** Uses a GitHub sign-in only if VS Code already has one; never asks. */
  private async githubToken(): Promise<string | undefined> {
    try {
      return (await vscode.authentication.getSession('github', ['repo'], { silent: true }))?.accessToken;
    } catch {
      return undefined;
    }
  }

  private async openDiff(hash: string, firstParent: string | undefined, file: string, oldFile?: string): Promise<void> {
    const parent = firstParent ?? (await firstParentOf(this.api.git.path, this.cwd, hash));
    const uri = vscode.Uri.joinPath(this.repo.rootUri, ...file.split('/'));
    const right = this.api.toGitUri(uri, hash);
    const short = hash.slice(0, 7);
    if (!parent) {
      await vscode.commands.executeCommand('vscode.open', right, { viewColumn: vscode.ViewColumn.Active });
      return;
    }
    const oldUri = vscode.Uri.joinPath(this.repo.rootUri, ...(oldFile ?? file).split('/'));
    const left = this.api.toGitUri(oldUri, parent);
    await vscode.commands.executeCommand('vscode.diff', left, right, `${path.basename(file)} (${short})`, {
      viewColumn: vscode.ViewColumn.Active,
      preview: true,
    });
  }

  private html(): string {
    const w = this.panel.webview;
    const nonce = [...Array(32)].map(() => Math.floor(Math.random() * 36).toString(36)).join('');
    const script = w.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview.js'));
    const style = w.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'style.css'));
    const saved = JSON.stringify(this.settings.load(this.cwd)).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${w.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${w.cspSource} data: ${AVATAR_HOSTS.join(' ')}; font-src ${w.cspSource};">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${style}">
<title>Git Graph</title>
</head>
<body>
<div id="app" data-settings="${saved}"></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }

  private dispose(): void {
    this.look();
    this.tips = null;
    GraphPanel.current = undefined;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.repoListener?.dispose();
    this.disposables.forEach((d) => d.dispose());
    void vscode.commands.executeCommand('setContext', 'gitGraphMap.panelOpen', false);
  }
}
