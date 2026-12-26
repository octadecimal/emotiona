// Records what a build of Scenaria holds, so that two builds can be compared. README.md explains it.
import { createHash } from 'node:crypto';
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { compiledToOld, toOld } from './map.mjs';

const { values: options } = parseArgs({ options: Object.fromEntries(
  ['root', 'release', 'unit', 'browser', 'commit', 'out'].map(name => [name, { type: 'string' }])) });
for (const name of ['root', 'release', 'unit', 'browser', 'commit', 'out']) if (!options[name]) throw new Error(`Missing --${name}`);
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const unix = path => path.replaceAll('\\', '/');
const hash = content => createHash('sha256').update(content).digest('hex');
const sorted = object => Object.fromEntries(Object.entries(object).sort(([a], [b]) => (a < b ? -1 : 1)));

// `<file> > <test>`, with the file's old path, and how often that name occurs.
function count(tests) {
  const counts = {};
  for (const test of tests) counts[test] = (counts[test] ?? 0) + 1;
  return sorted(counts);
}
const fromRoot = path => toOld(unix(relative(resolve(options.root), path)));
const unit = json(options.unit).map(test => {
  if (!test.result) throw new Error(`No result for ${test.name}`);
  return `${fromRoot(test.file)} > ${test.name}${test.result === 'passed' ? '' : ` [${test.result}]`}`;
});
const listing = json(options.browser);
if (listing.errors.length) throw new Error(`Playwright could not list every test: ${JSON.stringify(listing.errors)}`);
const browser = [];
(function walk(suites, titles) {
  for (const suite of suites) {
    const own = suite.title === suite.file ? titles : [...titles, suite.title];
    for (const spec of suite.specs ?? []) for (const test of spec.tests) {
      const file = fromRoot(join(listing.config.rootDir, spec.file));
      browser.push([file, ...(test.projectName ? [test.projectName] : []), ...own, spec.title].join(' > ') + (test.expectedStatus === 'passed' ? '' : ` [${test.expectedStatus}]`));
    }
    walk(suite.suites ?? [], own);
  }
})(listing.suites, []);

// The two entry files exist only in the new layout. They stand at the old path of the file they import.
const server = {};
const entries = {};
const compiled = join(options.release, 'dist/node');
const isNew = existsSync(join(compiled, 'apps/scenaria'));
const list = folder => globSync('**/*', { cwd: folder, withFileTypes: true }).filter(entry => !entry.isDirectory())
  .map(entry => unix(relative(folder, join(entry.parentPath, entry.name)))).sort();
for (const file of list(compiled)) {
  const content = readFileSync(join(compiled, file));
  if (isNew && !/^(apps|libs)\/scenaria\//.test(file)) {
    entries[file] = content.toString();
    continue;
  }
  server[toOld(file)] = hash(isNew ? compiledToOld(file, content.toString()) : content);
}
const harness = join(options.release, 'dist/harness');
// Vite puts a hash in each file's name and in every mention of it. The hash also depends on where the
// source lies, so it is left out of both. Files that then share a name are recorded together.
const built = list(harness);
const hashed = /-[\w-]{8}(\.\w+)$/;
const names = built.map(file => file.split('/').at(-1)).filter(name => hashed.test(name));
const editor = {};
for (const file of built) {
  // Latin-1 keeps every byte of an image.
  let content = readFileSync(join(harness, file), 'latin1');
  for (const name of names) content = content.replaceAll(name, name.replace(hashed, '$1'));
  (editor[file.replace(hashed, '$1')] ??= []).push(hash(Buffer.from(content, 'latin1')));
}
for (const [file, hashes] of Object.entries(editor)) editor[file] = hashes.sort().join(' ');

const packages = new Set();
for (const manifest of globSync('**/package.json', { cwd: join(options.release, 'node_modules') })) {
  // Only a package's own folder counts. Some packages ship a package.json deeper inside.
  if (!/(?:^|\/node_modules\/)(?:@[^/]+\/)?[^/@]+$/.test(`/node_modules/${unix(dirname(manifest))}`)) continue;
  const { name, version } = json(join(options.release, 'node_modules', manifest));
  if (name && version) packages.add(`${name}@${version}`);
}

const record = {
  commit: options.commit, builtWith: { node: process.version, platform: `${process.platform}-${process.arch}` },
  migrations: readFileSync(join(options.release, 'MIGRATIONS.sha256'), 'ascii'),
  totals: { unit: unit.length, browser: browser.length, server: Object.keys(server).length, editor: built.length, packages: packages.size },
  unit: count(unit), browser: count(browser), server: sorted(server), editor: sorted(editor), entries, packages: [...packages].sort(),
};
for (const [name, total] of Object.entries(record.totals)) if (!total) throw new Error(`Nothing recorded for ${name}`);
if (!/^[0-9a-f]{64}$/.test(record.migrations)) throw new Error('Unexpected database fingerprint');
writeFileSync(options.out, `${JSON.stringify(record, null, 1)}\n`);
console.log(JSON.stringify(record.totals));
