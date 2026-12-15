import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { github, isPr, isSha, MetadataLag, retry, type MergedPull, type Wait } from './history-github.ts';

const rootSha = 'df01c60a851f1d7dfe1898c0db484e25236be76c';
const defaultRepository = 'octadecimal/emotiona';
const historicalPrs = new Map([
  ['74f783d37b555cb3034e1a385a5ef70022eaad77', 1],
  ['971d0faca70eb05560ce7ea3a7ea8cf3dab1d957', 2],
]);

type Rebase = { first: string; last: string; pr: number };
type Reviewed = { direct?: readonly string[]; rebases?: readonly Rebase[] };

// Exceptional landings require a source review. Pin them here to a repository and exact SHAs.
const reviewedHistory = new Map<string, Reviewed>();

type Preview = { pr: number; head: string };
type Options = {
  cwd?: string;
  root?: string;
  repository?: string;
  token?: string;
  request?: typeof fetch;
  wait?: Wait;
  reviewed?: Reviewed;
  preview?: Preview;
};
type Commit = { sha: string; parents: string[]; date: string; subject: string; body: string };
type Entry = { sha: string; version: string; date: string; summary: string; pr?: number; subjects: string[] };
type Integration = { landed: Commit; range: Commit[]; rebase?: Rebase };
type Bump = 'major' | 'minor' | 'patch';

function git(cwd: string, ...args: string[]): string {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, GIT_NO_REPLACE_OBJECTS: '1' },
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    throw new Error(`Git could not read ${args.join(' ')}`);
  }
}

function gitLog(cwd: string, ...args: string[]): Commit[] {
  // Git's %s joins the whole first paragraph, potentially including private text.
  const output = git(cwd, 'log', '-z', '--format=%H%x00%P%x00%cs%x00%B', ...args);
  const fields = output.split('\0');
  if (fields.pop() !== '' || fields.length % 4 !== 0) throw new Error('Invalid Git log records');
  const result: Commit[] = [];
  for (let index = 0; index < fields.length; index += 4) {
    const [sha, parentField, date, message] = fields.slice(index, index + 4);
    const parents = parentField ? parentField.split(' ') : [];
    if (!isSha(sha) || !parents.every(isSha) || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        message === undefined) {
      throw new Error(`Invalid Git log record at ${sha ?? 'unknown SHA'}`);
    }
    const subject = message.split(/[\r\n]/, 1)[0]?.trimEnd() ?? '';
    const separator = /\r?\n[ \t]*\r?\n/.exec(message);
    const body = separator ? message.slice(separator.index + separator[0].length) : '';
    result.push({ sha, parents, date, subject, body });
  }
  return result;
}

function bumpFor({ subject, body }: Commit): Bump {
  const conventional = /^([a-z][a-z0-9-]*)(?:\([^)]+\))?(!)?: \S/i.exec(subject);
  const lastParagraph = body.trimEnd().split(/\r?\n[ \t]*\r?\n/).at(-1) ?? '';
  const footer = /^(?:BREAKING CHANGE|[a-zA-Z0-9-]+)(?:: | #)\S/.test(lastParagraph);
  if (conventional?.[2] || (footer && /^BREAKING(?: |-)CHANGE: \S/m.test(lastParagraph))) return 'major';
  return conventional?.[1]?.toLowerCase() === 'feat' ? 'minor' : 'patch';
}

function nextVersion([major, minor, patch]: Version, commits: readonly Commit[]): Version {
  const bumps = commits.map(bumpFor);
  if (bumps.includes('major')) return [major + 1, 0, 0];
  if (bumps.includes('minor')) return [major, minor + 1, 0];
  return [major, minor, patch + 1];
}

type Version = [major: number, minor: number, patch: number];

function integrationUnits(ancestry: Commit[], rules: Reviewed): Integration[] {
  const ranges = new Map<string, Rebase>();
  const indices = new Map(ancestry.map(({ sha }, index) => [sha, index]));
  for (const rebase of rules.rebases ?? []) {
    const { first, last, pr } = rebase;
    if (!isSha(first) || !isSha(last) || !isPr(pr)) throw new Error('Invalid reviewed rebase mapping');
    const start = indices.get(first);
    const end = indices.get(last);
    if (start === undefined && end === undefined) continue;
    if (start === undefined || end === undefined || start === 0 || end <= start) {
      throw new Error(`Incomplete reviewed rebase #${pr} from ${first} through ${last}`);
    }
    for (const commit of ancestry.slice(start, end + 1)) {
      if (commit.parents.length !== 1 || ranges.has(commit.sha) || rules.direct?.includes(commit.sha)) {
        throw new Error(`Invalid or overlapping reviewed rebase #${pr} at ${commit.sha}`);
      }
      ranges.set(commit.sha, rebase);
    }
  }
  return ancestry.slice(1).flatMap((landed, offset) => {
    const rebase = ranges.get(landed.sha);
    if (!rebase) return [{ landed, range: [landed] }];
    if (rebase.last !== landed.sha) return [];
    return [{ landed, rebase, range: ancestry.slice(indices.get(rebase.first), offset + 2) }];
  });
}

