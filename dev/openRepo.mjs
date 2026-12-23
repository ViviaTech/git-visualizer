// Turns what you type after `npm run preview --` into a folder with a git repository.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** ["owner", "repo"] from a GitHub link, also one copied from inside the repository. */
const fromLink = (text) => /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(text)?.slice(1);

function stop(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

/** A folder on this computer, or a GitHub link, which is copied to `cache` and updated the next time. */
export function openRepo(git, text, cache) {
  const link = fromLink(text);
  if (!link) {
    const dir = resolve(text);
    if (!existsSync(dir)) stop(`This folder doesn't exist: ${dir}\nGive the path of a repository on your computer, or a link like https://github.com/owner/repo`);
    if (spawnSync(git, ['rev-parse', '--git-dir'], { cwd: dir }).status !== 0) stop(`This folder isn't a git repository: ${dir}`);
    return dir;
  }
  const [owner, name] = link;
  const url = `https://github.com/${owner}/${name}.git`;
  const dir = join(cache, owner, name);
  if (existsSync(join(dir, 'HEAD'))) {
    console.log(`Updating ${owner}/${name}…`);
    const { status } = spawnSync(git, ['fetch', '--prune', '--tags', '--force', 'origin', '+refs/heads/*:refs/heads/*'], { cwd: dir, stdio: 'inherit' });
    if (status !== 0) console.log('Could not update it, so this shows the copy from last time.');
    return dir;
  }
  console.log(`Downloading the history of ${owner}/${name}…`);
  mkdirSync(dirname(dir), { recursive: true });
  // Only the history: the contents of files arrive when something needs them, so big repositories open quickly.
  const { status } = spawnSync(git, ['clone', '--bare', '--filter=blob:none', '--', url, dir], { stdio: 'inherit' });
  if (status !== 0) stop(`Couldn't download ${url}. Check the link and your connection. A private repository needs git to be signed in to GitHub.`);
  return dir;
}
