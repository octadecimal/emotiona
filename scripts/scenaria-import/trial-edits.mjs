// Trial: the smallest hand edits that let an imported tree install, compile and run its unit tests.
// Slice 2 makes these properly. Use from the repository's root, on a checkout of an import:
// trial-edits.mjs <old Scenaria checkout>
import { readFileSync, writeFileSync } from 'node:fs';

const edit = (path, change) => {
  const before = readFileSync(path, 'utf8');
  const after = change(before);
  if (after === before) throw new Error(`Nothing to change in ${path}`);
  writeFileSync(path, after);
};
const swap = (text, from, to) => {
  if (!text.includes(from)) throw new Error(`Missing ${from}`);
  return text.replace(from, to);
};
const app = 'apps/scenaria';
const [source] = process.argv.slice(2);

edit(`${app}/tsconfig.json`, text => swap(swap(text, '"rootDir": "."', '"rootDir": "../.."'),
  '"include": ["apps", "libs", "tests", "playwright.config.ts"]',
  '"include": ["api", "hosted", "studio", "worker", "tests", "playwright.config.ts", "../../libs/scenaria"]'));
edit(`${app}/tsconfig.build.json`, text => swap(text, '"exclude": ["apps/editor", "libs/testing", "**/tests", "**/*.test.ts", "playwright.config.ts"]',
  '"exclude": ["**/node_modules", "studio", "tests", "**/*.test.ts", "playwright.config.ts", "../../libs/scenaria/node_modules", "../../libs/scenaria/testing", "../../libs/scenaria/**/tests", "../../libs/scenaria/**/*.test.ts"]'));
edit(`${app}/package.json`, text => {
  const manifest = JSON.parse(text);
  const { scripts } = manifest;
  scripts.test = 'node --test "**/*.test.{ts,mjs}" "../../libs/scenaria/**/*.test.ts"';
  scripts.build = scripts.build.replace('apps/editor --outDir ../../dist/harness', 'studio --outDir ../dist/harness');
  scripts.preview = scripts.preview.replace('apps/editor --outDir ../../dist/harness', 'studio --outDir ../dist/harness');
  return `${JSON.stringify(manifest, null, 2)}\n`;
});
const { dependencies, devDependencies } = JSON.parse(readFileSync(`${app}/package.json`, 'utf8'));
const pick = (from, names) => Object.fromEntries(names.map(name => [name, from[name]]));
writeFileSync('libs/scenaria/package.json', `${JSON.stringify({
  name: 'scenaria-libs', private: true, type: 'module',
  dependencies: pick(dependencies, ['pixi.js', 'react', 'sharp', 'ws', 'zod']),
  // The compiler looks for types from the folder of the file that imports them.
  devDependencies: pick(devDependencies, ['@types/react', '@types/ws']),
}, null, 2)}\n`);
edit('pnpm-workspace.yaml', text => {
  const listed = text.replace(/^ {2}- apps\/site\r?$/m, '  - apps/site\n  - apps/scenaria\n  - libs/scenaria');
  // Without these, pnpm gives the other products' Vite the `tsx` that Scenaria brings, an optional peer.
  const others = [...new Set(readFileSync('pnpm-lock.yaml', 'utf8').match(/(?<=^ {2})vite@[\d.]+(?=:)/gm))];
  return listed.replace(/^overrides:\r?$/m, `overrides:\n${others.map(vite => `  '${vite}>tsx': '-'`).join('\n')}`);
});
// The old planning index has one row for each plan. Here they go below the last table.
const rows = readFileSync(`${source}/docs/plans.md`, 'utf8').match(/^\| \[.*\]\(plans\/.*$/gm);
edit('docs/plans.md', text => `${text.trimEnd()}\n\n| Document | Read when |\n| --- | --- |\n${rows.join('\n')}\n`);
