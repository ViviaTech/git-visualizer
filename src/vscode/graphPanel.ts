/** The editor tab that shows the map, opened beside the current editor. */
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { HostMessage, WebviewMessage } from '../core/protocol';
import type { API, Repository } from '../git/gitApi';
import type { PullsInfo } from '../core/types';
import { AVATAR_HOSTS, AvatarResolver } from '../git/avatars';
import { fetchPulls, pickGitHubRemote } from '../git/github';
import { firstParentOf, readCommitDetails, readCompare, readMe, readRemotes, readSnapshot, readStats } from '../git/repoReader';
import { runAction } from './actions';

const REFRESH_DELAY_MS = 600;
/** GitHub allows 60 requests an hour without signing in, so pull requests are cached. */
const PULLS_TTL_MS = 3 * 60 * 1000;

/** Photos are looked up once per VS Code session and shared by all repositories. */
const avatars = new AvatarResolver();

export class GraphPanel {
  private static current: GraphPanel | undefined;

  private readonly disposables: vscode.Disposable[] = [];
  private repoListener: vscode.Disposable | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private loading = false;
  private pending = false;
  private ready = false;
  private headBranch: string | null = null;
  private pulls: { key: string; at: number; info: PullsInfo } | null = null;
  private github: Promise<{ name: string; repo: string } | null> | null = null;

  static show(extensionUri: vscode.Uri, api: API, repo: Repository): void {
    if (GraphPanel.current) {
      GraphPanel.current.setRepository(repo);
      GraphPanel.current.panel.reveal(undefined, false);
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
    GraphPanel.current = new GraphPanel(panel, extensionUri, api, repo);
  }

  static refresh(): void {
    GraphPanel.current?.load(true);
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly extensionUri: vscode.Uri,
    private readonly api: API,
    private repo: Repository,
  ) {
    panel.iconPath = {
      light: vscode.Uri.joinPath(extensionUri, 'media', 'tab-light.svg'),
      dark: vscode.Uri.joinPath(extensionUri, 'media', 'tab-dark.svg'),
    };
    panel.webview.html = this.html();
    this.updateTitle();
    this.watchRepository();
    void vscode.commands.executeCommand('setContext', 'gitGraphMap.panelOpen', true);

    this.disposables.push(
      panel.onDidDispose(() => this.dispose()),
      panel.webview.onDidReceiveMessage((m: WebviewMessage) => this.onMessage(m)),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('gitGraphMap.maxCommits') || e.affectsConfiguration('gitGraphMap.showRemoteBranches') || e.affectsConfiguration('gitGraphMap.showPullRequests')) {
          this.pulls = null;
          this.load(true);
        }
      }),
    );
  }

  private setRepository(repo: Repository): void {
    if (repo.rootUri.toString() === this.repo.rootUri.toString()) return;
    this.repo = repo;
    this.github = null;
    this.updateTitle();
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
      this.refreshTimer = setTimeout(() => this.load(true), REFRESH_DELAY_MS);
    });
  }

  private post(msg: HostMessage): void {
    void this.panel.webview.postMessage(msg);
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

  private async load(keepView: boolean): Promise<void> {
    if (!this.ready) return;
    if (this.loading) {
      this.pending = true;
      return;
    }
    this.loading = true;
    this.post({ type: 'loading' });
    try {
      const cfg = vscode.workspace.getConfiguration('gitGraphMap');
      const [snap, me] = await Promise.all([
        readSnapshot(this.api.git.path, this.cwd, {
          maxCommits: cfg.get<number>('maxCommits', 3000),
          includeRemotes: cfg.get<boolean>('showRemoteBranches', true),
        }),
        readMe(this.api.git.path, this.cwd),
      ]);
      this.headBranch = snap.headBranch;
      this.post({
        type: 'repo',
        payload: { repoName: path.basename(this.cwd), snapshot: snap, uncommitted: this.uncommitted(), me },
        keepView,
      });
      void this.loadPulls(false);
    } catch (err) {
      this.post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      this.loading = false;
      if (this.pending) {
        this.pending = false;
        void this.load(true);
      }
    }
  }

  private async onMessage(m: WebviewMessage): Promise<void> {
    switch (m.type) {
      case 'ready':
        this.ready = true;
        await this.load(false);
        break;
      case 'refresh':
        this.pulls = null;
        this.github = null;
        await this.load(true);
        break;
      case 'details':
        try {
          const details = await readCommitDetails(this.api.git.path, this.cwd, m.hash, m.firstParent);
          this.post({ type: 'details', details });
        } catch (err) {
          this.post({ type: 'details', details: { hash: m.hash, message: '', files: [] } });
          console.error('[git-graph-map] details failed', err);
        }
        break;
      case 'compare':
        try {
          this.post({ type: 'compare', result: await readCompare(this.api.git.path, this.cwd, m.from, m.to) });
        } catch (err) {
          this.post({ type: 'compare', result: { from: m.from, to: m.to, files: [] } });
          console.error('[git-graph-map] compare failed', err);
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
          await this.loadPulls(true);
        } catch {
          /* The person closed the sign-in. */
        }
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
      case 'stats':
        try {
          this.post({ type: 'stats', stats: await readStats(this.api.git.path, this.cwd, m.hashes) });
        } catch (err) {
          console.error('[git-graph-map] stats failed', err);
        }
        break;
      case 'avatars': {
        const remote = await this.githubRemote();
        const urls = await avatars.resolve(remote?.repo ?? null, m.people, await this.githubToken());
        this.post({ type: 'avatars', urls });
        break;
      }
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
    if (!vscode.workspace.getConfiguration('gitGraphMap').get<boolean>('showPullRequests', true)) {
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

  /** The GitHub remote, if any. Read once per repository. */
  private githubRemote(): Promise<{ name: string; repo: string } | null> {
    this.github ??= readRemotes(this.api.git.path, this.cwd).then(pickGitHubRemote, () => null);
    return this.github;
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
<div id="app"></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }

  private dispose(): void {
    GraphPanel.current = undefined;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.repoListener?.dispose();
    this.disposables.forEach((d) => d.dispose());
    void vscode.commands.executeCommand('setContext', 'gitGraphMap.panelOpen', false);
  }
}
