// Lists every npm package and version that Studio, the shared UI and the consumer SDK use at run
// time. The version rule counts a change to this list, and never pnpm-lock.yaml.
//
//   node scripts/release/runtime-packages.ts write [file]   Rebuilds the list.
//   node scripts/release/runtime-packages.ts check [file]   Fails when it is out of date.
//
// Run it at the repository root. It reads the lockfile, so it needs Corepack but no
// installed packages.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const listPath = 'apps/emotiona/runtime-packages.json';
export const projects = ['@emotiona/studio', '@emotiona/consumer', '@slotbench/ui'];
const command = `corepack pnpm list --prod --lockfile-only --depth Infinity --json ${projects.map((name) => `--filter ${name}`).join(' ')}`;

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Reads the JSON that `pnpm list` prints for the projects.
export function runtimePackages(output: string): string[] {
  const listed: unknown = JSON.parse(output);
  const names = Array.isArray(listed) ? listed.map((project) => object(project) ? project.name : undefined) : [];
  if (!Array.isArray(listed) || names.length !== projects.length || !projects.every((name) => names.includes(name))) {
    throw new Error(`pnpm did not list exactly ${projects.join(' and ')}`);
  }
  const packages = new Set<string>();
  const visit = (value: unknown): void => {
    if (!object(value)) throw new Error('pnpm gave an unexpected list');
    for (const field of ['dependencies', 'optionalDependencies']) {
      const dependencies = value[field] ?? {};
      if (!object(dependencies)) throw new Error('pnpm gave an unexpected list');
      for (const [alias, dependency] of Object.entries(dependencies)) {
        if (!object(dependency) || typeof dependency.from !== 'string' || typeof dependency.version !== 'string') {
          throw new Error(`pnpm gave an unexpected entry for ${alias}`);
        }
        if (dependency.version.startsWith('link:')) {
          // pnpm doesn't follow workspace links, so each linked project needs its own entry above.
          if (!projects.includes(dependency.from)) throw new Error(`Add ${dependency.from} to the projects in runtime-packages.ts`);
          continue;
        }
        packages.add(`${dependency.from}@${dependency.version}`);
        visit(dependency);
      }
    }
  };
  listed.forEach(visit);
  if (packages.size === 0) throw new Error('pnpm listed no runtime packages');
  return [...packages].sort();
}

function currentList(): string {
  // A shell finds Corepack on Windows too. The command has no outside input.
  const { status, stdout, stderr, error } = spawnSync(command, { encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 });
  if (error || status !== 0) throw new Error(`pnpm could not list the runtime packages: ${error?.message ?? (stderr || stdout)}`);
  return `${JSON.stringify(runtimePackages(stdout), null, 2)}\n`;
}

function run([action, file = listPath, ...rest]: string[]): void {
  if ((action !== 'write' && action !== 'check') || rest.length > 0) {
    throw new Error('Usage: runtime-packages.ts <write|check> [file]');
  }
  const wanted = currentList();
  if (action === 'write') {
    writeFileSync(file, wanted);
    return;
  }
  // A Windows checkout can have CRLF line endings.
  if (!existsSync(file) || readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== wanted) {
    throw new Error(`${file} is out of date. Run: node scripts/release/runtime-packages.ts write`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    run(process.argv.slice(2));
  } catch (error) {
    console.error(`Runtime packages: ${error instanceof Error ? error.message : 'Unexpected failure'}`);
    process.exitCode = 1;
  }
}
