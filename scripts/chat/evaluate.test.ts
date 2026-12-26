import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('evaluate.ts', import.meta.url));
const password = 'password-secret';
const user = 'owner-name';

function run(args: string[], input = `${password}\n`) {
  const child = spawn(process.execPath, [script, ...args]);
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  child.stderr.on('data', (chunk) => (err += chunk));
  child.stdin.on('error', () => {});
  child.stdin.end(input);
  return new Promise<{ code: number | null; out: string; err: string }>((resolve) =>
    child.on('close', (code) => resolve({ code, out, err })),
  );
}

test('refuses any address that is not local, and needs a source', async () => {
  for (const args of [
    ['--source', 'openrouter', '--url', 'http://emotiona.app'],
    [],
    ['--source', 'other'],
    ['--source', 'openrouter', '--max-cost', 'lots'],
  ]) {
    const { code, err } = await run(args);

    assert.equal(code, 2, err);
  }
});

test('asks a local service, stops on the daily limit and writes a report', async () => {
  const seen: string[] = [];
  let messages = 0;
  const server = createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      const { method, url = '' } = request;
      seen.push(`${method} ${url}`);
      const json = (status: number, body: unknown, headers = {}) => {
        response.writeHead(status, headers);
        response.end(JSON.stringify(body));
      };
      if (url === '/api/auth/login')
        return json(200, {}, { 'set-cookie': '__Host-emotiona_session=token; Path=/' });
      if (url === '/api/auth/logout') return json(200, {});
      if (method === 'GET')
        return json(200, {
          version: 1,
          offered: true,
          sources: [{ source: 'recorded', state: 'ready' }],
        });
      messages += 1;
      if (messages > 1)
        return json(429, { version: 1, status: 'error', error: 'daily-limit', resetsAt: null });
      return json(200, {
        version: 1,
        status: 'reply',
        source: 'recorded',
        reply: JSON.stringify({
          reply: { kind: 'edit', edits: [{ symbol: 's1', count: 5, award: '10', mode: null }] },
        }),
        model: null,
        cost: null,
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const out = await mkdtemp(join(tmpdir(), 'evaluate-'));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const result = await run(['--url', url, '--user', user, '--source', 'openrouter', '--out', out]);

    assert.equal(result.code, 1, result.err);
    const [file, ...rest] = await readdir(out);
    assert.deepEqual(rest, []);
    const report = await readFile(join(out, file!), 'utf8');
    assert.match(report, /Stopped early: daily-limit\./);
    assert.match(report, /Cases run: 1 of /);
    assert.match(report, /Requests sent: 2, retries included/);
    assert.match(report, /\| exact award \| .* \| yes \|/);
    for (const secret of [password, user, 'token', url])
      assert.ok(!report.includes(secret), secret);
    assert.equal(seen.at(-1), 'POST /api/auth/logout');
  } finally {
    server.close();
    await rm(out, { recursive: true, force: true });
  }
});
