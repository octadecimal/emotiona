// Records what a build of Scenaria holds, so that two builds can be compared. README.md explains it.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { compiledToOld, toOld } from './map.mjs';
import { write } from './records.mjs';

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

// Every file of the release lands in exactly one part of the record.
const files = readdirSync(options.release, { recursive: true, withFileTypes: true }).filter(entry => !entry.isDirectory()).map(entry => {
  const path = unix(relative(options.release, join(entry.parentPath, entry.name)));
  if (!entry.isFile()) throw new Error(`${path} is not an ordinary file`);
  return path;
}).sort();
const content = path => readFileSync(join(options.release, path));
const take = folder => files.filter(path => path.startsWith(folder)).map(path => path.slice(folder.length));
const other = {};

// The two entry files exist only in the new layout. They stand at the old path of the file they import.
const server = {};
const entries = {};
const compiled = take('dist/node/');
const layout = compiled.some(file => file.startsWith('apps/scenaria/')) ? 'new' : 'old';
for (const file of compiled) {
  const body = content(`dist/node/${file}`);
  if (layout === 'new' && !/^(apps|libs)\/scenaria\//.test(file)) {
    entries[file] = body.toString();
    continue;
  }
  const old = toOld(file);
  if (server[old]) throw new Error(`Two compiled files map to ${old}`);
  server[old] = hash(layout === 'new' ? compiledToOld(file, body.toString()) : body);
}

// Vite puts a hash in the name of each file that it makes and in every mention of it. The hash also
// depends on where the source lies, so it is left out. Files that then share a name get a number.
const built = take('dist/harness/');
const unhashed = ['apps/editor/public', 'apps/scenaria/studio/public'].map(folder => join(options.root, folder)).filter(folder => existsSync(folder))
  .flatMap(folder => readdirSync(folder, { recursive: true }).map(unix));
const hashed = /-[\w-]{8}(\.\w+)$/;
const chunks = new Map(built.filter(file => hashed.test(file) && !unhashed.includes(file)).map(file => [file.split('/').at(-1), { file, base: file.replace(hashed, '$1') }]));
if (new Set([...chunks.values()].map(chunk => chunk.file)).size !== built.filter(file => hashed.test(file) && !unhashed.includes(file)).length) throw new Error('Two built files share a hashed name');
const mention = chunks.size ? new RegExp([...chunks.keys()].map(RegExp.escape).join('|'), 'g') : /(?!)/g;
// Latin-1 keeps every byte of an image.
const bodies = new Map(built.map(file => [file, content(`dist/harness/${file}`).toString('latin1')]));
for (const chunk of chunks.values()) {
  const body = bodies.get(chunk.file);
  chunk.mentions = [...body.matchAll(mention)].map(([name]) => name);
  chunk.label = hash(body.replace(mention, ''));
}
// The number must not depend on the hash, so it follows the content, then the content of what a chunk
// mentions, and so on. One round per chunk reaches every other chunk.
const ranked = chunk => `${chunk.base} ${chunk.first} ${chunk.label}`;
for (const chunk of chunks.values()) chunk.first = chunk.label;
for (let round = 0; round < chunks.size; round++) {
  const next = [...chunks.values()].map(chunk => hash([chunk.first, chunk.base, ...chunk.mentions.map(name => chunks.get(name).label)].join(' ')));
  [...chunks.values()].forEach((chunk, index) => { chunk.label = next[index]; });
}
const groups = Map.groupBy(chunks.values(), chunk => chunk.base);
for (const [base, group] of groups) {
  if (bodies.has(base)) throw new Error(`${base} is both a built name and a name without its hash`);
  group.sort((a, b) => (ranked(a) < ranked(b) ? -1 : 1)).forEach((chunk, index) => { chunk.token = group.length === 1 ? base : `${base}#${index + 1}`; });
}
const editor = {};
for (const [file, body] of bodies) {
  const token = [...chunks.values()].find(chunk => chunk.file === file)?.token ?? file;
  editor[token] = hash(Buffer.from(body.replace(mention, name => chunks.get(name).token), 'latin1'));
}

// Each package by the folder that holds it, with its version and a hash of its files.
const packages = {};
const installed = take('node_modules/');
const owners = new Map();
for (const file of installed) {
  if (!/(^|\/)package\.json$/.test(file)) continue;
  const folder = file.slice(0, -'/package.json'.length);
  // Some packages ship a package.json deeper inside.
  if (!/^(.*\/node_modules\/)?(@[^/]+\/)?[^/@.][^/]*$/.test(folder)) continue;
  const { name, version } = JSON.parse(content(`node_modules/${file}`));
  if (name && version) owners.set(folder, { name: `${name}@${version}`, files: [] });
}
for (const file of installed) {
  let folder = file;
  do folder = folder.slice(0, Math.max(0, folder.lastIndexOf('/'))); while (folder && !owners.has(folder));
  if (folder) owners.get(folder).files.push(`${file.slice(folder.length)} ${hash(content(`node_modules/${file}`))}`);
  else other[`node_modules/${file}`] = hash(content(`node_modules/${file}`));
}
for (const [folder, owner] of owners) packages[folder] = `${owner.name} ${hash(owner.files.join('\n')).slice(0, 16)}`;

// The first three differ in every release. The receiver checks them.
const known = ['REVISION', 'PROVENANCE.json', 'MIGRATIONS.sha256', 'package.json'];
for (const file of known) if (!files.includes(file)) throw new Error(`The release has no ${file}`);
for (const file of files) if (!known.includes(file) && !/^(dist\/node|dist\/harness|node_modules)\//.test(file)) other[file] = hash(content(file));
// Each script counts for itself, so that a reason for one says nothing about another.
const { scripts = {}, ...fields } = JSON.parse(content('package.json'));
const manifest = Object.fromEntries([...Object.entries(fields), ...Object.entries(scripts).map(([key, value]) => [`scripts.${key}`, value])].map(([key, value]) => [key, JSON.stringify(value)]));

const record = {
  commit: options.commit, layout, builtWith: { node: process.version, platform: `${process.platform}-${process.arch}` },
  migrations: content('MIGRATIONS.sha256').toString('ascii'),
  totals: { unit: unit.length, browser: browser.length, server: Object.keys(server).length, editor: built.length, packages: owners.size },
  unit: count(unit), browser: count(browser), server: sorted(server), editor: sorted(editor), packages: sorted(packages), manifest: sorted(manifest), other: sorted(other), entries,
};
for (const [name, total] of Object.entries(record.totals)) if (!total) throw new Error(`Nothing recorded for ${name}`);
if (!/^[0-9a-f]{64}$/.test(record.migrations)) throw new Error('Unexpected database fingerprint');
write(options.out, `Scenaria at ${options.commit}`, record);
console.log(JSON.stringify(record.totals));
