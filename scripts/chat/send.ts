// Sends one chat message to a local service and prints the reply, or connects
// the account to OpenRouter. See README.md.
import { request } from 'node:http';
import type { LookupFunction } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const usage = `usage: node scripts/chat/send.ts [--url http://127.0.0.1:8080] [--user root]
       [--source subscription|openrouter] <message>
       node scripts/chat/send.ts [--url ...] [--user root] --connect|--disconnect
The password is asked for, or read from stdin. It is never an argument.`;

const chatPath = '/api/studio/chat';
const openrouterPath = `${chatPath}/openrouter`;
/** How often Studio asks too. */
const pollMilliseconds = 2_000;
/** A little over the service's 75 seconds. */
const waitMilliseconds = 90_000;

class Usage extends Error {}

type Action = 'send' | 'connect' | 'disconnect';
type Options = {
  url: URL;
  user: string;
  action: Action;
  source: string | null;
  message: string;
};
type Answer = { status: number; body: unknown; cookie: string | undefined };

function localUrl(given: string): URL {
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

function options(args: string[]): Options {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        url: { type: 'string', default: 'http://127.0.0.1:8080' },
        user: { type: 'string', default: 'root' },
        source: { type: 'string' },
        connect: { type: 'boolean', default: false },
        disconnect: { type: 'boolean', default: false },
      },
    });
  } catch {
    throw new Usage(usage);
  }
  const { values, positionals } = parsed;
  const message = positionals.join(' ');
  const source = values.source ?? null;
  const actions = new Set<Action>();
  if (message) actions.add('send');
  if (values.connect) actions.add('connect');
  if (values.disconnect) actions.add('disconnect');
  const [action] = actions;
  if (!action || actions.size > 1 || !['subscription', 'openrouter', null].includes(source)) {
    throw new Usage(usage);
  }
  return { url: localUrl(values.url), user: values.user, action, source, message };
}

/** Asks without echo at a terminal, and otherwise reads stdin. */
async function readPassword(): Promise<string> {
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
function send(url: URL, path: string, cookie?: string, body?: unknown): Promise<Answer> {
  const method = body === undefined ? 'GET' : 'POST';
  const headers: Record<string, string> = { origin: url.origin };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new Promise((resolve, reject) => {
    const outgoing = request(
      new URL(path, url),
      { method, headers, lookup, agent: false, signal: AbortSignal.timeout(waitMilliseconds) },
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

function fields(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function failed(what: string, answer: Answer): Error {
  return new Error(`${what} failed with ${answer.status}: ${JSON.stringify(answer.body)}`);
}

function print(reply: Record<string, unknown>): void {
  console.log(`source: ${String(reply.source)}`);
  if (reply.model !== null) console.log(`model: ${String(reply.model)}`);
  if (reply.cost !== null) console.log(`cost: ${String(reply.cost)} USD`);
  const text = String(reply.reply);
  try {
    console.log(JSON.stringify(JSON.parse(text), null, 2));
  } catch {
    console.log(text);
  }
}

async function sendMessage(url: URL, cookie: string, { source, message }: Options): Promise<void> {
  // The service says which version of the chat contract it speaks.
  const state = await send(url, chatPath, cookie);
  const { version } = fields(state.body);
  if (state.status !== 200) throw failed('asking for the sources', state);
  console.log(`state: ${JSON.stringify(state.body)}`);
  const answer = await send(url, chatPath, cookie, {
    version,
    source,
    message,
    history: [],
    game: null,
    retry: null,
  });
  const reply = fields(answer.body);
  if (answer.status !== 200 || reply.status !== 'reply') throw failed('the message', answer);
  print(reply);
}

/** Prints the address to open, and waits for the browser to come back from it. */
async function connect(url: URL, cookie: string): Promise<void> {
  const started = await send(url, `${openrouterPath}/start`, cookie, {});
  if (started.status !== 200) throw failed('starting to connect', started);
  console.log('Open this address in the browser that is signed in to Studio:');
  console.log(String(fields(started.body).url));
  for (;;) {
    const state = await send(url, openrouterPath, cookie);
    if (state.status !== 200) throw failed('asking for the connection', state);
    const { attempt } = fields(state.body);
    if (attempt === 'connected') break;
    if (attempt !== 'waiting') throw new Error(`OpenRouter is not connected: ${String(attempt)}`);
    await delay(pollMilliseconds);
  }
  console.log('OpenRouter is connected');
}

async function disconnect(url: URL, cookie: string): Promise<void> {
  const answer = await send(url, `${openrouterPath}/disconnect`, cookie, {});
  if (answer.status !== 200) throw failed('disconnecting', answer);
  console.log('OpenRouter is disconnected');
}

async function main(): Promise<void> {
  const chosen = options(process.argv.slice(2));
  const { url, user, action } = chosen;
  const password = await readPassword();
  const signIn = await send(url, '/api/auth/login', undefined, { username: user, password });
  const { cookie } = signIn;
  if (signIn.status !== 200 || !cookie) throw failed('sign-in', signIn);
  try {
    if (action === 'send') await sendMessage(url, cookie, chosen);
    else if (action === 'connect') await connect(url, cookie);
    else await disconnect(url, cookie);
  } finally {
    await send(url, '/api/auth/logout', cookie, {});
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = error instanceof Usage ? 2 : 1;
});
