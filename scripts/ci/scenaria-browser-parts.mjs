import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scenariaBrowserShards } from './check.mjs';
import timings from './scenaria-browser-times.json' with { type: 'json' };

export function browserParts(inventory, count = scenariaBrowserShards, fileTimings = timings.files) {
  if (!Array.isArray(inventory) || inventory.length < count) throw new Error('Scenaria browser inventory cannot fill the shards');
  const parts = Array.from({ length: count }, () => ({ tests: [], seconds: 0 }));
  const ids = new Set();
  const files = new Map();
  for (const test of inventory) {
    if (!test?.id || ids.has(test.id) || !test.file?.startsWith('tests/browser/') ||
        !Array.isArray(test.titleParts) || !test.titleParts.length || !test.titleParts.every((part) => typeof part === 'string')) {
      throw new Error('Invalid or duplicate Scenaria browser inventory entry');
    }
    ids.add(test.id);
    const file = test.file.slice('tests/browser/'.length);
    // Use individual timings for tests that took at least 12 seconds, the
    // file's average for shorter or renamed tests, and a default for new files.
    const timing = Object.hasOwn(fileTimings, file) ? fileTimings[file] : undefined;
    const slower = timing?.slowerTests ?? {};
    const measured = Object.hasOwn(slower, test.title) ? slower[test.title] : undefined;
    const seconds = [measured, timing?.seconds].find((value) => Number.isFinite(value) && value > 0) ?? 6;
    const tests = files.get(file) ?? [];
    tests.push({
      id: test.id,
      selector: test.titleParts.join(' › '),
      wholeFile: test.titleParts.some((part) => /[>›\r\n\u2028\u2029]/u.test(part) || !part || part.trim() !== part),
      seconds,
    });
    files.set(file, tests);
  }
  const tests = [...files].flatMap(([file, entries]) => {
    // Playwright's test-list titles are prefix matches delimited by ›.
    // Select the whole file if a literal delimiter or a shared title prefix
    // prevents addressing a test independently.
    const selectors = new Set(entries.map((entry) => entry.selector));
    if (selectors.size !== entries.length || entries.some((entry) => entry.wholeFile ||
        entries.some((other) => other.selector.startsWith(entry.selector + ' › ')))) {
      return [{ key: `file:${file}`, selector: file, seconds: entries.reduce((sum, entry) => sum + entry.seconds, 0) }];
    }
    return entries.map((entry) => ({
      key: entry.id, selector: `${file} › ${entry.selector}`, seconds: entry.seconds,
    }));
  }).sort((a, b) => b.seconds - a.seconds || (a.key < b.key ? -1 : 1));
  if (tests.length < count) throw new Error('Scenaria browser selection cannot fill the shards');
  // The full tour playlist is already a shard-sized job. Keep other tests off
  // its runner, then assign the rest in descending order to the lightest shard.
  const dedicated = tests[0].seconds >= 240 && tests.length > count ? 1 : 0;
  if (dedicated) {
    const longest = tests.shift();
    parts[0].tests.push(longest.selector);
    parts[0].seconds = longest.seconds;
  }
  const shared = parts.slice(dedicated);
  for (const test of tests) {
    const lightest = shared.reduce((a, b) => a.seconds <= b.seconds ? a : b);
    lightest.tests.push(test.selector);
    lightest.seconds += test.seconds;
  }
  if (parts.some((part) => !part.tests.length)) throw new Error('Empty Scenaria browser shard');
  return parts.map(({ tests }) => tests);
}

if (import.meta.main) {
  const [inventory, directory] = process.argv.slice(2);
  const parts = browserParts(JSON.parse(readFileSync(inventory, 'utf8')));
  for (const [index, tests] of parts.entries()) {
    writeFileSync(join(directory, `scenaria-part-${index + 1}.txt`), tests.join('\n') + '\n');
  }
}
