// Needs Corepack for the pinned pnpm, so CI runs this after installing the packages.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { listPath, projects, runtimePackages } from './runtime-packages.ts';

const cli = fileURLToPath(new URL('./runtime-packages.ts', import.meta.url));
const checkout = fileURLToPath(new URL('../../', import.meta.url));

test('the check fails exactly when a runtime package changes in the lockfile', (t) => {
  // No packages are installed here, as in CI's quick checks.
  const cwd = mkdtempSync(join(tmpdir(), 'emotiona-packages-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const path of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'apps/emotiona/studio/package.json', 'libs/shared/emotiona-consumer/package.json', 'libs/shared/ui/package.json']) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    cpSync(join(checkout, path), join(cwd, path));
  }
  const run = (action: string) => spawnSync(process.execPath, [cli, action], { cwd, encoding: 'utf8' });
  const outOfDate = (reason: string) => {
    const result = run('check');
    assert.equal(result.status, 1, reason);
    assert.match(result.stderr, /is out of date\. Run: node scripts\/release\/runtime-packages\.ts write/, reason);
  };
  mkdirSync(join(cwd, dirname(listPath)), { recursive: true });
  outOfDate('no list');
  assert.equal(run('write').status, 0);
  assert.equal(run('check').status, 0);

  const written: string[] = JSON.parse(readFileSync(join(cwd, listPath), 'utf8'));
  const lockfile = readFileSync(join(cwd, 'pnpm-lock.yaml'), 'utf8');
  const { dependencies, devDependencies } = JSON.parse(readFileSync(join(checkout, 'apps/emotiona/studio/package.json'), 'utf8'));
  assert.ok(written.includes(`react@${dependencies.react}`));
  assert.ok(written.some((entry) => entry.startsWith('scheduler@')), 'a package that only another package uses');
  assert.ok(!written.some((entry) => /^(?:vite|vitest|typescript|nx|@emotiona\/)/.test(entry)), 'build tools and our own packages');

  // Changing the version everywhere keeps the lockfile consistent.
  const bump = (name: string, version: string) => {
    const changed = lockfile.replaceAll(`${name}@${version}`, `${name}@99.0.0`).replaceAll(`${name}: ${version}`, `${name}: 99.0.0`);
    assert.notEqual(changed, lockfile, name);
    writeFileSync(join(cwd, 'pnpm-lock.yaml'), changed);
  };
  const scheduler = written.find((entry) => entry.startsWith('scheduler@'))!.slice('scheduler@'.length);
  bump('scheduler', scheduler);
  outOfDate('an indirect runtime package');
  bump('prettier', devDependencies.prettier);
  assert.equal(run('check').status, 0, 'a build tool');
  writeFileSync(join(cwd, 'pnpm-lock.yaml'), lockfile);
  writeFileSync(join(cwd, listPath), JSON.stringify(written.slice(1), null, 2));
  outOfDate('a list edited by hand');
});

test('rejects a list that pnpm did not make from exactly these projects', () => {
  const react = { from: 'react', version: '19.0.0' };
  const listed = (dependencies: unknown) => JSON.stringify(projects.map((name, index) => index === 0 ? { name, dependencies } : { name }));
  assert.deepEqual(runtimePackages(listed({
    react, consumer: { from: projects[1], version: 'link:../../../libs/shared/emotiona-consumer' },
    ui: { from: '@slotbench/ui', version: 'link:../../../libs/shared/ui' },
    alias: { from: 'b', version: '2.0.0', dependencies: { react }, optionalDependencies: { a: { from: 'a', version: '1.0.0' } } },
  })), ['a@1.0.0', 'b@2.0.0', 'react@19.0.0']);
  assert.throws(() => runtimePackages(listed({ other: { from: 'other', version: 'link:../other' } })), /Add other/);
  assert.throws(() => runtimePackages(listed({ react: { from: 'react' } })), /unexpected entry for react/);
  assert.throws(() => runtimePackages(listed({})), /no runtime packages/);
  for (const output of ['[]', '{}', JSON.stringify([{ name: projects[0], dependencies: { react } }])]) {
    assert.throws(() => runtimePackages(output), /did not list exactly/);
  }
});
