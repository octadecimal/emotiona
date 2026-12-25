// Rewrites every path that the move to apps/emotiona, libs/emotiona and docs/emotiona
// changed. It runs once, on the commit that only renames files, and is then removed.
//
// Usage: node scripts/ci/move-emotiona.mjs [--log]
//
// To check it, run it on a clean checkout of the rename commit and compare the tree
// with the next commit. It installs the workspace so that Prettier can format the
// imports whose length changed, and it needs Cargo for rustfmt.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';

const moves = Object.entries({
  'apps/studio': 'apps/emotiona/studio',
  'crates/emotiona-api': 'apps/emotiona/api',
  'crates/emotiona-core': 'libs/emotiona/core',
  'crates/emotiona-contract': 'libs/emotiona/contract',
  'crates/emotiona-export': 'libs/emotiona/export',
  'packages/emotiona-consumer': 'libs/emotiona/consumer',
  'docs/brand': 'docs/emotiona/brand',
  'docs/reel-strips': 'docs/emotiona/reel-strips',
  'docs/solar-ridge': 'docs/emotiona/solar-ridge',
  'docs/studio-design': 'docs/emotiona/studio-design',
  'docs/symbol-model': 'docs/emotiona/symbol-model',
});

// Left alone: records of the past, tests that need the old folders, and files the
// server hashes. The draft rule describes the old folders and goes next.
const untouched = [
  /^scripts\/ci\/move-emotiona\.mjs$/,
  /^scripts\/release\/(?:draft-rule\.json|rule\.test\.ts|fixtures\/)/,
  /^docs\/plans\/(?!.*\.md$)/,
  /^deploy\/(?!.*\.md$)/,
];
// Plans keep their text, and so do the deploy documents. Only their links change.
const linksOnly = [/^docs\/plans\.md$/, /^docs\/plans\//, /^deploy\//, /^docs\/emotiona\/solar-ridge\/implementation-plan\.md$/];
// Members see this sentence in the verifier, and it is part of the built files.
const shipped = 'the Rust release gate (crates/emotiona-export::read_run_package)';
// Folders that a path in a string can start from when it isn't the file's own.
const workingFolders = ['apps/studio/src', 'apps/studio', 'packages/emotiona-consumer'];

const log = process.argv.includes('--log') ? (...parts) => console.log(...parts) : () => {};
const under = (path, folder) => path === folder || path.startsWith(`${folder}/`);
const swap = (path, from, to) => {
  for (const pair of moves) if (under(path, pair[from])) return pair[to] + path.slice(pair[from].length);
  return path;
};
const toNew = (path) => swap(path, 0, 1);
const toOld = (path) => swap(path, 1, 0);

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
const known = new Set(['', 'node_modules', 'target']);
for (const file of files) {
  for (let path = toOld(file); path !== '.'; path = posix.dirname(path)) {
    known.add(path);
    known.add(path.replace(/(?:\.d)?\.\w+$/, '')); // An import without its extension.
  }
}
const exists = (path) => known.has(path) || path.startsWith('node_modules/');

// The new spelling of a relative path, or undefined when it points at nothing known.
function relative(folder, text) {
  const target = posix.normalize(posix.join(folder, text)).replace(/\/$/, '').replace(/^\.$/, '');
  if (target.startsWith('..')) return undefined;
  if (toNew(target) === target && !exists(target)) return undefined;
  // Both ends moved together.
  if (moves.some(([from]) => under(folder, from) && under(target, from))) return text;
  const next = posix.relative(toNew(folder), toNew(target)) || '.';
  return (text.startsWith('./') && !next.startsWith('.') ? './' : '') + next + (text.endsWith('/') ? '/' : '');
}

// `locator("../..")` in a browser test is an XPath, not a path.
const names = moves.map(([from]) => from.replaceAll('/', '\\\\?/')).join('|');
const pathPattern = new RegExp(`(?<![\\w./-])(?<!locator\\(")(?:\\./)?\\.\\.(?:/[\\w@.*{}-]+)+/?(?![\\w])|(?<![\\w.-])(?:${names})(?![\\w-])`, 'g');

function rewritePaths(text, file) {
  const folder = posix.dirname(toOld(file));
  return text
    .replace(pathPattern, (match) => {
      if (!match.startsWith('.')) {
        const escaped = match.includes('\\/');
        const next = toNew(match.replaceAll('\\/', '/'));
        return escaped ? next.replaceAll('/', '\\/') : next;
      }
      let next = relative(folder, match);
      let from = folder;
      if (next === undefined) {
        from = workingFolders.find((candidate) => {
          const target = posix.normalize(posix.join(candidate, match));
          return toNew(target) !== target && !under(target, candidate);
        });
        if (from !== undefined) next = relative(from, match);
      }
      if (next === undefined || posix.normalize(next) === posix.normalize(match)) return match;
      log(`${file}: ${match} -> ${next}${from === folder ? '' : ` (from ${from})`}`);
      return next;
    })
    // join(root, "crates", "emotiona-api", ...)
    .replace(/"(crates|packages|apps)", "([\w-]+)"/g, (match, top, name) => {
      const next = toNew(`${top}/${name}`);
      return next === `${top}/${name}` ? match : next.split('/').map((part) => `"${part}"`).join(', ');
    })
    .replace(/(?<![\w:-])studio:(?=(?:build|dev|e2e|format|lint|test|typecheck)\b)/g, 'emotiona-studio:');
}

// Markdown links, reference definitions and HTML attributes.
const linkPattern = /(\]\(\s*<?|^\[[^\]\n]+\]:\s*|\b(?:src|href)=")([^)\s>"]+)/gm;

