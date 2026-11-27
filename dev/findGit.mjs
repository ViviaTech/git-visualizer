// Finds a git executable for the dev tools (the extension itself uses VS Code's git).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function findGit() {
  if (process.env.GIT_PATH && existsSync(process.env.GIT_PATH)) return process.env.GIT_PATH;
  if (spawnSync('git', ['--version']).status === 0) return 'git';
  const candidates = [
    'C:\\Program Files\\Git\\cmd\\git.exe',
    join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Git', 'cmd', 'git.exe'),
  ];
  const desktop = join(process.env.LOCALAPPDATA ?? '', 'GitHubDesktop');
  if (existsSync(desktop)) {
    for (const d of readdirSync(desktop).filter((n) => n.startsWith('app-')).sort().reverse()) {
      candidates.push(join(desktop, d, 'resources', 'app', 'git', 'cmd', 'git.exe'));
    }
  }
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('git not found. Set GIT_PATH to your git executable.');
  return found;
}
