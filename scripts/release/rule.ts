// Decides which commits on main get an Emotiona version. The release history, CI
// and the independent release build all use this file, and it needs only Git.
//
//   node scripts/release/rule.ts state <commit>      Prints off, counted or uncounted.
//   node scripts/release/rule.ts left-out <rule>     Prints the tracked files that the
//                                                    rule leaves out, NUL-separated.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const rulePath = 'apps/emotiona/release-rule.json';

// A path counts when it matches `include` and not `exclude`. Both hold Git glob patterns.
export type Rule = { include: string[]; exclude: string[] };

// off        No rule file here or in the first parent. The commit gets a version,
//            and CI ignores the rule.
// counted    The commit gets a version and a release.
// uncounted  It gets neither.
export type VersionState = 'off' | 'counted' | 'uncounted';

export type Commit = { sha: string; parents: readonly string[] };

export function git(cwd: string, args: readonly string[], input?: string): string {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, GIT_NO_REPLACE_OBJECTS: '1' },
      maxBuffer: 64 * 1024 * 1024,
      ...(input === undefined ? {} : { input }),
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
  } catch {
    throw new Error(`Git could not read ${args.join(' ')}`);
  }
}

export function parseRule(text: string, source: string): Rule {
  const patterns = (value: unknown): value is string[] => Array.isArray(value) && value.every((pattern) =>
    typeof pattern === 'string' && /^[^/\\\0]/.test(pattern) && !/[\\\0]/.test(pattern));
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`The version rule in ${source} is not JSON`);
  }
  if (typeof value !== 'object' || value === null || Object.keys(value).sort().join() !== 'exclude,include') {
    throw new Error(`The version rule in ${source} needs exactly "include" and "exclude"`);
  }
  const { include, exclude } = value as Record<string, unknown>;
  if (!patterns(include) || !patterns(exclude) || include.length === 0) {
    throw new Error(`The version rule in ${source} needs lists of path patterns relative to the repository`);
  }
  return { include, exclude };
}

function pathspecs({ include, exclude }: Rule): string[] {
  return [...include.map((glob) => `:(top,glob)${glob}`), ...exclude.map((glob) => `:(top,exclude,glob)${glob}`)];
}

// Reads the rule file in each commit with one Git process. A commit without one is absent.
function readRules(cwd: string, shas: readonly string[]): Map<string, Rule> {
  const rules = new Map<string, Rule>();
  if (shas.length === 0) return rules;
  const objects = git(cwd, ['cat-file', '--batch-check=%(objectname) %(objecttype)'],
    shas.map((sha) => `${sha}^{commit}\n${sha}:${rulePath}\n`).join('')).trimEnd().split('\n');
  if (objects.length !== shas.length * 2) throw new Error('Git gave an incomplete answer about the version rule');
  const parsed = new Map<string, Rule>();
  for (const [index, sha] of shas.entries()) {
    if (objects[index * 2] !== `${sha} commit`) throw new Error(`Commit ${sha} is not in this checkout`);
    const object = objects[index * 2 + 1]!;
    if (object.endsWith(' missing')) continue;
    const [blob, type] = object.split(' ');
    if (!blob || type !== 'blob') throw new Error(`The version rule in ${sha} is not a file`);
    const rule = parsed.get(blob) ?? parseRule(git(cwd, ['cat-file', 'blob', blob]), sha);
    parsed.set(blob, rule);
    rules.set(sha, rule);
  }
  return rules;
}

// Returns the function that judges any of these commits. Each one is judged by the
// rule in its own tree and the rule in its first parent's, and counts if either says so.
export function versionStates(cwd: string, commits: readonly Commit[]): (commit: Commit) => VersionState {
  const rules = readRules(cwd, [...new Set(commits.flatMap(({ sha, parents }) => [sha, ...parents.slice(0, 1)]))]);
  return ({ sha, parents: [parent] }) => {
    const own = rules.get(sha);
    const previous = parent === undefined ? undefined : rules.get(parent);
    if (!own && !previous) return 'off';
    if (!own || !previous || parent === undefined) return 'counted';
    // Plumbing, so no user setting changes the answer. A rename lists both paths.
    const counts = [...new Set([own, previous])].some((rule) =>
      git(cwd, ['diff-tree', '-r', '--no-renames', '--name-only', '-z', parent, sha, '--', ...pathspecs(rule)]) !== '');
    return counts ? 'counted' : 'uncounted';
  };
}

// First-parent commits from the tip down to the root.
function firstParents(cwd: string, tip: string, ...limit: string[]): Commit[] {
  if (git(cwd, ['rev-parse', '--is-shallow-repository']).trim() !== 'false') {
    throw new Error('The version rule requires a non-shallow Git checkout');
  }
  return git(cwd, ['rev-list', '--first-parent', '--parents', ...limit, tip, '--']).trimEnd().split('\n').map((line) => {
    const [sha = '', ...parents] = line.split(' ');
    return { sha, parents };
  });
}

export function versionState(cwd: string, commit: string): VersionState {
  const [found] = firstParents(cwd, commit, '--max-count=1');
  if (!found) throw new Error(`Commit ${commit} is not in this checkout`);
  return versionStates(cwd, [found])(found);
}

// The commit whose release should be live once every deploy up to the tip has finished.
export function newestVersioned(cwd: string, tip: string): string {
  const commits = firstParents(cwd, tip);
  const state = versionStates(cwd, commits);
  const newest = commits.find((commit) => state(commit) !== 'uncounted');
  if (!newest) throw new Error(`No commit up to ${tip} has a version`);
  return newest.sha;
}

function leftOut(cwd: string, rule: Rule): string[] {
  const files = (...patterns: string[]) => git(cwd, ['ls-files', '-z', '--', ...patterns]).split('\0').filter(Boolean);
  const counted = new Set(files(...pathspecs(rule)));
  return files().filter((path) => !counted.has(path));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [command, argument, ...rest] = process.argv.slice(2);
    if (!argument || rest.length > 0) throw new Error('Usage: rule.ts state <commit>, or rule.ts left-out <rule.json>');
    if (command === 'state') {
      console.log(versionState(process.cwd(), argument));
    } else if (command === 'left-out') {
      const paths = leftOut(process.cwd(), parseRule(readFileSync(argument, 'utf8'), argument));
      process.stdout.write(paths.map((path) => `${path}\0`).join(''));
    } else {
      throw new Error(`Unknown command ${command}`);
    }
  } catch (error) {
    console.error(`Version rule: ${error instanceof Error ? error.message : 'Unexpected failure'}`);
    process.exitCode = 1;
  }
}
