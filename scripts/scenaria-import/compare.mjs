// Compares two records made by record.mjs and lists every difference.
// Use: compare.mjs <old record> <new record> [explained.json]
// `explained.json` maps a difference, exactly as printed, to its reason. A reason for a difference
// that is no longer there fails too. A changed database fingerprint cannot be explained.
import { readFileSync } from 'node:fs';
import { read } from './records.mjs';

const [oldFile, newFile, explainedFile] = process.argv.slice(2);
if (!newFile) throw new Error('Use: compare.mjs <old record> <new record> [explained.json]');
const before = read(oldFile);
const after = read(newFile);
const reasons = explainedFile ? JSON.parse(readFileSync(explainedFile, 'utf8')) : {};
// Packaging makes these two in the new layout, for the service files.
const ENTRIES = ['apps/hosted/dev/server.js', 'apps/worker/server.js'];
const KINDS = ['unit', 'browser', 'server', 'editor', 'packages', 'manifest', 'other'];
for (const [file, record] of [[oldFile, before], [newFile, after]]) {
  for (const kind of [...KINDS, 'entries', 'layout', 'migrations']) if (record[kind] === undefined) throw new Error(`${file} has no ${kind}. Another version of record.mjs wrote it.`);
}
const differences = [];
for (const kind of KINDS) {
  for (const key of new Set([...Object.keys(before[kind]), ...Object.keys(after[kind])])) {
    const [a, b] = [before[kind][key], after[kind][key]];
    if (a !== b) differences.push(`${kind}: ${a === undefined ? 'added' : b === undefined ? 'missing' : 'changed'}: ${key}${kind === 'packages' ? ` (${[a, b].filter(Boolean).join(' to ')})` : ''}`);
  }
}
for (const record of [before, after]) {
  const expected = record.layout === 'new' ? ENTRIES : [];
  for (const file of expected) if (record.entries[file] === undefined) differences.push(`entries: ${file} is missing`);
  // An entry file may only import the file that took its place.
  for (const [file, content] of Object.entries(record.entries)) {
    if (!expected.includes(file)) differences.push(`entries: ${file} is not expected`);
    const up = '../'.repeat(file.split('/').length - 1);
    if (content.trim() !== `import '${up}${file.replace(/^(apps|libs)\//, '$1/scenaria/')}';`) differences.push(`entries: ${file} does more than import the new file`);
  }
}
const open = differences.filter(line => !reasons[line]);
for (const line of differences) console.log(reasons[line] ? `explained: ${line} (${reasons[line]})` : line);
const stale = Object.keys(reasons).filter(line => !differences.includes(line));
for (const line of stale) console.log(`no longer a difference: ${line}`);
const migrated = before.migrations !== after.migrations;
if (migrated) console.log(`migrations: changed: ${before.migrations} to ${after.migrations}`);
console.log(`${open.length + (migrated ? 1 : 0)} unexplained, ${differences.length - open.length} explained. ${before.commit} and ${after.commit}`);
process.exitCode = open.length || stale.length || migrated ? 1 : 0;
