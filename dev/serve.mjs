// Dev preview: serves the webview in a normal browser with a fake VS Code API,
// reading a real repository through the same code the extension uses.
// Usage: node dev/serve.mjs [path-to-repo or GitHub link]   (default: dev/test-repo)
import * as esbuild from 'esbuild';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findGit } from './findGit.mjs';
import { openRepo } from './openRepo.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const PORT = Number(process.env.PORT) || 5178;
const git = findGit();
const defaultRepo = openRepo(git, process.argv[2] ?? join(here, 'test-repo'), join(here, '.cache', 'repos'));

// Bundle the Node-side code (git reading) and the webview.
const coreOut = join(here, '.cache', 'core.cjs');
await esbuild.build({
  stdin: {
    contents: `export { isPartialClone, readAreas, readFileHistory, readFiles, readStashDetails, readSizes, readSnapshot, readCommitDetails, readCompare, readMe, readNewSince, readRemotes, readStats, readTips, readTouched, runGit } from './src/git/repoReader'; export { CheckReader, PullCommitReader, fetchPulls, pickGitHubRemote, pickPullsRepo } from './src/git/github'; export { AvatarResolver } from './src/git/avatars'; export { arrive, see } from './src/core/visits';`,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: coreOut,
  logLevel: 'warning',
});
await esbuild.build({
  entryPoints: [join(root, 'src/webview/main.tsx')],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  outfile: join(root, 'dist/webview.js'),
  sourcemap: true,
  logLevel: 'warning',
});
const core = createRequire(import.meta.url)(coreOut);

const pullsCache = new Map();
let avatarResolver;
let pullCommitReader;
let checkReader;

async function readBody(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return JSON.parse(body || '{}');
}

/** The test repository isn't on GitHub. Its commits get an answer that is always the same. */
const pretendChecks = (hashes) =>
  Object.fromEntries(
    hashes.map((h) => {
      const n = parseInt(h.slice(0, 2), 16);
      return [h, n < 24 ? 'failed' : n < 32 ? 'running' : 'passed'];
    }),
  );

const send = (res, code, type, body) => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const repo = url.searchParams.get('repo') ? resolve(url.searchParams.get('repo')) : defaultRepo;
  try {
    if (url.pathname === '/') return send(res, 200, 'text/html', readFileSync(join(here, 'preview.html')));
    if (url.pathname === '/webview.js') return send(res, 200, 'text/javascript', readFileSync(join(root, 'dist/webview.js')));
    if (url.pathname === '/style.css') return send(res, 200, 'text/css', readFileSync(join(root, 'media/style.css')));
    if (url.pathname === '/graph') {
      const t0 = Date.now();
      const snap = await core.readSnapshot(git, repo, { maxCommits: Number(url.searchParams.get('max')) || 3000, includeRemotes: true });
      const status = await core.runGit(git, repo, ['status', '--porcelain']).catch(() => '');
      const uncommitted = status.split(/\r?\n/).filter(Boolean).length;
      const me = await core.readMe(git, repo);
      console.log(`graph ${basename(repo)}: ${snap.commits.length} commits in ${Date.now() - t0}ms`);
      return send(res, 200, 'application/json', JSON.stringify({ repoName: basename(repo), snapshot: snap, uncommitted, me }));
    }
    if (url.pathname === '/root') return send(res, 200, 'text/plain', defaultRepo);
    if (url.pathname === '/visit') {
      // The page keeps the visits; the rules are the extension's own. `days` pretends you were last here that long ago.
      const { visits, days } = await readBody(req);
      const now = Math.floor(Date.now() / 1000);
      const tips = await core.readTips(git, repo);
      let v = core.arrive(visits ?? null, now);
      if (days > 0) {
        const at = now - Math.round(days * 86400);
        const old = await core.runGit(git, repo, ['rev-list', '--all', `--before=${at}`]);
        v = { base: { tips: old.split(/\r?\n/).filter(Boolean), at }, last: { tips, at: now } };
      }
      v = core.see(v, tips, now);
      const hashes = await core.readNewSince(git, repo, v.base.tips, tips, Number(url.searchParams.get('max')) || 3000);
      return send(res, 200, 'application/json', JSON.stringify({ visits: days > 0 ? null : v, news: { since: v.base.at, hashes } }));
    }
    if (url.pathname === '/compare') {
      const d = await core.readCompare(git, repo, url.searchParams.get('from'), url.searchParams.get('to'));
      return send(res, 200, 'application/json', JSON.stringify(d));
    }
    if (url.pathname === '/stats') {
      const { hashes } = await readBody(req);
      return send(res, 200, 'application/json', JSON.stringify(await core.readStats(git, repo, hashes ?? [])));
    }
    if (url.pathname === '/touched') {
      const { ranges } = await readBody(req);
      return send(res, 200, 'application/json', JSON.stringify({ files: await core.readTouched(git, repo, ranges ?? []) }));
    }
    if (url.pathname === '/areas') {
      const { hashes } = await readBody(req);
      const [areas, partial] = await Promise.all([core.readAreas(git, repo, hashes ?? []), core.isPartialClone(git, repo)]);
      return send(res, 200, 'application/json', JSON.stringify({ areas, sizes: !partial }));
    }
    if (url.pathname === '/sizes') {
      const { hashes } = await readBody(req);
      return send(res, 200, 'application/json', JSON.stringify({ sizes: await core.readSizes(git, repo, hashes ?? []) }));
    }
    if (url.pathname === '/pullCommits') {
      const { numbers } = await readBody(req);
      pullCommitReader ??= new core.PullCommitReader();
      const from = core.pickPullsRepo(await core.readRemotes(git, repo));
      const pulls = from
        ? await pullCommitReader.read(from, numbers ?? [], process.env.GITHUB_TOKEN, pullsCache.get(from)?.info.state === 'ok')
        : Object.fromEntries((numbers ?? []).map((n) => [n, { state: 'off', commits: [] }]));
      return send(res, 200, 'application/json', JSON.stringify({ pulls }));
    }
    if (url.pathname === '/avatars') {
      const { people } = await readBody(req);
      avatarResolver ??= new core.AvatarResolver();
      const remote = core.pickGitHubRemote(await core.readRemotes(git, repo));
      const urls = await avatarResolver.resolve(remote?.repo ?? null, people ?? [], process.env.GITHUB_TOKEN);
      return send(res, 200, 'application/json', JSON.stringify(urls));
    }
    if (url.pathname === '/pulls') {
      // Cached per repository: GitHub allows 60 requests an hour without a token.
      const remote = core.pickGitHubRemote(await core.readRemotes(git, repo));
      if (!remote) return send(res, 200, 'application/json', JSON.stringify({ state: 'none', items: [] }));
      const hit = pullsCache.get(remote.repo);
      if (hit && Date.now() - hit.at < 5 * 60 * 1000) return send(res, 200, 'application/json', JSON.stringify(hit.info));
      const info = await core.fetchPulls(remote, process.env.GITHUB_TOKEN);
      pullsCache.set(remote.repo, { at: Date.now(), info });
      return send(res, 200, 'application/json', JSON.stringify(info));
    }
    if (url.pathname === '/checks') {
      const { hashes } = await readBody(req);
      const remote = core.pickGitHubRemote(await core.readRemotes(git, repo));
      checkReader ??= new core.CheckReader();
      const checks = remote ? await checkReader.read(remote.repo, hashes ?? [], process.env.GITHUB_TOKEN) : pretendChecks(hashes ?? []);
      return send(res, 200, 'application/json', JSON.stringify({ checks }));
    }
    if (url.pathname === '/files') return send(res, 200, 'application/json', JSON.stringify({ paths: await core.readFiles(git, repo) }));
    if (url.pathname === '/fileHistory') {
      const { path, from } = await readBody(req);
      const hashes = await core.readFileHistory(git, repo, path, { includeRemotes: true, from }).catch(() => null);
      return send(res, 200, 'application/json', JSON.stringify({ path, hashes }));
    }
    if (url.pathname === '/details') {
      const hash = url.searchParams.get('hash');
      const d = url.searchParams.get('stash') ? await core.readStashDetails(git, repo, hash) : await core.readCommitDetails(git, repo, hash, url.searchParams.get('parent') || undefined);
      return send(res, 200, 'application/json', JSON.stringify(d));
    }
    send(res, 404, 'text/plain', 'Not found');
  } catch (err) {
    console.error(err);
    send(res, 500, 'application/json', JSON.stringify({ error: String(err?.message ?? err) }));
  }
})
  .on('error', (err) => {
    if (err.code !== 'EADDRINUSE') throw err;
    console.error(`A preview is already running on port ${PORT}. Stop it with Ctrl+C in its terminal and try again.`);
    process.exit(1);
  })
  .listen(PORT, () => console.log(`Git Graph preview on http://localhost:${PORT} (repo: ${defaultRepo})`));
