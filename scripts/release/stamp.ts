import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isPr, isSha } from './history-github.ts';
import type { VersionState } from './rule.ts';

type BuildKind = 'preview' | 'release';
type Entry = { sha: string; version: string; date: string; summary: string; pr?: number; subjects: string[] };
type History = { entries: Entry[] };
type Snapshot = History & { runtimeDigest: string };

const maxHistoryBytes = 8 * 1024 * 1024; // The authenticated API's response limit.
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const stampId = 'emotiona-release-history';
const bodyEnd = /<\/body>\s*<\/html>\s*$/;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function displayText(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && !/[\u0000\r\n]/.test(value);
}

function validDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function versionParts(value: unknown): number[] | undefined {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) return;
  const parts = value.split('.').map(Number);
  if (parts.every(Number.isSafeInteger)) return parts;
}

function newer(left: number[], right: number[]): boolean {
  const differing = left.findIndex((part, index) => part !== right[index]);
  return differing !== -1 && left[differing]! > right[differing]!;
}

function historyFrom(value: unknown, target: string, kind: BuildKind): History {
  if (!object(value) || Object.keys(value).length !== 1 || !Array.isArray(value.entries) || !value.entries.length) {
    throw new Error('Expected nonempty release history entries');
  }
  const entries: Entry[] = [];
  const seenShas = new Set<string>();
  const seenPrs = new Set<number>();
  let previousVersion: number[] | undefined;
  for (const raw of value.entries) {
    if (!object(raw) || Object.keys(raw).some((key) => !['sha', 'version', 'date', 'summary', 'subjects', 'pr'].includes(key))) {
      throw new Error('Unexpected release entry fields');
    }
    const { sha, version, date, summary, subjects, pr } = raw;
    const parts = versionParts(version);
    if (!isSha(sha) || seenShas.has(sha) || typeof version !== 'string' || !parts ||
        (previousVersion && !newer(previousVersion, parts)) ||
        typeof date !== 'string' || !validDate(date) || !displayText(summary) ||
        !Array.isArray(subjects) || !subjects.every(displayText) ||
        ('pr' in raw && (!isPr(pr) || seenPrs.has(pr)))) {
      throw new Error('Invalid or unordered release history entry');
    }
    seenShas.add(sha);
    previousVersion = parts;
    const entry = { sha, version, date, summary, subjects };
    if (isPr(pr)) {
      seenPrs.add(pr);
      entries.push({ ...entry, pr });
    } else {
      entries.push(entry);
    }
  }
  if (entries[0]?.sha !== target) throw new Error('History head does not match the build SHA');
  if (kind === 'preview' && (entries.length < 2 || entries[0].pr === undefined)) {
    throw new Error('Preview history needs a provisional PR and a base entry');
  }
  if (entries.at(-1)?.version !== '0.0.0' || entries.at(-1)?.pr !== undefined) {
    throw new Error('History does not end with the version root');
  }
  return { entries };
}

function regularBytes(path: string): Buffer {
  if (!lstatSync(path).isFile()) throw new Error('Expected a regular file in the release');
  return readFileSync(path);
}

function parseHistory(path: string): unknown {
  if (lstatSync(path).size > maxHistoryBytes) throw new Error('Release history exceeds the API response limit');
  try {
    return JSON.parse(decoder.decode(regularBytes(path)));
  } catch {
    throw new Error('Release history is not a UTF-8 JSON file');
  }
}

