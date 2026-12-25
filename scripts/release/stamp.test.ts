import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./stamp.ts', import.meta.url));
const base = 'a'.repeat(40);
const target = 'b'.repeat(40);
const newer = 'c'.repeat(40);
const sensitive = 'docs: </ScRiPt><script>alert(1)</script> & [x](https://example.invalid) @org/team ! > ` \u2028\u2029';
const root = { sha: base, version: '0.0.0', date: '2026-01-02', summary: 'chore: start', subjects: ['chore: start'] };
const entry = { sha: target, version: '0.0.1', date: '2026-01-03', summary: sensitive, subjects: [sensitive], pr: 21 };
const index = '<!doctype html>\r\n<html><body><main>Studio</main>\r\n</body></html>\r\n';
const signIn = '<html><body>Sign in</body></html>\n';
const verify = '<html><body>Verify</body></html>\n';
const stampPattern = /<script id="emotiona-release-history" type="application\/json" data-build-kind="(preview|release)">([^<]*)<\/script>\n/;

function run(...args: string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

function success(...args: string[]) {
  const result = run(...args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function rejected(reason: RegExp, ...args: string[]) {
  const result = run(...args);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, reason);
}

function fixture(t: TestContext, sha = target, entries = [entry, root]) {
  const dir = mkdtempSync(join(tmpdir(), 'emotiona-stamp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (name: string, bytes: string) => writeFileSync(join(dir, name), bytes);
  const read = (name: string) => readFileSync(join(dir, name), 'utf8');
  mkdirSync(join(dir, 'bin'));
  mkdirSync(join(dir, 'web', 'assets'), { recursive: true });
  mkdirSync(join(dir, 'web', '.vite'));
  put('bin/emotiona-api', 'test binary\n');
  put('web/index.html', index);
  put('web/sign-in.html', signIn);
  put('web/verify.html', verify);
  put('web/assets/app.js', 'console.log("studio");\n');
  put('web/.vite/manifest.json', '{"test":"metadata"}\n');
  put('release.txt', `${sha}\n`);
  put('history.json', JSON.stringify({ entries }));
  const args = (kind = 'release') => [join(dir, 'history.json'), sha, kind];
  return { dir, put, read, args } as const;
}

test('publishes one inert signed-in stamp, identical to the private JSON and bound to its build kind', (t) => {
  const { dir, put, read, args } = fixture(t);
  success('stamp', ...args('preview'), dir);
  const html = read('web/index.html');
  const match = stampPattern.exec(html);
  assert.ok(match);
  assert.equal(match[1], 'preview');
  assert.equal(match[2], read('web/.vite/release-history.json'));
  assert.doesNotMatch(match[2]!, /[<>&\u2028\u2029]/);
  assert.equal(html.replace(stampPattern, ''), index);
  assert.equal(read('web/sign-in.html'), signIn);
  assert.equal(read('web/verify.html'), verify);
  const snapshot = JSON.parse(match[2]!);
  assert.match(snapshot.runtimeDigest, /^[a-f0-9]{64}$/);
  assert.deepEqual(snapshot.entries, [entry, root]);
  success('verify', ...args('preview'), dir);
  rejected(/build kind/, 'verify', ...args(), dir);
  put('web/index.html', html.replace('</body>', `${match[0]}</body>`));
  rejected(/already contains/, 'verify', ...args('preview'), dir);
});

test('says that an uncounted change adds no version and names the current one', (t) => {
  const preview = fixture(t);
  assert.equal(success('summary', ...preview.args('preview'), 'uncounted'),
    '## No new version\n\nThis change does not affect the app. Emotiona stays at 0.0.0.');
  // On main the history of an uncounted commit starts with an earlier one.
  const main = fixture(t, newer);
  assert.equal(success('summary', ...main.args(), 'uncounted'),
    '## No new version\n\nThis change does not affect the app. Emotiona stays at 0.0.1.');
  for (const command of ['validate', 'stamp', 'verify']) {
    rejected(/History head does not match/, command, ...main.args(), ...(command === 'validate' ? [] : [main.dir]));
  }
  for (const state of ['off', 'counted']) rejected(/History head does not match/, 'summary', ...main.args(), state);
  rejected(/gives a version to a commit that does not count/, 'summary', ...preview.args(), 'uncounted');
  for (const state of [[], [''], ['other']]) rejected(/Usage/, 'summary', ...preview.args(), ...state);
});

test('shows the predicted version and changes in the summary without interpreting markup', (t) => {
  const { args } = fixture(t);
  const markdown = success('summary', ...args('preview'), 'off');
  assert.equal(success('summary', ...args('preview'), 'counted'), markdown);
  assert.match(markdown, /^## Predicted version 0\.0\.1\n\n<pre>/);
  assert.doesNotMatch(markdown, /alert\(1\)|@org|<script>|\]\(https:/i);
  const block = markdown.match(/<pre>([\s\S]+)<\/pre>$/)?.[1];
  assert.equal(block?.replace(/&#(\d+);/g, (_entity, code) => String.fromCodePoint(Number(code))), `${sensitive}\n  - ${sensitive}`);
});

test('fails closed for missing, stale and malformed input history', (t) => {
  const { dir, put, args } = fixture(t);
  rejected(/ENOENT/, 'validate', join(dir, 'missing.json'), target, 'release');
  rejected(/head does not match/, 'validate', args()[0]!, newer, 'release');
  for (const [name, entries] of [
    ['unsorted version', [{ ...entry, version: '0.0.0' }, root]],
    ['duplicate SHA', [entry, { ...root, sha: target }]],
    ['impossible date', [{ ...entry, date: '2026-02-29' }, root]],
    ['unexpected private field', [{ ...entry, body: 'private body' }, root]],
    ['invalid PR number', [{ ...entry, pr: 0 }, root]],
  ] as const) {
    put('history.json', JSON.stringify({ entries }));
    const result = run('validate', ...args());
    assert.equal(result.status, 1, name);
    assert.equal(result.stdout, '', name);
  }
  put('history.json', '{');
  rejected(/not a UTF-8 JSON file/, 'stamp', ...args(), dir);
});

test('ignores revision and private build metadata and detects each changed runtime input', (t) => {
  const first = fixture(t);
  const second = fixture(t, newer, [{ ...entry, sha: newer, version: '0.0.2', pr: 22 }, entry, root]);
  const digest = (dir: string) => success('digest', join(dir, 'bin', 'emotiona-api'), join(dir, 'web'));
  const expected = digest(first.dir);
  second.put('web/.vite/manifest.json', '{"test":"different private metadata"}\n');
  assert.equal(digest(second.dir), expected);
  success('stamp', ...first.args(), first.dir);
  success('stamp', ...second.args(), second.dir);
  const a = JSON.parse(first.read('web/.vite/release-history.json'));
  const b = JSON.parse(second.read('web/.vite/release-history.json'));
  assert.equal(a.entries[0].version, '0.0.1');
  assert.equal(b.entries[0].version, '0.0.2');
  assert.equal(a.runtimeDigest, b.runtimeDigest);
  assert.equal(a.runtimeDigest, expected);
  success('verify', ...second.args(), second.dir);

  for (const name of ['web/assets/app.js', 'web/index.html', 'web/sign-in.html', 'web/verify.html', 'bin/emotiona-api']) {
    const original = second.read(name);
    second.put(name, name === 'web/index.html' ? original.replace('Studio', 'Changed') : original + 'different\n');
    rejected(/does not match the shipped files/, 'verify', ...second.args(), second.dir);
    second.put(name, original);
  }
  second.put('web/assets/added.svg', '<svg></svg>');
  rejected(/does not match the shipped files/, 'verify', ...second.args(), second.dir);
});

test('rejects tampering with either packaged history copy and the SHA marker', (t) => {
  const { dir, put, read, args } = fixture(t);
  success('stamp', ...args(), dir);
  const json = read('web/.vite/release-history.json');
  put('web/.vite/release-history.json', json.replace('0.0.1', '0.1.0'));
  rejected(/does not match the generated history/, 'verify', ...args(), dir);
  put('web/.vite/release-history.json', json);
  put('web/index.html', read('web/index.html').replace('0.0.1', '0.1.0'));
  rejected(/stamp does not match/, 'verify', ...args(), dir);
  put('release.txt', `${base}\n`);
  rejected(/release.txt does not match/, 'verify', ...args(), dir);
});

test('rejects copying the signed-in history into the public sign-in or verify pages', (t) => {
  const { dir, put, read, args } = fixture(t);
  success('stamp', ...args(), dir);
  put('web/sign-in.html', read('web/index.html'));
  rejected(/already contains a release history stamp/, 'verify', ...args(), dir);
  put('web/sign-in.html', signIn);
  put('web/verify.html', read('web/index.html'));
  rejected(/already contains a release history stamp/, 'verify', ...args(), dir);
});
