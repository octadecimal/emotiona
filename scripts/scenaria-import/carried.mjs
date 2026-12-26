// Compares a branch carried over by cherry-pick with the script's own result. README.md explains it.
import { execFileSync } from 'node:child_process';

const [script, carried, main] = process.argv.slice(2);
if (!main) throw new Error('Use: carried.mjs <branch made by import.mjs> <carried branch> <main>');
const git = (...args) => execFileSync('git', args, { maxBuffer: 1 << 30 }).toString();
function raw(from, to) {
  const fields = git('diff', '--raw', '--no-renames', '--no-abbrev', '-z', from, to).split('\0').filter(Boolean);
  const files = new Map();
  for (let i = 0; i < fields.length; i += 2) {
    const [, before, after, oldBlob, newBlob] = /^:(\d+) (\d+) (\w+) (\w+) \w/.exec(fields[i]);
    files.set(fields[i + 1], { before: `${before} ${oldBlob}`, after: `${after} ${newBlob}` });
  }
  return files;
}
const expected = raw(`${script}~`, script);
const actual = raw(git('merge-base', main, carried).trim(), carried);
const byEye = [];
const wrong = [];
for (const path of new Set([...expected.keys(), ...actual.keys()])) {
  const [a, b] = [expected.get(path), actual.get(path)];
  if (!a || !b) wrong.push(`${path}: ${a ? 'missing from' : 'only in'} the carried branch`);
  else if (a.before !== b.before) byEye.push(path); // `main` holds another version than the import.
  else if (a.after !== b.after) wrong.push(`${path}: other contents or mode`);
}
console.log(`${expected.size} changed files, ${expected.size - byEye.length} compared, ${wrong.length} different, ${byEye.length} to read by eye`);
for (const line of wrong) console.log(`  ${line}`);
for (const path of byEye) console.log(`  read: git diff ${script}:${path} ${carried}:${path}`);
process.exitCode = wrong.length ? 1 : 0;
