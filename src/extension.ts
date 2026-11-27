import * as path from 'node:path';
import * as vscode from 'vscode';
import type { API, GitExtension, Repository } from './git/gitApi';
import { GraphPanel } from './vscode/graphPanel';

let api: API | undefined;

async function getGitApi(): Promise<API | undefined> {
  if (api) return api;
  const ext = vscode.extensions.getExtension<GitExtension>('vscode.git');
  if (!ext) return undefined;
  const exports = ext.isActive ? ext.exports : await ext.activate();
  if (!exports.enabled) return undefined;
  api = exports.getAPI(1);
  return api;
}

/** Waits a moment for the git extension to find repositories after startup. */
function waitForRepository(a: API, ms: number): Promise<void> {
  if (a.repositories.length) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      sub.dispose();
      resolve();
    }, ms);
    const sub = a.onDidOpenRepository(() => {
      clearTimeout(timer);
      sub.dispose();
      resolve();
    });
  });
}

async function pickRepository(a: API): Promise<Repository | undefined> {
  await waitForRepository(a, 3000);
  const active = vscode.window.activeTextEditor?.document.uri;
  if (active) {
    const r = a.getRepository(active);
    if (r) return r;
  }
  if (a.repositories.length <= 1) return a.repositories[0];
  const choice = await vscode.window.showQuickPick(
    a.repositories.map((r) => ({ label: path.basename(r.rootUri.fsPath), description: r.rootUri.fsPath, repo: r })),
    { placeHolder: 'Which repository do you want to see?' },
  );
  return choice?.repo;
}

async function open(context: vscode.ExtensionContext): Promise<void> {
  const a = await getGitApi();
  if (!a) {
    void vscode.window.showWarningMessage('Git Graph needs the built-in Git extension. Turn on "git.enabled" in settings and try again.');
    return;
  }
  const repo = await pickRepository(a);
  if (!repo) {
    if (a.repositories.length === 0) {
      void vscode.window.showInformationMessage('No git repository is open. Open a folder that uses git, then try again.');
    }
    return;
  }
  GraphPanel.show(context.extensionUri, a, repo);
}

function createStatusBar(context: vscode.ExtensionContext): void {
  const item = vscode.window.createStatusBarItem('gitGraphMap.status', vscode.StatusBarAlignment.Left, 99);
  item.name = 'Git Graph';
  item.text = '$(graph) Graph';
  item.tooltip = 'Open Git Graph';
  item.command = 'gitGraphMap.open';
  context.subscriptions.push(item);

  const update = () => {
    const enabled = vscode.workspace.getConfiguration('gitGraphMap').get<boolean>('showStatusBar', true);
    if (enabled && api && api.repositories.length > 0) item.show();
    else item.hide();
  };
  void getGitApi().then((a) => {
    if (!a) return;
    context.subscriptions.push(a.onDidOpenRepository(update), a.onDidCloseRepository(update));
    update();
  });
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('gitGraphMap.showStatusBar')) update();
    }),
  );
}

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('gitGraphMap.open', () => open(context)),
    vscode.commands.registerCommand('gitGraphMap.refresh', () => GraphPanel.refresh()),
  );
  createStatusBar(context);
}

export function deactivate(): void {}
