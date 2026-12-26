// Turns a Scenaria commit into one commit in this repository. README.md explains the options.
import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';
import { parseArgs } from 'node:util';
import { isText, rewrite, toNew } from './map.mjs';

const { values: options } = parseArgs({ options: {
  source: { type: 'string' }, commit: { type: 'string' }, branch: { type: 'string' }, since: { type: 'string' },
  onto: { type: 'string', default: 'origin/main' }, out: { type: 'string' },
  confirm: { type: 'string', multiple: true, default: [] }, force: { type: 'boolean', default: false },
} });
if (!options.source || !options.commit || !options.out) {
  throw new Error('Use: import.mjs --source <Scenaria clone> --commit <commit> --out <branch> [--branch <commit>] [--since <commit>] [--onto <commit>] [--confirm <file>]... [--force]');
}
const git = (cwd, args, input) => execFileSync('git', args, { cwd, input, maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'inherit'] });
const source = (...args) => git(options.source, args);
const here = (...args) => git('.', args);
const id = (run, name) => run('rev-parse', '--verify', `${name}^{commit}`).toString().trim();
const isAncestor = (older, newer) => { try { source('merge-base', '--is-ancestor', older, newer); return true; } catch { return false; } };

const base = id(here, options.onto);
const main = id(source, options.commit);
const branch = options.branch && id(source, options.branch);
if (branch && !isAncestor(main, branch)) throw new Error(`Merge ${main} into the branch first. It is not part of ${branch}.`);

// A file that is merged by hand is not in the result, so every change to it needs a person.
const [from, to] = branch ? [main, branch] : [options.since && id(source, options.since), main];
if (from) {
  const names = source('diff', '--name-only', '--no-renames', '-z', from, to).toString().split('\0').filter(Boolean);
  const byHand = names.filter(name => toNew(name) === null);
  const open = byHand.filter(name => !options.confirm.includes(name));
  const unused = options.confirm.filter(name => !byHand.includes(name));
  if (open.length) throw new Error(`These files are merged by hand and changed. Carry each change over, then name it with --confirm:\n${open.map(name => `  git diff ${from} ${to} -- ${name}`).join('\n')}`);
  if (unused.length) throw new Error(`Nothing to confirm in ${unused.join(', ')}`);
}

// `known` holds the folders of an earlier commit, so that text about a deleted folder still changes.
function read(commit, known = []) {
  const entries = source('ls-tree', '-r', '-z', commit).toString().split('\0').filter(Boolean).map(line => {
    const [, mode, type, blob, path] = /^(\d+) (\w+) (\w+)\t([^]*)$/.exec(line);
    if (type !== 'blob' || !/^100(644|755)$/.test(mode)) throw new Error(`Unsupported ${type} with mode ${mode} at ${path}`);
    return { mode, blob, path };
  });
  const unknown = entries.filter(entry => toNew(entry.path) === undefined);
  if (unknown.length) throw new Error(`No rule for:\n${unknown.map(entry => `  ${entry.path}`).join('\n')}`);
  const strange = entries.filter(entry => toNew(entry.path) !== null && isText(entry.path) === undefined);
  if (strange.length) throw new Error(`Say in map.mjs whether these hold text with paths:\n${strange.map(entry => `  ${entry.path}`).join('\n')}`);
  const files = new Set(entries.map(entry => entry.path));
  const folders = new Set(known);
  for (const file of files) for (let folder = posix.dirname(file); folder !== '.'; folder = posix.dirname(folder)) folders.add(folder);

  const moved = entries.filter(entry => toNew(entry.path) !== null);
  const bodies = git(options.source, ['cat-file', '--batch'], moved.map(entry => `${entry.blob}\n`).join(''));
  const result = new Map();
  let at = 0;
  let edited = 0;
  for (const entry of moved) {
    const end = bodies.indexOf(10, at);
    const size = Number(bodies.subarray(at, end).toString().split(' ')[2]);
    let body = bodies.subarray(end + 1, end + 1 + size);
    at = end + 2 + size;
    if (isText(entry.path)) {
      const text = body.toString('utf8');
      if (!Buffer.from(text).equals(body)) throw new Error(`${entry.path} is not UTF-8`);
      const next = rewrite(entry.path, text, { files, folders });
      if (next !== text) { body = Buffer.from(next); edited++; }
    }
    const path = toNew(entry.path);
    if (result.has(path)) throw new Error(`Two files map to ${path}`);
    result.set(path, { mode: entry.mode, body });
  }
  return { files: result, folders, edited, left: entries.filter(entry => toNew(entry.path) === null).map(entry => entry.path) };
}

const first = read(main);
const second = branch && read(branch, first.folders);
const present = new Set(here('ls-tree', '-r', '-z', '--name-only', base).toString().split('\0').filter(Boolean));
const taken = [...first.files.keys(), ...(second?.files.keys() ?? [])].filter(path => present.has(path));
const extra = [...present].filter(path => /^(apps|libs|docs)\/scenaria\//.test(path));
if (taken.length || extra.length) throw new Error(`${options.onto} already holds:\n${[...new Set([...taken, ...extra])].slice(0, 20).map(path => `  ${path}`).join('\n')}`);

const chunks = [];
const quote = path => `"${path.replace(/[\\"]/g, '\\$&').replaceAll('\n', '\\n')}"`;
const person = here('var', 'GIT_COMMITTER_IDENT').toString().trim().replace(/ \d+ [-+]\d+$/, '');
function commit(mark, parent, sha, message, files, previous) {
  // The source commit's own date, so that a second run gives the same commit.
  const date = source('show', '-s', '--format=%ct', sha).toString().trim();
  const body = Buffer.from(message);
  chunks.push(`commit refs/heads/${options.out}\nmark :${mark}\nauthor ${person} ${date} +0000\ncommitter ${person} ${date} +0000\ndata ${body.length}\n`, body, `\nfrom ${parent}\n`);
  for (const path of previous.keys()) if (!files.has(path)) chunks.push(`D ${quote(path)}\n`);
  for (const [path, { mode, body: content }] of files) {
    const before = previous.get(path);
    if (before && before.mode === mode && before.body.equals(content)) continue;
    chunks.push(`M ${mode} inline ${quote(path)}\ndata ${content.length}\n`, content, '\n');
  }
  chunks.push('\n');
}
const at = name => source('show', '-s', '--format=%s', name).toString().trim();
commit(1, base, main, `feat(scenaria): move Scenaria into the workspace\n\nFiles from octadecimal/scenaria at commit\n${main}.\n`, first.files, new Map());
if (second) commit(2, ':1', branch, `${at(branch)}\n\nFrom octadecimal/scenaria at commit\n${branch}.\n`, second.files, first.files);
chunks.push('done\n');

if (here('worktree', 'list', '--porcelain').toString().includes(`branch refs/heads/${options.out}\n`)) throw new Error(`${options.out} is checked out in a worktree`);
git('.', ['fast-import', '--quiet', '--done', '--date-format=raw', ...(options.force ? ['--force'] : [])], Buffer.concat(chunks.map(chunk => Buffer.from(chunk))));
const result = id(here, `refs/heads/${options.out}`);
console.log(JSON.stringify({
  source: main, ...(branch && { branch }), onto: base, commit: result,
  tree: here('rev-parse', `${result}^{tree}`).toString().trim(), files: (second ?? first).files.size, edited: (second ?? first).edited,
  ...(second && { changed: here('diff', '--shortstat', `${result}~`, result).toString().trim(), sourceChanged: source('diff', '--shortstat', main, branch).toString().trim() }),
  byHand: first.left,
}, null, 2));
