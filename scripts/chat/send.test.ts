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

/**
 * A stand-in service. `message` answers the chat POST, and `openrouter` each
 * request about the member's OpenRouter account in turn.
 */
async function service(message: Answer, login: Answer = signedIn, openrouter: Answer[] = []) {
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
            : url.startsWith('/api/studio/chat/openrouter')
              ? openrouter.shift()!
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

const attempt = (state: string): Answer => ({
  status: 200,
  body: { available: true, connected: state === 'connected', attempt: state },
});
const started: Answer = { status: 200, body: { url: 'https://openrouter.test/auth?x=1' } };

test('connects OpenRouter from the address that the browser has open', async () => {
  const answers = [started, attempt('waiting'), attempt('connected')];
  const { url, seen } = await service(reply, signedIn, answers);
  const localhost = url.replace('127.0.0.1', 'localhost');
  const result = await run(['--url', localhost, '--connect']);

  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /^https:\/\/openrouter\.test\/auth\?x=1$/m);
  assert.match(result.out, /^OpenRouter is connected$/m);
  assert.deepEqual(
    seen.map(({ method, path }) => `${method} ${path}`),
    [
      'POST /api/auth/login',
      'POST /api/studio/chat/openrouter/start',
      'GET /api/studio/chat/openrouter',
      'GET /api/studio/chat/openrouter',
      'POST /api/auth/logout',
    ],
  );
  // The service builds the return address from these.
  assert.equal(seen[1]?.headers.origin, localhost);
  assert.equal(`http://${seen[1]?.headers.host}`, localhost);
});

test('fails when OpenRouter was not connected', async () => {
  const { url, seen } = await service(reply, signedIn, [started, attempt('refused')]);
  const result = await run(['--url', url, '--connect']);
  assert.equal(result.code, 1);
  assert.match(result.err, /not connected: refused/);
  assert.equal(seen.at(-1)?.path, '/api/auth/logout');
});

test('disconnects OpenRouter', async () => {
  const { url, seen } = await service(reply, signedIn, [attempt('none')]);
  const result = await run(['--url', url, '--disconnect']);
  assert.equal(result.code, 0, result.err);
  assert.equal(seen[1]?.path, '/api/studio/chat/openrouter/disconnect');
  assert.match(result.out, /^OpenRouter is disconnected$/m);
});

test('prints the default model and the ones to choose from', async () => {
  const model = { id: 'maker/paid', name: 'Paid', free: false, requestPrice: '0' };
  const models = [
    { ...model, promptPrice: '0.0000003', completionPrice: '0.0000012' },
    { ...model, id: 'maker/free:free', free: true, promptPrice: '0', completionPrice: '0' },
    { ...model, promptPrice: '0', completionPrice: '0', requestPrice: '0.01' },
  ];
  const { url, seen } = await service(reply, signedIn, [
    { status: 200, body: { defaultModel: 'maker/free:free', addedCharacters: 9, models } },
    { status: 200, body: { model: null, privateOnly: true } },
  ]);
  const result = await run(['--url', url, '--models']);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.out.trimEnd().split('\n'), [
    'maker/paid: 0.3 USD in and 1.2 USD out for a million tokens',
    'maker/free:free: free',
    'maker/paid: 0 USD in and 0 USD out for a million tokens, and 0.01 USD for each message',
    'default: maker/free:free',
    'chosen: the default',
    'private models only: on',
  ]);
  assert.deepEqual(
    seen.slice(1, 3).map(({ method, path }) => `${method} ${path}`),
    ['GET /api/studio/chat/openrouter/models', 'GET /api/studio/chat/openrouter/settings'],
  );
});

test('changes one setting and keeps the other', async () => {
  const before = { model: 'maker/old', privateOnly: true };
  for (const [args, after] of [
    [['--model', 'maker/new'], { model: 'maker/new', privateOnly: true }],
    [['--model', 'default'], { model: null, privateOnly: true }],
    [['--private', 'off'], { model: 'maker/old', privateOnly: false }],
    [
      ['--model', 'default', '--private', 'off'],
      { model: null, privateOnly: false },
    ],
  ] as const) {
    const answers = [before, after].map((body) => ({ status: 200, body }));
    const { url, seen } = await service(reply, signedIn, answers);
    const result = await run(['--url', url, ...args]);
    assert.equal(result.code, 0, result.err);
    assert.equal(seen[2]?.path, '/api/studio/chat/openrouter/settings');
    assert.deepEqual(JSON.parse(seen[2]?.body ?? ''), after);
    assert.match(result.out, new RegExp(`^chosen: ${after.model ?? 'the default'}$`, 'm'));
    assert.match(result.out, new RegExp(`only: ${after.privateOnly ? 'on' : 'off'}$`, 'm'));
  }
});

test('changes nothing when the settings cannot be read', async () => {
  const { url, seen } = await service(reply, signedIn, [{ status: 409, body: {} }]);
  const result = await run(['--url', url, '--model', 'default']);
  assert.equal(result.code, 1);
  assert.match(result.err, /409/);
  assert.equal(seen.at(-1)?.path, '/api/auth/logout');
  assert.equal(seen.length, 3);
});

test('takes one action at a time', async () => {
  for (const args of [
    ['--connect', 'hello'],
    ['--connect', '--disconnect'],
    ['--model', 'default', 'hello'],
    ['--models', '--private', 'on'],
    ['--private', 'maybe'],
    ['--model', ''],
    [],
  ]) {
    const result = await run(args);
    assert.equal(result.code, 2, args.join(' '));
    assert.match(result.err, /usage/);
  }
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
