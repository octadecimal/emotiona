// Checks an imported commit: every relative reference must lead to a file, and no old path may be left.
import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';

const [ref] = process.argv.slice(2);
if (!ref) throw new Error('Use: check.mjs <imported commit>');
const git = (args, input) => execFileSync('git', args, { input, maxBuffer: 1 << 30 });
const imported = new Set(git(['log', '--first-parent', '--format=', '--name-only', '-z', '--diff-filter=AM', `--grep=octadecimal/scenaria at commit`, ref]).toString().split('\0').map(path => path.trim()).filter(Boolean));
const entries = git(['ls-tree', '-r', '-z', ref]).toString().split('\0').filter(Boolean).map(line => {
  const [info, path] = line.split('\t');
  return { blob: info.split(' ')[2], path };
});
const files = new Set(entries.map(entry => entry.path));
const folders = new Set(['.']);
for (const file of files) for (let folder = posix.dirname(file); folder !== '.'; folder = posix.dirname(folder)) folders.add(folder);
const texts = entries.filter(entry => imported.has(entry.path) && /\.(ts|tsx|mjs|css|html|md|sh|py|json|service)$/.test(entry.path));
if (!texts.length) throw new Error(`${ref} holds no imported file`);
const bodies = git(['cat-file', '--batch'], texts.map(entry => `${entry.blob}\n`).join(''));

const kinds = path => path.endsWith('.md') ? [/\]\(<?([^)\s:#<>][^)\s:<>]*)[)\s>]/g]
  : path.endsWith('.css') ? [/(?:@import\s*|url\(\s*)['"]?(\.[^'")]+)['"]?/g]
  : /\.(sh|py)$/.test(path) ? []
  : [/(?:from|import)\s*\(?\s*['"](\.\.?\/[^'"]+)['"]/g, /new URL\(\s*['"](\.\.?\/[^'"]+)['"]/g, /(?:src|href)="(\.\.?\/[^"]+)"/g];
let count = 0;
const broken = [];
const old = [];
const upward = [];
let at = 0;
for (const { path } of texts) {
  const end = bodies.indexOf(10, at);
  const size = Number(bodies.subarray(at, end).toString().split(' ')[2]);
  const text = bodies.subarray(end + 1, end + 1 + size).toString();
  at = end + 2 + size;
  for (const kind of kinds(path)) for (const [, reference] of text.matchAll(kind)) {
    count++;
    const target = posix.normalize(posix.join(posix.dirname(path), decodeURI(reference.replace(/[?#][^]*$/, '')))).replace(/\/$/, '');
    // The app uses the libraries. The other way round, both projects would depend on each other.
    if (path.startsWith('libs/scenaria/') && target.startsWith('apps/') && !path.endsWith('.md')) upward.push(`${path}: ${reference}`);
    if (!files.has(target) && !folders.has(target) && !/(^|\/)dist(\/|$)/.test(target)) broken.push(`${path}: ${reference}`);
  }
  if (path.endsWith('.md')) continue;
  text.split('\n').forEach((line, index) => {
    // An old folder at the start of a path or after a variable. A path after `../` is checked above.
    const named = /(?<![\w.@-]|dist\/node\/|\.\.\/)(?:apps|libs)\/(?!scenaria\b)[\w*{$]/.test(line);
    // The start of a path that goes on with a variable must at least name a folder.
    const computed = [...line.matchAll(/['"`](\.\.?\/[^'"`\s]*?)\$\{/g)].some(([, start]) => !folders.has(posix.normalize(posix.join(posix.dirname(path), start.replace(/[^/]*$/, ''))).replace(/\/$/, '')));
    if (named || computed) old.push(`${path}:${index + 1}: ${line.trim().slice(0, 140)}`);
  });
}
console.log(`${imported.size} imported files, ${count} relative references, ${broken.length} broken`);
for (const line of broken) console.log(`  ${line}`);
console.log(`${old.length} lines of code still name an old path`);
for (const line of old) console.log(`  ${line}`);
console.log(`${upward.length} libraries import the app`);
for (const line of upward) console.log(`  ${line}`);
process.exitCode = broken.length || old.length || upward.length ? 1 : 0;
