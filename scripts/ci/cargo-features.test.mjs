import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const cargo = (...args) => execFileSync('cargo', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const crates = JSON.parse(cargo('metadata', '--no-deps', '--locked', '--format-version=1')).packages;

// Cargo turns on a feature for every crate in one build. Checked alone, a crate must
// get the same ones: without float_roundtrip, serde_json reads some decimals differently.
test('each crate alone gets the features that its dependencies have in the whole workspace', () => {
  const features = (...args) => new Map(cargo('tree', '--locked', '--prefix=none', '--format={p}|{f}', ...args)
    .split(/\r?\n/).filter((line) => line.includes('|')).map((line) => line.replace(/ \(\*\)$/, '').split('|')));
  const workspace = features('--workspace');
  for (const { name } of crates) {
    const alone = features('-p', name, '--depth=1');
    assert.ok(alone.size > 1, name);
    for (const [dependency, list] of alone) assert.equal(list, workspace.get(dependency), `${name} alone: ${dependency}`);
    const json = [...alone].find(([dependency]) => dependency.startsWith('serde_json '));
    assert.match(json?.[1] ?? '', /\bfloat_roundtrip\b/, name);
  }
});
