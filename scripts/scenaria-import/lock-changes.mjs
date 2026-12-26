// Fails when a workspace lockfile lost or changed an entry that it had. What it gained is counted.
// Use: lock-changes.mjs <before> <after>
import { readFileSync } from 'node:fs';

const [before, after] = process.argv.slice(2, 4).map(file => {
  const text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  // The first of the file's two documents pins pnpm itself.
  const sections = text.slice(text.lastIndexOf('\n---\n') + 5).split(/\n(?=\S)/);
  return new Map(sections.flatMap(section => {
    const [name, ...entries] = section.split(/\n(?=  \S)/);
    return [[name.trim(), ''], ...entries.map(entry => [`${name.trim()} ${entry.trim().split('\n')[0]}`, entry.trim()])];
  }));
});
if (!before?.size || !after?.size) throw new Error('Use: lock-changes.mjs <before> <after>');
// An override takes the optional peer `tsx` from the Vite versions of the other products.
const known = text => text.replace(/^ {6}tsx: .*\n/m, '').replace(/^ {6}tsx:\n {8}optional: true\n?/m, '').trimEnd();
const lost = [...before].filter(([key, text]) => after.get(key) !== text
  && !(/^packages: vite@/.test(key) && after.has(key) && known(after.get(key)) === known(text)));
const gained = [...after.keys()].filter(key => !before.has(key));
console.log(`Lockfile: ${gained.length} new entries, ${lost.length} lost or changed`);
for (const [key] of lost) console.log(`  ${key}`);
process.exitCode = lost.length ? 1 : 0;
