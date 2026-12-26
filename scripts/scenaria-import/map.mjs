// Where each of Scenaria's files goes in this repository, and how the text in it changes.
import { posix } from 'node:path';

// Scenaria's commands and tests run in this folder.
export const HOME = 'apps/scenaria';

// The first rule that matches wins. `null` marks a file that a person merges by hand.
const RULES = [
  [/^(\.github\/.*|\.gitignore|package-lock\.json|docs\/plans\.md)$/, null],
  [/^apps\/editor\/(.+)$/, 'apps/scenaria/studio/$1'],
  [/^apps\/(api|worker|hosted)\/(.+)$/, 'apps/scenaria/$1/$2'],
  // These import the worker, so they belong to the app and not to the libraries.
  [/^libs\/provider\/tests\/((?:concept|layers|redesign|reel-area)\.test\.ts)$/, 'apps/scenaria/tests/provider/$1'],
  [/^libs\/([^/]+\/.+)$/, 'libs/scenaria/$1'],
  [/^(tests|tools)\/(.+)$/, 'apps/scenaria/$1/$2'],
  [/^docs\/plans\/([^/]+\.md|mockups\/.+)$/, 'docs/plans/$1'],
  [/^docs\/(design\/.+|journey-verification\.md)$/, 'docs/scenaria/$1'],
  [/^(package\.json|tsconfig[^/]*\.json|playwright\.config\.ts|README\.md|AGENTS\.md)$/, 'apps/scenaria/$1'],
];

const BACK = [
  [/^apps\/scenaria\/studio\/(.+)$/, 'apps/editor/$1'],
  [/^apps\/scenaria\/(api|worker|hosted)\/(.+)$/, 'apps/$1/$2'],
  [/^apps\/scenaria\/tests\/provider\/((?:concept|layers|redesign|reel-area)\.test\.ts)$/, 'libs/provider/tests/$1'],
  [/^apps\/scenaria\/((?:tests|tools)\/.+)$/, '$1'],
  [/^libs\/scenaria\/(.+)$/, 'libs/$1'],
  [/^docs\/scenaria\/(.+)$/, 'docs/$1'],
  [/^apps\/scenaria\/([^/]+)$/, '$1'],
];

/** The new path, `null` for a file merged by hand, or `undefined` when no rule covers it. */
export function toNew(path) {
  for (const [from, to] of RULES) if (from.test(path)) return to === null ? null : path.replace(from, to);
  return undefined;
}

/** The old path of a file in the new layout. Any other path comes back unchanged. */
export function toOld(path) {
  for (const [from, to] of BACK) if (from.test(path)) return path.replace(from, to);
  return path;
}

// The folders that move as a whole. `apps/editor/` and `libs/` are named here because text
// mentions them without a file.
const FOLDERS = [
  [/^apps\/editor(\/.+)?$/, 'apps/scenaria/studio$1'], [/^apps(\/.+)?$/, 'apps/scenaria$1'],
  [/^libs(\/.+)?$/, 'libs/scenaria$1'], [/^(tests|tools)(\/.+)?$/, 'apps/scenaria/$1$2'],
  [/^docs\/plans(\/.+)?$/, 'docs/plans$1'], [/^docs\/design$/, 'docs/scenaria/design'],
];
const folderToNew = path => { for (const [from, to] of FOLDERS) if (from.test(path)) return path.replace(from, (...m) => to.replace(/\$(\d)/g, (_, i) => m[i] ?? '')); };

const TEXT = /\.(ts|tsx|mjs|js|json|css|html|svg|md|sh|py|yml|service|socket|conf|nft|webmanifest)$/;
const AS_IS = /(\.(png|jpe?g|gif|webp|avif|woff2?|sqlite(-wal)?)|(^|\/)\.gitattributes)$|^tests\/fixtures\/.*\/[^/.]+$/;
/** True for a file with paths to rewrite, false for one that is copied, `undefined` for an unknown kind. */
export const isText = path => (TEXT.test(path) ? true : AS_IS.test(path) ? false : undefined);

// The live service files and the server's receiver start or require these two compiled files.
// Packaging keeps a small entry file at each path, so these mentions stay as they are.
const ENTRIES = /^dist\/node\/apps\/(hosted\/dev|worker)\/server\.js$/;
const keepsEntries = path => path.startsWith('apps/hosted/dev/') || path === 'apps/hosted/release/activate.py';