function subjectPr(commit: Commit): number | undefined {
  const match = commit.parents.length > 1
    ? /^Merge pull request #(\d+)(?: |$)/.exec(commit.subject)
    : / \(#(\d+)\)$/.exec(commit.subject);
  if (!match) return undefined;
  const number = Number(match[1]);
  if (!isPr(number)) throw new Error(`Invalid PR number in integration ${commit.sha}`);
  return number;
}

function stripSuffix(text: string, pr: number): string {
  const suffix = ` (#${pr})`;
  return text.endsWith(suffix) ? text.slice(0, -suffix.length) : text;
}

function reconcile(
  merged: MergedPull[],
  units: Integration[],
  direct: ReadonlySet<string>,
  known: ReadonlyMap<string, number>,
  root: string,
  preview?: Preview,
  target?: string,
): Map<string, MergedPull> {
  const bySha = new Map<string, MergedPull>();
  const byPr = new Map<number, string>();
  for (const pull of merged) {
    const duplicatePr = byPr.get(pull.pr);
    if (duplicatePr) throw new Error(`Duplicate mapping for #${pull.pr} at ${duplicatePr} and ${pull.sha}`);
    const duplicateSha = bySha.get(pull.sha);
    if (duplicateSha) throw new Error(`Ambiguous PR mapping at ${pull.sha}: #${duplicateSha.pr} and #${pull.pr}`);
    bySha.set(pull.sha, pull);
    byPr.set(pull.pr, pull.sha);
  }
  if (bySha.has(root)) throw new Error(`Unexpected merged PR at release root ${root}`);
  if (preview && (byPr.has(preview.pr) || (target && bySha.has(target)))) {
    throw new Error(`Preview #${preview.pr} at ${target} overlaps merged PR history`);
  }
  for (const { landed, range, rebase } of units) {
    const { sha } = landed;
    const pull = bySha.get(sha);
    if (direct.has(sha)) {
      if (pull) throw new Error(`Reviewed direct commit ${sha} is mapped to #${pull.pr}`);
      continue;
    }
    for (const commit of range.slice(0, -1)) {
      const other = bySha.get(commit.sha);
      if (other) throw new Error(`Reviewed rebase #${rebase?.pr} overlaps #${other.pr} at ${commit.sha}`);
    }
    const header = rebase ? undefined : subjectPr(landed);
    const expected = known.get(sha) ?? rebase?.pr ?? header;
    if (!pull) {
      throw new MetadataLag(`Missing merged PR mapping for ${sha}${expected === undefined ? '' : ` (#${expected})`}`);
    }
    for (const pin of [expected, header]) {
      if (pin !== undefined && pull.pr !== pin) {
        throw new MetadataLag(`GitHub mapped ${sha} to #${pull.pr}, expected #${pin}`);
      }
    }
  }
  return bySha;
}

function introduced(cwd: string, commit: Commit): Commit[] {
  return gitLog(cwd, '--no-merges', '--topo-order', '--reverse', commit.sha, `^${commit.parents[0]}`);
}

export async function generateHistory(target: string, options: Options = {}): Promise<{ entries: Entry[] }> {
  if (!isSha(target)) throw new Error('Expected a full integration SHA (40 lowercase hexadecimal digits)');
  const cwd = options.cwd ?? process.cwd();
  const root = options.root ?? rootSha;
  const repository = (options.repository ?? process.env.GITHUB_REPOSITORY ?? defaultRepository).toLowerCase();
  const reviewed = options.reviewed ?? reviewedHistory.get(repository) ?? {};
  const direct = new Set(reviewed.direct ?? []);
  if (!Array.from(direct).every(isSha)) throw new Error('Invalid reviewed direct SHA');
  if (git(cwd, 'rev-parse', '--is-shallow-repository').trim() !== 'false') throw new Error('Release history requires a non-shallow Git checkout');
  const ancestry = gitLog(cwd, '--first-parent', '--reverse', target, '--');
  const initial = ancestry[0];
  const tip = ancestry.at(-1);
  if (!initial || initial.sha !== root || initial.parents.length !== 0 || !tip || tip.sha !== target) {
    throw new Error(`Target ${target} does not descend from release root ${root} on its first parent`);
  }
  const { preview, wait } = options;
  if (preview && (!isPr(preview.pr) || !isSha(preview.head) || tip.parents.length !== 2 || tip.parents[1] !== preview.head)) {
    throw new Error(`Test merge ${target} does not have the full pinned PR head SHA ${preview.head} as its second parent`);
  }
  const remote = github(repository, options.token ?? process.env.GITHUB_TOKEN, options.request);
  const prefix = new Set(ancestry.map(({ sha }) => sha));
  const units = integrationUnits(preview ? ancestry.slice(0, -1) : ancestry, reviewed);
  const known = repository === defaultRepository ? historicalPrs : new Map<string, number>();
  const mappings = target === root ? new Map<string, MergedPull>() : await retry(async () =>
    reconcile(await remote.merged(prefix, `merged PRs through ${target}`), units, direct, known, root, preview, target), wait,
  );

  let version: Version = [0, 0, 0];
  const entries: Entry[] = [{
    sha: root, version: version.join('.'), date: initial.date, summary: initial.subject, subjects: [initial.subject],
  }];
  for (const { landed, range, rebase } of units) {
    const { sha, date, subject, parents } = landed;
    const pull = mappings.get(sha);
    const merge = parents.length > 1;
    version = nextVersion(version, merge ? introduced(cwd, landed) : range);
    if (!pull) {
      entries.push({ sha, version: version.join('.'), date, summary: subject, subjects: [subject] });
      continue;
    }
    const { pr } = pull;
    let useInitial = true;
    const originals = await retry(async () => {
      try {
        return await remote.originals(pull, useInitial);
      } finally {
        useInitial = false;
      }
    }, wait);
    const subjects = originals.filter(({ merge: isMerge }) => !isMerge).map(({ subject: original }) => original);
    if (rebase && range.length !== subjects.length) {
      throw new Error(`Reviewed rebase #${pr} at ${sha} has ${range.length} landed commits and ${subjects.length} original non-merge commits`);
    }
    const summary = merge || rebase ? await retry(() => remote.titleAtMerge(pull), wait) : subject;
    entries.push({ sha, version: version.join('.'), date, summary: stripSuffix(summary, pr), pr, subjects });
  }

  if (preview) {
    const { pr, head } = preview;
    const changes = introduced(cwd, tip);
    const subjects = await retry(async () => {
      const { title, originals } = await remote.preview(pr, head);
      const displayed = originals.filter(({ merge }) => !merge);
      const landed = new Set(changes.map(({ sha }) => sha));
      if (landed.size !== displayed.length || displayed.some(({ sha }) => !landed.has(sha))) {
        throw new MetadataLag(`GitHub commit list for preview #${pr} disagrees with ${target} and pinned head ${head}`);
      }
      return { title, subjects: displayed.map(({ subject }) => subject) };
    }, wait);
    version = nextVersion(version, changes);
    entries.push({ sha: target, version: version.join('.'), date: tip.date, summary: stripSuffix(subjects.title, pr), pr, subjects: subjects.subjects });
  }
  for (const entry of entries) {
    const publicText = (text: string) => {
      if (!text.trim() || /[\r\n]/.test(text)) {
        throw new Error(`Invalid release subject at ${entry.sha}${entry.pr ? ` (#${entry.pr})` : ''}`);
      }
      return text.replace(/(?<![\w.%+-])[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi, '[email]');
    };
    entry.summary = publicText(entry.summary);
    entry.subjects = entry.subjects.map(publicText);
  }
  return { entries: entries.reverse() };
}

async function run(args: string[]) {
  const [target, prFlag, prText, headFlag, head] = args;
  if (!target || (args.length !== 1 && (args.length !== 5 || prFlag !== '--pr' || headFlag !== '--head' ||
      !prText || !/^[1-9]\d*$/.test(prText) || !isPr(Number(prText)) || !isSha(head)))) {
    throw new Error('Usage: node scripts/release/history.ts <integration-sha> [--pr <number> --head <full-head-sha>]');
  }
  const options = head === undefined ? {} : { preview: { pr: Number(prText), head } };
  const history = await generateHistory(target, options);
  process.stdout.write(`${JSON.stringify(history)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await run(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`Release history: ${error instanceof Error ? error.message : 'Unexpected failure'}\n`);
    process.exitCode = 1;
  }
}
