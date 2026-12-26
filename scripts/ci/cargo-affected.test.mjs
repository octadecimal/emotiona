// Asks Nx about one file at a time, which is slow, so only the Rust checks run this.
// routes-in-nx.test.mjs covers each kind of change in the quick checks.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { trackedFiles } from './watched-paths.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const nxBin = fileURLToPath(import.meta.resolve('nx'));
const nx = (...args) => execFileSync(process.execPath, [nxBin, ...args], {
  cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NX_DAEMON: 'false', NX_NO_CLOUD: 'true' },
});

test('nx affected reports the crates that use a changed Rust file, Cargo file or fixture', () => {
  const files = trackedFiles(root);
  const affected = (file) => {
    assert.ok(files.includes(file), `${file} is not tracked`);
    return JSON.parse(nx('show', 'projects', '--affected', `--files=${file}`, '--json')).sort();
  };
  const everyCrate = ['emotiona-api', 'emotiona-chat-worker', 'emotiona-contract', 'emotiona-core', 'emotiona-export', 'emotiona-studio'];
  for (const [file, expected] of [
    ...['Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml'].map((path) => [path, everyCrate]),
    ['apps/emotiona/chat-worker/src/main.rs', ['emotiona-chat-worker']],
    ['apps/emotiona/api/src/lib.rs', ['emotiona-api', 'emotiona-studio']],
    ['libs/emotiona/contract/src/lib.rs', ['emotiona-api', 'emotiona-chat-worker', 'emotiona-contract', 'emotiona-export', 'emotiona-studio']],
    ['libs/emotiona/core/src/lib.rs', ['emotiona-api', 'emotiona-core', 'emotiona-studio']],
    ['libs/emotiona/export/src/lib.rs', ['emotiona-api', 'emotiona-export', 'emotiona-studio']],
    ['docs/emotiona/reel-strips/v3/examples.json', ['emotiona-api', 'emotiona-core', 'emotiona-studio']],
    ['docs/emotiona/solar-ridge/reference/runs.json', ['emotiona-api', 'emotiona-core', 'emotiona-studio']],
    ['docs/emotiona/solar-ridge/service/study.json', ['emotiona-api', 'emotiona-studio']],
    ['docs/emotiona/symbol-model/v2/vectors.json', ['emotiona-api', 'emotiona-core', 'emotiona-studio']],
    ['docs/emotiona/studio-design/README.md', []],
  ]) {
    assert.deepEqual(affected(file), expected, file);
  }
});