function rewriteLink(target, file) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(target)) return target;
  const [, path, suffix] = /^([^?#]*)(.*)$/.exec(target);
  const next = relative(posix.dirname(toOld(file)), path);
  if (next === undefined) {
    log(`${file}: unknown link ${target}`);
    return target;
  }
  return posix.normalize(next) === posix.normalize(path) ? target : next + suffix;
}

function rewrite(text, file) {
  if (!file.endsWith('.md')) return rewritePaths(text, file);
  const rest = linksOnly.some((pattern) => pattern.test(file)) ? (part) => part : (part) => rewritePaths(part, file);
  let output = '';
  let end = 0;
  for (const match of text.matchAll(linkPattern)) {
    output += rest(text.slice(end, match.index)) + match[1] + rewriteLink(match[2], file);
    end = match.index + match[0].length;
  }
  return output + rest(text.slice(end));
}

// pnpm's globs and lockfile name each package folder in their own way.
const special = {
  'pnpm-workspace.yaml': [['- apps/*', '- apps/*/*'], ['- packages/*', '- libs/*/*']],
  'pnpm-lock.yaml': [['link:../../packages/emotiona-consumer', 'link:../../../libs/emotiona/consumer']],
};

let changed = 0;
for (const file of files) {
  if (untouched.some((pattern) => pattern.test(file))) continue;
  const bytes = readFileSync(file);
  if (bytes.includes(0)) continue;
  const before = bytes.toString('utf8');
  if (!Buffer.from(before).equals(bytes)) throw new Error(`${file} is not UTF-8`);
  let text = before.replaceAll(shipped, '\u0001');
  for (const [from, to] of special[file] ?? []) {
    if (!text.includes(from)) throw new Error(`${file} does not have ${from}`);
    text = text.replaceAll(from, to);
  }
  const after = rewrite(text, file).replaceAll('\u0001', shipped);
  if (after === before) continue;
  writeFileSync(file, after);
  changed += 1;
}
console.log(`Rewrote paths in ${changed} files.`);

for (const command of [
  'cargo fmt --all',
  'corepack pnpm install --frozen-lockfile',
  'corepack pnpm --filter @emotiona/studio --filter @emotiona/consumer exec prettier --log-level warn --write .',
]) {
  const { status } = spawnSync(command, { shell: true, stdio: ['ignore', 'ignore', 'inherit'] });
  if (status !== 0) throw new Error(`${command} failed`);
}
