// Signs in to the rehearsed installation and checks that the project made at the start is still there.
// Use: rehearse-session.mjs <file for the project's id>   The first run makes the project.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const [file] = process.argv.slice(2);
const base = 'http://127.0.0.1:3190';
const origin = 'https://www.scenaria.app';
const jar = new Map();
async function call(method, path, { body, token } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '), origin, 'cf-connecting-ip': '192.0.2.10',
      ...(token && { 'x-csrf-token': token }), ...(body && { 'content-type': 'application/json' }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  for (const cookie of response.headers.getSetCookie()) {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie);
    jar.set(name, value);
  }
  const text = await response.text();
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${text.slice(0, 300)}`);
  return /json/.test(response.headers.get('content-type') ?? '') ? JSON.parse(text) : text;
}
const guest = await call('GET', '/session');
const { account, csrfToken: token } = await call('POST', '/session', { token: guest.csrfToken, body: { username: 'artist', password: 'test-test-test-test' } });
assert.equal(account.username, 'artist');
if (!existsSync(file)) {
  const made = await call('POST', '/projects', { token, body: { requestId: 'before-the-switch', name: 'Before the switch' } });
  writeFileSync(file, made.projectId);
}
const id = readFileSync(file, 'utf8');
assert.ok(id && id !== 'undefined');
assert.equal((await call('GET', `/projects/${id}`)).name, 'Before the switch');
assert.match(await call('GET', '/'), /<script\b[^>]*\bsrc="\/assets\//);
console.log(`Signed in on ${(await call('GET', '/healthz')).sha} and found the project.`);
