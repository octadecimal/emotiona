// What the chat commands share: they reach only a service on this machine, and
// read the password without showing it.
import { request } from 'node:http';
import type { LookupFunction } from 'node:net';

/** A little over the service's 75 seconds. */
const waitMilliseconds = 90_000;

export class Usage extends Error {}
export type Answer = { status: number; body: unknown; cookie: string | undefined };

export function localUrl(given: string): URL {
  const url = URL.parse(given);
  const hosts = ['127.0.0.1', '[::1]', 'localhost'];
  if (url?.protocol !== 'http:' || !hosts.includes(url.hostname) || url.username || url.password) {
    throw new Usage(`only a local service is allowed, such as http://127.0.0.1:8080`);
  }
  return url;
}

/** Never asks a name server where "localhost" is. */
const lookup: LookupFunction = (_host, { all }, done) =>
  all
    ? done(null, [
        { address: '127.0.0.1', family: 4 },
        { address: '::1', family: 6 },
      ])
    : done(null, '127.0.0.1', 4);

/** Asks without echo at a terminal, and otherwise reads stdin. */
export async function readPassword(): Promise<string> {
  const input = process.stdin;
  input.setEncoding('utf8');
  let text = '';
  if (input.isTTY) {
    process.stderr.write('Password: ');
    input.setRawMode(true);
    try {
      typing: for await (const chunk of input) {
        for (const key of String(chunk)) {
          if (key === '\r' || key === '\n') break typing;
          if (key === '\u0003') throw new Usage('cancelled');
          text = key === '\b' || key === '\u007f' ? text.slice(0, -1) : text + key;
        }
      }
    } finally {
      input.setRawMode(false);
      process.stderr.write('\n');
    }
    return text;
  }
  for await (const chunk of input) text += chunk;
  return text.replace(/\r?\n$/, '');
}

/** One request with no proxy and no redirect. */
export function send(
  url: URL,
  path: string,
  cookie?: string,
  body?: unknown,
  abort?: AbortSignal | null,
): Promise<Answer> {
  const limit = AbortSignal.timeout(waitMilliseconds);
  const signal = abort ? AbortSignal.any([abort, limit]) : limit;
  const method = body === undefined ? 'GET' : 'POST';
  const headers: Record<string, string> = { origin: url.origin };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new Promise((resolve, reject) => {
    const outgoing = request(
      new URL(path, url),
      { method, headers, lookup, agent: false, signal },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (text += chunk));
        response.on('error', reject);
        response.on('end', () => {
          let parsed: unknown = text;
          try {
            parsed = JSON.parse(text);
          } catch {
            // Printed as it came.
          }
          resolve({
            status: response.statusCode ?? 0,
            body: parsed,
            cookie: response.headers['set-cookie']?.[0]?.split(';')[0],
          });
        });
      },
    );
    outgoing.on('error', reject);
    outgoing.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

/** Asks for the password and returns the session's cookie. */
export async function signIn(url: URL, user: string): Promise<string> {
  const password = await readPassword();
  const answer = await send(url, '/api/auth/login', undefined, { username: user, password });
  const { cookie } = answer;
  if (answer.status !== 200 || !cookie) {
    throw new Error(`sign-in failed with ${answer.status}: ${JSON.stringify(answer.body)}`);
  }
  return cookie;
}
