// Builds dev/test-repo: a fake project with 45 branches, merges, tags, stashes and
// a remote that is a bit ahead and a bit behind, using `git fast-import` so it takes a second, not minutes.
// Usage: node dev/make-test-repo.mjs
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findGit } from './findGit.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), 'test-repo');
const git = findGit();
const run = (args, input) => {
  const r = spawnSync(git, args, { cwd: root, input, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
};

let seed = 7;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (a) => a[Math.floor(rnd() * a.length)];

const AUTHORS = ['Ana Silva', 'Rui Matos', 'João Costa', 'Marta Reis', 'Pedro Lima', 'Inês Sousa', 'Tiago Nunes', 'Sara Melo'];
const PREFIX = ['feat', 'fix', 'chore', 'refactor', 'exp'];
const WORDS = 'login dark-mode payments profile notifications search cache api-v2 onboarding sprites animations i18n logs export-pdf settings chat upload map charts tests webview shortcuts sounds backup sync auth dashboard emails filters pagination tooltips menu perf a11y build deploy docs avatar fonts icons cart checkout reviews badges telemetry'.split(' ');
const VERBS = ['Add', 'Fix', 'Improve', 'Remove', 'Update', 'Simplify', 'Test', 'Tweak', 'Clean up', 'Speed up'];
const NOUNS = ['validation', 'layout', 'styles', 'icons', 'copy', 'tests', 'cache', 'routes', 'types', 'animation', 'errors', 'buttons', 'scroll', 'colours', 'config'];

const SPAN = 900; // time units; one unit = 2 hours
// It ends now, so there is work in progress to look at.
const T0 = Math.floor(Date.now() / 1000) - SPAN * 7200;
const at = (t) => T0 + Math.round(t * 7200);

// --- Plan the history -----------------------------------------------------------
const events = [];
for (let t = 0; t < SPAN; t += 3 + rnd() * 6) events.push({ t, kind: 'main' });
const used = new Set();
const branches = [];
for (let i = 0; i < 45; i++) {
  let name;
  do name = `${pick(PREFIX)}/${pick(WORDS)}`;
  while (used.has(name));
  used.add(name);
  const start = 5 + rnd() * (SPAN - 60);
  const open = rnd() < 0.27;
  const end = open ? SPAN - rnd() * 40 : Math.min(SPAN - 8, start + 25 + rnd() * 160);
  const b = { name, author: pick(AUTHORS), open, deleteAfterMerge: !open && rnd() < 0.55 };
  branches.push(b);
  events.push({ t: start, kind: 'fork', b });
  for (let t = start + 2 + rnd() * 5; t < end; t += 3 + rnd() * 9) events.push({ t, kind: 'commit', b });
  if (rnd() < 0.2) events.push({ t: (start + end) / 2, kind: 'sync', b });
  if (!open) events.push({ t: end + 2, kind: 'merge', b });
}
events.sort((a, b) => a.t - b.t);

// --- Write a fast-import stream ---------------------------------------------------
let mark = 0;
let mainTip = 0;
let fileNo = 0;
const out = [];
const data = (s) => `data ${Buffer.byteLength(s)}\n${s}\n`;
const who = (name, t) => `${name} <${name.split(' ')[0].toLowerCase()}@example.com> ${at(t)} +0000`;
function commit(ref, author, t, msg, from, merge) {
  mark++;
  // Branches mostly keep to their own folder, but now and then two of them change the same file.
  const n = fileNo++;
  const folder = ref.startsWith('refs/heads/main') || n % 7 === 0 ? 'src' : `src/${ref.split('/').pop()}`;
  const content = `${msg}\n${mark}\n`;
  out.push(
    `commit ${ref}\nmark :${mark}\nauthor ${who(author, t)}\ncommitter ${who(author, t)}\n${data(msg)}` +
      (from ? `from :${from}\n` : '') +
      (merge ? `merge :${merge}\n` : '') +
      `M 100644 inline ${folder}/file${n % 40}.ts\n${data(content)}\n`,
  );
  return mark;
}
const say = () => `${pick(VERBS)} ${pick(NOUNS)}`;
let tagN = 0;
let lastTagT = 0;
let remoteMark = 0;
for (const e of events) {
  if (e.kind === 'main') {
    mainTip = commit('refs/heads/main', pick(AUTHORS), e.t, mainTip ? say() : 'Initial commit', mainTip);
    if (e.t - lastTagT > 120) {
      lastTagT = e.t;
      out.push(`reset refs/tags/v0.${++tagN}\nfrom :${mainTip}\n\n`);
    }
    if (e.t < SPAN - 30) remoteMark = mainTip;
  } else if (e.kind === 'fork') {
    e.b.tip = mainTip;
  } else if (e.kind === 'commit') {
    e.b.tip = commit(`refs/heads/${e.b.name}`, e.b.author, e.t, say(), e.b.tip);
  } else if (e.kind === 'sync') {
    e.b.tip = commit(`refs/heads/${e.b.name}`, e.b.author, e.t, `Merge branch 'main' into ${e.b.name}`, e.b.tip, mainTip);
  } else if (e.kind === 'merge') {
    if (e.b.tip === mainTip) continue;
    mainTip = commit('refs/heads/main', pick(AUTHORS), e.t, `Merge branch '${e.b.name}'`, mainTip, e.b.tip);
  }
}
out.push(`reset refs/remotes/origin/main\nfrom :${remoteMark}\n\n`);

// --- Create the repository ------------------------------------------------------------
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
run(['init', '-q', '-b', 'main']);
run(['fast-import', '--quiet'], out.join(''));
const toDelete = branches.filter((b) => b.deleteAfterMerge).map((b) => b.name);
if (toDelete.length) run(['branch', '-D', ...toDelete]);
const head = branches.filter((b) => b.open).sort((a, b) => b.tip - a.tip)[0];
run(['symbolic-ref', 'HEAD', `refs/heads/${head.name}`]);
run(['reset', '-q', '--hard']);

// Someone else pushed a commit to the branch you are on, and two of yours aren't there yet.
const me = ['-c', 'user.name=Ana Silva', '-c', 'user.email=ana@example.com'];
const theirs = run(['-c', 'user.name=Rui Matos', '-c', 'user.email=rui@example.com', 'commit-tree', '-p', 'HEAD~2', '-m', 'Fix a typo', 'HEAD~2^{tree}']).trim();
run(['remote', 'add', 'origin', 'https://git.example.com/team/app.git']);
run(['update-ref', `refs/remotes/origin/${head.name}`, theirs]);
for (const name of ['main', head.name]) {
  run(['config', `branch.${name}.remote`, 'origin']);
  run(['config', `branch.${name}.merge`, `refs/heads/${name}`]);
}

// Work that was put aside: on main, and on the branch you are on.
const putAside = (text, args) => {
  writeFileSync(join(root, run(['ls-files']).split('\n')[0]), text);
  writeFileSync(join(root, 'notes.txt'), `${text}\n`);
  run([...me, 'stash', 'push', '-q', '-u', ...args]);
};
run(['checkout', '-q', 'main']);
putAside('Try a bigger header\n', ['-m', 'Try a bigger header']);
run(['checkout', '-q', head.name]);
putAside('Half a fix\nfor the login\n', []);

const count = run(['rev-list', '--all', '--count']).trim();
console.log(`Made ${root}: ${count} commits, ${branches.length} branches (${toDelete.length} deleted after merge), HEAD on ${head.name}`);
