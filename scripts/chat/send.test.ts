import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('send.ts', import.meta.url));
const password = 'password-secret';

type Seen = { method: string; path: string; headers: IncomingMessage['headers']; body: string };
type Answer = { status: number; body?: unknown; headers?: Record<string, string> };

const servers: { close(): void }[] = [];
after(() => servers.forEach((server) => server.close()));

/** A stand-in service. `message` answers the chat POST. */
async function service(message: Answer, login: Answer = signedIn) {
  const seen: Seen[] = [];
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const { method = '', url = '', headers } = request;
      seen.push({ method, path: url, headers, body });
      const answer =
        url === '/api/auth/login'
          ? login
          : url === '/api/auth/logout'
            ? { status: 204 }
            : method === 'GET'
              ? { status: 200, body: { version: 1, offered: true, sources: [] } }
              : message;
      response.writeHead(answer.status, answer.headers);
      response.end(answer.body === undefined ? '' : JSON.stringify(answer.body));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, seen };
}

const signedIn: Answer = {
  status: 200,
  body: { username: 'root', role: 'root' },
  headers: { 'set-cookie': '__Host-emotiona_session=token; Path=/; HttpOnly; Secure' },
};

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

const reply = {
  status: 200,
  body: {
    version: 1,
    status: 'reply',
    source: 'recorded',
    reply: '{"reply":{"kind":"cant"}}',
    model: null,
    cost: null,
  },
};

test('sends one message with a password from stdin and signs out', async () => {
  const { url, seen } = await service(reply);
  const result = await run(['--url', url, '--source', 'openrouter', 'make', 'it pay']);

  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /source: recorded/);
  assert.match(result.out, /"kind": "cant"/);
  assert.ok(!`${result.out}${result.err}`.includes(password));
  assert.deepEqual(
    seen.map(({ method, path }) => `${method} ${path}`),
    [
      'POST /api/auth/login',
      'GET /api/studio/chat',
      'POST /api/studio/chat',
      'POST /api/auth/logout',
    ],
  );
  assert.deepEqual(JSON.parse(seen[0]!.body), { username: 'root', password });
  const sent = seen[2]!;
  assert.equal(sent.headers.origin, url);
  assert.equal(sent.headers.cookie, '__Host-emotiona_session=token');
  assert.deepEqual(JSON.parse(sent.body), {
    version: 1,
    source: 'openrouter',
    message: 'make it pay',
    history: [],
    game: null,
    retry: null,
  });
});

test('prints a refusal, fails and still signs out', async () => {
  const { url, seen } = await service({
    status: 429,
    body: { version: 1, status: 'error', error: 'rate-limited', resetsAt: null },
  });
  const result = await run(['--url', url, '--user', 'me', 'hello']);

  assert.equal(result.code, 1);
  assert.match(result.err, /rate-limited/);
  assert.equal(JSON.parse(seen[0]!.body).username, 'me');
  assert.equal(seen.at(-1)?.path, '/api/auth/logout');
});

test('shows a reply that is not JSON as it came', async () => {
  const { url } = await service({ ...reply, body: { ...reply.body, reply: 'not JSON' } });
  const result = await run(['--url', url, 'hello']);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /^not JSON$/m);
});

test('stops when sign-in fails', async () => {
  const { url, seen } = await service(reply, {
    status: 401,
    body: { error: { code: 'invalid_credentials', message: 'Wrong.' } },
  });
  const result = await run(['--url', url, 'hello']);

  assert.equal(result.code, 1);
  assert.match(result.err, /invalid_credentials/);
  assert.equal(seen.length, 1);
});

test('follows no redirect', async () => {
  const other = await service(reply);
  const { url } = await service(reply, {
    status: 307,
    headers: { location: `${other.url}/api/auth/login` },
  });
  const result = await run(['--url', url, 'hello']);

  assert.equal(result.code, 1);
  assert.equal(other.seen.length, 0);
});

test('refuses any address that is not local', async () => {
  for (const url of [
    'http://example.com',
    'http://127.0.0.1.example.com:8080',
    'http://0.0.0.0:8080',
    'http://192.168.0.10:8080',
    'http://127.0.0.1@example.com',
    'http://user:secret@127.0.0.1:8080',
    'https://dev.emotiona.app',
  ]) {
    const result = await run(['--url', url, 'hello']);
    assert.equal(result.code, 2, url);
    assert.match(result.err, /local/, url);
  }
});

test('takes no password as an argument', async () => {
  const result = await run(['--password', password, 'hello']);
  assert.equal(result.code, 2);
  assert.match(result.err, /usage/);
});
