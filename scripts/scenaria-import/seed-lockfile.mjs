// Add the packages of an imported lockfile to the workspace lockfile. pnpm then prefers the
// versions npm had chosen: pnpm keeps what a lockfile already holds and removes what nobody uses.
// Use: seed-lockfile.mjs <workspace pnpm-lock.yaml> <pnpm-lock.yaml written by `pnpm import`>
import { readFileSync, writeFileSync } from 'node:fs';

const [workspaceFile, importedFile] = process.argv.slice(2);

function parts(file) {
  const text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  // The workspace file starts with a second document that pins pnpm itself.
  const separator = text.lastIndexOf('\n---\n');
  const start = separator < 0 ? 0 : separator + 5;
  const body = text.slice(start);
  const packages = body.indexOf('\npackages:\n');
  const snapshots = body.indexOf('\nsnapshots:\n');
  if (packages < 0 || snapshots < packages) throw new Error(`Unexpected lockfile layout in ${file}`);
  return {
    head: text.slice(0, start) + body.slice(0, packages),
    packages: blocks(body.slice(packages + '\npackages:\n'.length, snapshots)),
    snapshots: blocks(body.slice(snapshots + '\nsnapshots:\n'.length)),
  };
}

function blocks(text) {
  const found = text.split(/\n(?=  \S)/).map(block => block.replace(/^\n+|\n+$/g, '')).filter(Boolean);
  return new Map(found.map(block => [block.split('\n')[0].trim().replace(/:( \{\})?$/, ''), block]));
}

const workspace = parts(workspaceFile);
const imported = parts(importedFile);
let text = workspace.head;
for (const section of ['packages', 'snapshots']) {
  const all = new Map([...imported[section], ...workspace[section]]);
  text += `\n${section}:\n\n${[...all.values()].join('\n\n')}\n`;
  console.log(`${section}: ${all.size - workspace[section].size} added`);
}
writeFileSync(workspaceFile, text);
