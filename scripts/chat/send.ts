// Sends one chat message to a local service and prints the reply, or sets up the
// account's OpenRouter. See README.md.
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { Usage, localUrl, send, signIn } from './local.ts';

const usage = `usage: node scripts/chat/send.ts [--url http://127.0.0.1:8080] [--user root]
       [--source subscription|openrouter] <message>
       node scripts/chat/send.ts [--url ...] [--user root] --connect|--disconnect|--models
       node scripts/chat/send.ts [--url ...] [--user root] [--model <id>|default] [--private on|off]
The password is asked for, or read from stdin. It is never an argument.`;

const chatPath = '/api/studio/chat';
const openrouterPath = `${chatPath}/openrouter`;
/** How often Studio asks too. */
const pollMilliseconds = 2_000;

type Action = 'send' | 'connect' | 'disconnect' | 'models' | 'choose';
/** The account's OpenRouter settings. A null model is the default free one. */
type Settings = { model: string | null; privateOnly: boolean };
type Options = {
  url: URL;
  user: string;
  action: Action;
  source: string | null;
  message: string;
  changes: Partial<Settings>;
};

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
        models: { type: 'boolean', default: false },
        model: { type: 'string' },
        private: { type: 'string' },
      },
    });
  } catch {
    throw new Usage(usage);
  }
  const { values, positionals } = parsed;
  const message = positionals.join(' ');
  const source = values.source ?? null;
  const { model, private: privateOnly } = values;
  const changes: Partial<Settings> = {};
  if (model !== undefined) changes.model = model === 'default' ? null : model;
  if (privateOnly !== undefined) changes.privateOnly = privateOnly === 'on';
  const actions = new Set<Action>();
  if (message) actions.add('send');
  if (values.connect) actions.add('connect');
  if (values.disconnect) actions.add('disconnect');
  if (values.models) actions.add('models');
  if (Object.keys(changes).length > 0) actions.add('choose');
  const [action] = actions;
  if (
    !action ||
    actions.size > 1 ||
    model === '' ||
    !['on', 'off', undefined].includes(privateOnly) ||
    !['subscription', 'openrouter', null].includes(source)
  ) {
    throw new Usage(usage);
  }
  return { url: localUrl(values.url), user: values.user, action, source, message, changes };
}

function fields(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function failed(what: string, answer: { status: number; body: unknown }): Error {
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

async function readSettings(url: URL, cookie: string): Promise<Settings> {
  const answer = await send(url, `${openrouterPath}/settings`, cookie);
  if (answer.status !== 200) throw failed('asking for the settings', answer);
  return answer.body as Settings;
}

function printSettings({ model, privateOnly }: Settings): void {
  console.log(`chosen: ${model ?? 'the default'}`);
  console.log(`private models only: ${privateOnly ? 'on' : 'off'}`);
}

async function listModels(url: URL, cookie: string): Promise<void> {
  const answer = await send(url, `${openrouterPath}/models`, cookie);
  if (answer.status !== 200) throw failed('asking for the models', answer);
  const { defaultModel, models } = fields(answer.body);
  const million = (price: unknown): string => `${Number((Number(price) * 1e6).toPrecision(6))} USD`;
  for (const model of (models as unknown[]).map(fields)) {
    const request = Number(model.requestPrice);
    const price = model.free
      ? 'free'
      : `${million(model.promptPrice)} in and ${million(model.completionPrice)} out for a million tokens` +
        (request > 0 ? `, and ${request} USD for each message` : '');
    console.log(`${String(model.id)}: ${price}`);
  }
  console.log(`default: ${String(defaultModel ?? 'none is free now')}`);
  printSettings(await readSettings(url, cookie));
}

async function choose(url: URL, cookie: string, { changes }: Options): Promise<void> {
  const settings = { ...(await readSettings(url, cookie)), ...changes };
  const answer = await send(url, `${openrouterPath}/settings`, cookie, settings);
  if (answer.status !== 200) throw failed('changing the settings', answer);
  printSettings(answer.body as Settings);
}

async function main(): Promise<void> {
  const chosen = options(process.argv.slice(2));
  const { url, user, action } = chosen;
  const cookie = await signIn(url, user);
  try {
    if (action === 'send') await sendMessage(url, cookie, chosen);
    else if (action === 'connect') await connect(url, cookie);
    else if (action === 'models') await listModels(url, cookie);
    else if (action === 'choose') await choose(url, cookie, chosen);
    else await disconnect(url, cookie);
  } finally {
    await send(url, '/api/auth/logout', cookie, {});
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = error instanceof Usage ? 2 : 1;
});
