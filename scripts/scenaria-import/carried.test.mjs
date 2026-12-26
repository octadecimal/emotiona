import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('a carried branch must match, and the printed command works for a deleted file', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'scenaria-carried-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const commit = (files, subject) => {
    for (const [path, content] of Object.entries(files)) content === null ? rmSync(join(cwd, path)) : writeFileSync(join(cwd, path), content);
    git('add', '-A');
    git('commit', '--quiet', '-m', subject);
  };
  git('init', '--quiet', '--initial-branch=script');
  git('config', 'user.name', 'test');
  git('config', 'user.email', 'test@invalid');
  commit({ hand: 'a\n', plain: 'a\n' }, 'feat: import');
  git('branch', 'moved');
  commit({ hand: null, plain: 'b\n' }, 'feat: branch');
  git('switch', '--quiet', 'moved');
  commit({ hand: 'by hand\n' }, 'feat: hand edit');
  git('switch', '--quiet', '-c', 'carried');
  commit({ hand: 'kept\n', plain: 'b\n' }, 'feat: branch');
  const run = () => spawnSync(process.execPath, [join(import.meta.dirname, 'carried.mjs'), 'script', 'carried', 'moved'], { cwd, encoding: 'utf8' });
  const result = run();
  assert.equal(result.status, 0, result.stdout);
  const [, command] = /read: git (.*)$/m.exec(result.stdout);
  assert.match(git(...command.split(' ')), /new file mode 100644[^]*\+kept/);
  commit({ plain: 'c\n' }, 'fix: other');
  assert.equal(run().status, 1);
});
