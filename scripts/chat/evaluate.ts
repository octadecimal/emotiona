// Sends the evaluation set through a local service and writes its report. The
// rules of a run are Studio's, in apps/emotiona/studio/src/chat/evaluation.
// See README.md.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Usage, localUrl, send, signIn } from './local.ts';

const usage = `usage: node scripts/chat/evaluate.ts --source subscription|openrouter
       [--url http://127.0.0.1:8080] [--user root] [--max-cost <USD>] [--out <folder>]
The password is asked for, or read from stdin. It is never an argument.`;

const root = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const studio = root('apps/emotiona/studio');

function options(args: string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        url: { type: 'string', default: 'http://127.0.0.1:8080' },
        user: { type: 'string', default: 'root' },
        source: { type: 'string' },
        'max-cost': { type: 'string' },
        out: { type: 'string', default: root('docs/plans/evidence/emotiona-ai-chat') },
      },
    });
  } catch {
    throw new Usage(usage);
  }
  const { values } = parsed;
  const { source, user, out } = values;
  const limit = values['max-cost'];
  const maxCost = limit === undefined ? undefined : Number(limit);
  if (source !== 'subscription' && source !== 'openrouter') throw new Usage(usage);
  if (maxCost !== undefined && !(maxCost > 0)) throw new Usage(usage);
  return { url: localUrl(values.url), user, source, out, maxCost } as const;
}

/**
 * The part of Studio's live run used here. It is not imported for its type,
 * which would make every change to Studio run these scripts' tests too.
 */
type Runner = {
  runLive(options: {
    transport: typeof fetch;
    source: 'subscription' | 'openrouter';
    maxCost?: number;
    instructions: string;
    progress: (line: string) => void;
  }): Promise<{ pass: boolean; report: string; fileName: string }>;
};

/** Studio's TypeScript, resolved and loaded as Studio's own build does. */
async function loadRunner(): Promise<Runner> {
  const vite = createRequire(join(studio, 'package.json')).resolve('vite');
  const { runnerImport } = (await import(pathToFileURL(vite).href)) as {
    runnerImport: (id: string, config: object) => Promise<{ module: Runner }>;
  };
  const { module } = await runnerImport(join(studio, 'src/chat/evaluation/live.ts'), {
    root: studio,
    configFile: join(studio, 'vite.config.ts'),
    logLevel: 'error',
  });
  return module;
}

/** Studio asks for paths. These go to the service, signed in. */
function transport(url: URL, cookie: string): typeof fetch {
  return async (path, init) => {
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    const answer = await send(url, String(path), cookie, body, init?.signal);
    const text = typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body);
    return new Response(text, { status: answer.status });
  };
}

async function main(): Promise<void> {
  const { url, user, source, out, maxCost } = options(process.argv.slice(2));
  const cookie = await signIn(url, user);
  try {
    const runner = await loadRunner();
    // The same text on Windows and Linux, whatever its line endings.
    const instructions = await readFile(
      root('libs/emotiona/contract/chat/instructions.txt'),
      'utf8',
    );
    const hash = createHash('sha256').update(instructions.replace(/\r\n/g, '\n')).digest('hex');
    const { pass, report, fileName } = await runner.runLive({
      transport: transport(url, cookie),
      source,
      instructions: `instructions sha256 ${hash.slice(0, 12)}`,
      ...(maxCost !== undefined && { maxCost }),
      progress: (line) => console.log(line),
    });
    await mkdir(out, { recursive: true });
    await writeFile(join(out, fileName), report);
    console.log(`${pass ? 'pass' : 'fail'}: ${join(out, fileName)}`);
    process.exitCode = pass ? 0 : 1;
  } finally {
    await send(url, '/api/auth/logout', cookie, {});
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = error instanceof Usage ? 2 : 1;
});