function snapshotJson(snapshot: Snapshot): string {
  return JSON.stringify(snapshot).replace(/[<>&\u2028\u2029]/g, (character) =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function script(json: string, kind: BuildKind): string {
  return `<script id="${stampId}" type="application/json" data-build-kind="${kind}">${json}</script>\n`;
}

function closingBody(index: string): number {
  const end = bodyEnd.exec(index)?.index;
  if (end === undefined) throw new Error('Studio index has no closing body and HTML tags');
  return end;
}

function requireUnstamped(index: string): void {
  if (index.includes(stampId)) throw new Error('Studio index already contains a release history stamp');
}

function sha256(bytes: string | Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function runtimeDigest(binary: string, web: string, index: string): string {
  const manifest: [string, string][] = [['bin/emotiona-api', sha256(regularBytes(binary))]];
  function visit(path: string, relative: string): void {
    if (!lstatSync(path).isDirectory()) throw new Error('Expected a regular web directory');
    for (const name of readdirSync(path)) {
      if (relative === 'web' && name === '.vite') continue;
      const child = join(path, name);
      const shipped = `${relative}/${name}`;
      if (lstatSync(child).isDirectory()) visit(child, shipped);
      else manifest.push([shipped, sha256(shipped === 'web/index.html' ? index : regularBytes(child))]);
    }
  }
  visit(web, 'web');
  manifest.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  return sha256(JSON.stringify(manifest));
}

function isVersionState(value: unknown): value is VersionState {
  return value === 'off' || value === 'counted' || value === 'uncounted';
}

function escapedLine(text: string): string {
  // Encode punctuation as entities and keep the line in a text-only HTML block
  // so Markdown links, mentions and HTML from GitHub stay literal.
  return text.replace(/[^\p{L}\p{N} ]/gu, (character) => `&#${character.codePointAt(0)};`);
}

function summary(value: unknown, target: string, kind: BuildKind, state: VersionState): string {
  if (state === 'uncounted') return noVersion(value, target, kind);
  const history = historyFrom(value, target, kind);
  const head = history.entries[0]!;
  const title = kind === 'preview' ? 'Predicted version' : 'Release version';
  const lines = [head.summary, ...head.subjects.map((subject) => `  - ${subject}`)];
  return `## ${title} ${head.version}\n\n<pre>${lines.map(escapedLine).join('\n')}</pre>\n`;
}

// A preview history starts with the provisional entry. On main an uncounted commit is absent.
function noVersion(value: unknown, target: string, kind: BuildKind): string {
  const newest = object(value) && Array.isArray(value.entries) && object(value.entries[0]) ? value.entries[0].sha : undefined;
  const { entries } = historyFrom(value, kind === 'preview' ? target : String(newest), kind);
  if (kind === 'release' && entries.some(({ sha }) => sha === target)) {
    throw new Error('History gives a version to a commit that does not count');
  }
  const current = entries[kind === 'preview' ? 1 : 0]!;
  return `## No new version\n\nThis change does not affect the app. Emotiona stays at ${current.version}.\n`;
}

function run(args: string[]): void {
  const [command, ...parameters] = args;
  if (command === 'digest' && parameters.length === 2) {
    const [binary, web] = parameters;
    const index = decoder.decode(regularBytes(join(web, 'index.html')));
    requireUnstamped(index);
    console.log(runtimeDigest(binary, web, index));
    return;
  }

  const [historyPath, target, kind, last] = parameters;
  if (!['validate', 'summary', 'stamp', 'verify'].includes(command) ||
      parameters.length !== (command === 'validate' ? 3 : 4) || !isSha(target) || (kind !== 'preview' && kind !== 'release') ||
      (command === 'summary' && !isVersionState(last))) {
    throw new Error('Usage: stamp.ts validate <history.json> <sha> <preview|release>, stamp.ts summary <history.json> <sha> <preview|release> <off|counted|uncounted>, stamp.ts <stamp|verify> <history.json> <sha> <preview|release> <release directory>, or stamp.ts digest <binary> <web directory>');
  }
  if (command === 'summary') {
    process.stdout.write(summary(parseHistory(historyPath), target, kind, last));
    return;
  }
  const history = historyFrom(parseHistory(historyPath), target, kind);
  if (command === 'validate') return;
  const dir = last;

  if (!regularBytes(join(dir, 'release.txt')).equals(Buffer.from(`${target}\n`))) {
    throw new Error('release.txt does not match the build SHA');
  }
  const web = join(dir, 'web');
  const binary = join(dir, 'bin', 'emotiona-api');
  const indexPath = join(web, 'index.html');
  const vite = join(web, '.vite');
  const snapshotPath = join(vite, 'release-history.json');
  const index = decoder.decode(regularBytes(indexPath));
  requireUnstamped(decoder.decode(regularBytes(join(web, 'sign-in.html'))));
  requireUnstamped(decoder.decode(regularBytes(join(web, 'verify.html'))));
  if (command === 'stamp') {
    requireUnstamped(index);
    const end = closingBody(index);
    const json = snapshotJson({ runtimeDigest: runtimeDigest(binary, web, index), ...history });
    if (Buffer.byteLength(json) > maxHistoryBytes) throw new Error('Release history exceeds the API response limit');
    mkdirSync(vite, { recursive: true });
    if (!lstatSync(vite).isDirectory()) throw new Error('Expected a regular .vite directory');
    writeFileSync(snapshotPath, json, { flag: 'wx' });
    writeFileSync(indexPath, index.slice(0, end) + script(json, kind) + index.slice(end));
    return;
  }

  if (!lstatSync(vite).isDirectory()) throw new Error('Expected a regular .vite directory');
  const snapshot = parseHistory(snapshotPath);
  if (!object(snapshot) || typeof snapshot.runtimeDigest !== 'string' || !/^[a-f0-9]{64}$/.test(snapshot.runtimeDigest)) {
    throw new Error('Invalid packaged runtime digest');
  }
  const expectedJson = snapshotJson({ runtimeDigest: snapshot.runtimeDigest, ...history });
  if (!regularBytes(snapshotPath).equals(Buffer.from(expectedJson))) {
    throw new Error('Private release history does not match the generated history');
  }
  const stamp = script(expectedJson, kind);
  const end = closingBody(index);
  const start = end - stamp.length;
  if (start < 0 || index.slice(start, end) !== stamp) throw new Error('Studio history stamp does not match the private snapshot and build kind');
  const original = index.slice(0, start) + index.slice(end);
  requireUnstamped(original);
  if (runtimeDigest(binary, web, original) !== snapshot.runtimeDigest) throw new Error('Packaged runtime digest does not match the shipped files');
}

try {
  run(process.argv.slice(2));
} catch (error) {
  console.error(`Release package: ${error instanceof Error ? error.message : 'Unexpected failure'}`);
  process.exitCode = 1;
}
