// Starts the chat worker, and a local service connected to it. See README.md.
//
//   node apps/emotiona/chat-worker/start.mts              The worker and the service
//   node apps/emotiona/chat-worker/start.mts --only       The worker alone
//   node apps/emotiona/chat-worker/start.mts <command>    The worker and that command
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const service = ['cargo', 'run', '--locked', '--release', '-p', 'emotiona-api'];
const target = join(root, 'target/chat-worker');
const manifest = join(root, 'apps/emotiona/chat-worker/Cargo.toml');
const startMilliseconds = 20_000;

const { env } = process;
const url = `http://${env.EMOTIONA_CHAT_WORKER_ADDR ?? '127.0.0.1:43190'}`;
// The worker's own defaults, in src/settings.rs.
const home =
  env.EMOTIONA_CHAT_WORKER_HOME ??
  join(env.LOCALAPPDATA ?? join(homedir(), '.local/state'), 'emotiona-chat-worker');

/** The secret from the environment, or the one that the worker made. */
function secret(): string | undefined {
  if (env.EMOTIONA_CHAT_WORKER_SECRET) return env.EMOTIONA_CHAT_WORKER_SECRET;
  const file = join(home, 'secret');
  return existsSync(file) ? readFileSync(file, 'utf8').trim() : undefined;
}

/** What a running worker says about itself, or nothing when none runs. */
async function state(): Promise<string | undefined> {
  const shared = secret();
  if (!shared) return undefined;
  try {
    const answer = await fetch(`${url}/v1/state`, {
      headers: { authorization: `Bearer ${shared}` },
      signal: AbortSignal.timeout(3_000),
    });
    return answer.ok ? String(((await answer.json()) as { state?: unknown }).state) : undefined;
  } catch {
    return undefined;
  }
}

/** Resolves with the exit code of a program, or 1 when a signal ended it. */
function ended(child: ChildProcess): Promise<number> {
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

function run(command: string[], more: Record<string, string> = {}): ChildProcess {
  const [program = '', ...args] = command;
  return spawn(program, args, { stdio: 'inherit', env: { ...env, ...more } });
}

/** Builds and starts a worker that stops once its input ends. */
async function startWorker(): Promise<{ stop(): Promise<number>; stopped: Promise<number> }> {
  const build = ['cargo', 'build', '--locked', '--release', '--bin', 'emotiona-chat-worker'];
  const built = await ended(run([...build, '--manifest-path', manifest, '--target-dir', target]));
  if (built !== 0) throw new Error('the worker does not build');
  const workerEnv = { ...env };
  // Only the service needs it.
  delete workerEnv.EMOTIONA_KEY_ENCRYPTION_SECRET;
  const child = spawn(join(target, 'release/emotiona-chat-worker'), ['--until-input-ends'], {
    stdio: ['pipe', 'inherit', 'inherit'],
    env: workerEnv,
  });
  const stopped = ended(child);
  let running = true;
  void stopped.finally(() => (running = false)).catch(() => {});
  const deadline = Date.now() + startMilliseconds;
  while (running && !(await state())) {
    if (Date.now() > deadline) throw new Error(`the worker does not answer at ${url}`);
    await delay(200);
  }
  if (!running) throw new Error('the worker did not start');
  return {
    stopped,
    stop() {
      child.stdin.end();
      return stopped;
    },
  };
}

async function main(args: string[]): Promise<number> {
  // Ctrl+C reaches the programs too. This one waits for them to finish.
  process.on('SIGINT', () => {});
  const only = args[0] === '--only';
  const found = await state();
  if (found) console.error(`The worker is already running: ${found}`);
  const worker = found ? undefined : await startWorker();
  if (only) return worker ? worker.stopped : 0;

  const data = join(root, 'target/local-data');
  const child = run(args.length > 0 ? args : service, {
    EMOTIONA_CHAT_WORKER_URL: url,
    EMOTIONA_CHAT_WORKER_SECRET: secret() ?? '',
    // Where the README keeps local accounts.
    ...(!env.EMOTIONA_DATA_DIR && existsSync(data) ? { EMOTIONA_DATA_DIR: data } : {}),
  });
  try {
    return await ended(child);
  } finally {
    await worker?.stop();
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  },
);