/** Rewrites one file. `files` and `folders` are the paths that exist in the source commit. */
export function rewrite(path, text, { files, folders }) {
  const oldFolder = posix.dirname(path);
  const newFolder = posix.dirname(toNew(path));

  const target = old => {
    if (old === 'docs/plans.md') return old; // Merged by hand, into the file of the same name.
    if (files.has(old)) return toNew(old) ?? undefined;
    if (folders.has(old)) return folderToNew(old);
    if (old.startsWith('dist/node/')) return `${HOME}/dist/node/${compiled(old.slice('dist/node/'.length))}`;
    return old === 'dist' || old.startsWith('dist/') ? `${HOME}/${old}` : undefined;
  };
  // A reference relative to the file that holds it.
  const relative = reference => {
    const [, body, tail] = /^([^#?]*)([^]*)$/.exec(reference);
    const to = target(posix.normalize(posix.join(oldFolder, body)).replace(/\/$/, ''));
    if (to === undefined) return reference;
    let next = posix.relative(newFolder, to) || '.';
    if (body.startsWith('.') && !next.startsWith('.')) next = `./${next}`;
    return next + (body.endsWith('/') ? '/' : '') + tail;
  };
  const distMention = mention => keepsEntries(path) && ENTRIES.test(mention)
    ? mention : `dist/node/${compiled(mention.slice('dist/node/'.length))}`;
  // A runbook step that starts an archived release from before the move keeps the old path.
  const dist = value => value.replace(/(?<!OLD_RELEASE>\/)dist\/node\/(?:apps|libs)\/(?!scenaria\/)[\w./-]*/g, distMention);

  if (path.endsWith('.md')) {
    const linked = text.replace(/(\]\(<?)([^)\s:#<>][^)\s:<>]*)(?=[)\s>])/g, (_, open, link) => open + relative(link));
    // Paths from the repository's root in code spans, as in a slice's Touches.
    // A heading keeps its text, because links use it.
    const spans = linked.replace(/^#+ .*$|`((?:apps|libs|tests|tools|docs)\/[^`\s]*)`/gm, (whole, mention) =>
      mention === undefined ? whole : `\`${fromRoot(mention, files, folders)}\``);
    // A command names its paths from the folder where it runs.
    return dist(spans.replace(/^#+ .*$|`(?:node|npm|npx|python3|bash|sh|env) [^`\n]*`/gm, command => command.startsWith('#') ? command
      : command.replace(/(?<=\s)((?:apps|libs|docs)\/[^\s`]*)/g, mention => {
        const moved = fromRoot(mention, files, folders);
        return moved === mention ? mention : posix.relative(HOME, moved);
      })));
  }
  if (path.endsWith('.json')) return path === 'package.json' || path.startsWith('tsconfig') ? text : dist(text);
  if (/\.(service|socket|conf|nft|py)$/.test(path)) return dist(text);
  let next = text.replace(/(['"`])(\.\.?\/[^'"`\n$]*)\1/g, (_, quote, reference) => quote + relative(reference) + quote);
  // Paths from the folder where the commands run. In a shell script, a variable may hold that folder.
  const quoted = path.endsWith('.sh') ? /(['"])((?:\$\w+\/|\$\{\w+\}\/|\.\/)?)((?:apps|libs|docs)\/[^'"\n ]*)\1/g : /(['"`])((?:\.\/)?)((?:apps|libs|docs)\/[^'"`\n$ ]*)\1/g;
  next = next.replace(quoted, (whole, quote, start, mention) => {
    const moved = fromRoot(mention, files, folders);
    if (moved === mention && !/^docs\/plans\//.test(mention)) return whole;
    const to = posix.relative(HOME, moved) || '.';
    return quote + (start === './' && to.startsWith('.') ? '' : start) + to + (moved.endsWith('/') ? '/' : '') + quote;
  });
  return dist(next);
}

/** Maps a path from the repository's root that may end in a glob. */
function fromRoot(mention, files, folders) {
  const stem = mention.split(/[*{<$]/)[0];
  const rest = mention.slice(stem.length);
  const clean = stem.replace(/\/$/, '');
  const slash = stem.endsWith('/') ? '/' : '';
  if (files.has(clean) && !slash) return (toNew(clean) ?? clean) + rest;
  // A path that no longer exists still says where such a file would be today. Anything else, such as
  // `apps/*` or a folder of another repository, is not Scenaria's.
  const [top, folder] = clean.split('/');
  const known = folder ? /^(tests|tools)$/.test(top) || /^apps\/(editor|api|worker|hosted)$/.test(`${top}/${folder}`) || folders.has(`${top}/${folder}`) : rest !== '*';
  if (!known) return mention;
  const moved = folders.has(clean) ? folderToNew(clean) : toNew(clean) ?? folderToNew(clean);
  return moved ? moved + slash + rest : mention;
}

/** Where a compiled file lands below `dist/node`. */
function compiled(path) {
  return path.replace(/^(apps|libs)\//, '$1/scenaria/');
}

/** Undoes the rewrites in one compiled file, so that it can be compared with the old build. */
export function compiledToOld(path, text) {
  const newFolder = posix.dirname(path);
  const oldFolder = posix.dirname(toOld(path));
  return text.replace(/(['"`])(\.\.?\/[^'"`\n$]*)\1/g, (whole, quote, reference) => {
    const to = posix.normalize(posix.join(newFolder, reference));
    // It leads out of Scenaria's folders, so it means something else than the same text did before.
    if (toOld(to) === to) return `${quote}outside: ${to}${quote}`;
    const old = posix.relative(oldFolder, toOld(to));
    return quote + (old.startsWith('.') ? old : `./${old}`) + quote;
  });
}
