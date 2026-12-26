// Compares two records made by record.mjs and lists every difference.
// Use: compare.mjs <old.json> <new.json> [explained.json]
// `explained.json` maps a difference, exactly as printed, to its reason. A reason for a difference
// that is no longer there fails too. A changed database fingerprint cannot be explained.
import { readFileSync } from 'node:fs';

const [oldFile, newFile, explainedFile] = process.argv.slice(2);
if (!newFile) throw new Error('Use: compare.mjs <old.json> <new.json> [explained.json]');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const before = json(oldFile);
const after = json(newFile);
const reasons = explainedFile ? json(explainedFile) : {};
const differences = [];
for (const kind of ['unit', 'browser', 'server', 'editor']) {
  for (const key of new Set([...Object.keys(before[kind]), ...Object.keys(after[kind])])) {
    const [a, b] = [before[kind][key], after[kind][key]];
    if (a !== b) differences.push(`${kind}: ${a === undefined ? 'added' : b === undefined ? 'missing' : 'changed'}: ${key}`);
  }
}
for (const name of before.packages) if (!after.packages.includes(name)) differences.push(`packages: missing: ${name}`);
for (const name of after.packages) if (!before.packages.includes(name)) differences.push(`packages: added: ${name}`);
// An entry file may only import the file that took its place.
for (const [file, content] of Object.entries(after.entries)) {
  if (!before.server[file]) differences.push(`entries: ${file} is not a file of the old build`);
  const up = '../'.repeat(file.split('/').length - 1);
  if (content.trim() !== `import '${up}${file.replace(/^(apps|libs)\//, '$1/scenaria/')}';`) differences.push(`entries: ${file} does more than import the new file`);
}
const open = differences.filter(line => !reasons[line]);
for (const line of differences) console.log(reasons[line] ? `explained: ${line} (${reasons[line]})` : line);
const stale = Object.keys(reasons).filter(line => !differences.includes(line));
for (const line of stale) console.log(`no longer a difference: ${line}`);
const migrated = before.migrations !== after.migrations;
if (migrated) console.log(`migrations: changed: ${before.migrations} to ${after.migrations}`);
console.log(`${open.length + (migrated ? 1 : 0)} unexplained, ${differences.length - open.length} explained. ${before.commit} and ${after.commit}`);
process.exitCode = open.length || stale.length || migrated ? 1 : 0;
