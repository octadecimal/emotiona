import { activeLines, possibleLines } from "./lines-draft";
import type { DraftLine } from "./lines-draft";
import { orchardLines } from "./lines-starter";

const morePresetRows = [
  [0, 0, 1, 2, 2],
  [2, 2, 1, 0, 0],
  [1, 0, 1, 2, 1],
  [1, 2, 1, 0, 1],
  [0, 1, 0, 1, 0],
  [2, 1, 2, 1, 2],
  [0, 1, 1, 1, 0],
  [2, 1, 1, 1, 2],
  [1, 0, 0, 0, 1],
  [1, 2, 2, 2, 1],
  [0, 0, 1, 0, 0],
  [2, 2, 1, 2, 2],
  [0, 2, 0, 2, 0],
  [2, 0, 2, 0, 2],
  [0, 1, 2, 2, 2],
];

const allPaths = Array.from({ length: possibleLines }, (_, index) =>
  Array.from(index.toString(3).padStart(5, "0"), Number),
);

export function pathCoverage(lines: readonly DraftLine[]) {
  const enabled = activeLines(lines);
  return Array.from(
    { length: 15 },
    (_, cell) =>
      enabled.filter(({ rows }) => rows[cell % 5] === Math.floor(cell / 5))
        .length,
  );
}

export function newPathId(lines: readonly DraftLine[]) {
  const ids = new Set(lines.map(({ id }) => id));
  let number = 1;
  while (ids.has(`line-${number}`)) number++;
  return `line-${number}`;
}

export function unusedPath(lines: readonly DraftLine[]) {
  const used = new Set(lines.map(({ rows }) => rows.join("")));
  return allPaths.find((rows) => !used.has(rows.join("")));
}

export function pathPreset(count: 5 | 10 | 20): DraftLine[] {
  return [
    ...orchardLines.lines,
    ...morePresetRows.map((rows, index) => ({ id: `line-${index + 1}`, rows })),
  ].slice(0, count);
}

export function generatePaths(count: number): DraftLine[] {
  if (!Number.isInteger(count) || count < 1 || count > possibleLines)
    throw new Error(`Enter a whole number from 1 to ${possibleLines}.`);
  const lines = pathPreset(5).slice(0, count);
  const used = new Set(lines.map(({ rows }) => rows.join("")));
  const pool = allPaths.filter((rows) => !used.has(rows.join("")));
  const coverage = pathCoverage(lines);
  while (lines.length < count) {
    let bestScore = Infinity;
    let bestIndex = 0;
    pool.forEach((rows, index) => {
      const score = rows.reduce((sum, row, reel) => {
        const step = reel === 0 ? 0 : Math.abs(row - (rows[reel - 1] ?? row));
        return sum + 4 * (coverage[row * 5 + reel] ?? 0) + step;
      }, 0);
      if (score < bestScore) {
        bestIndex = index;
        bestScore = score;
      }
    });
    const [rows] = pool.splice(bestIndex, 1);
    if (!rows) throw new Error("There are no distinct paths left.");
    rows.forEach((row, reel) => {
      const cell = row * 5 + reel;
      coverage[cell] = (coverage[cell] ?? 0) + 1;
    });
    lines.push({ id: `line-${lines.length - 4}`, rows });
  }
  return lines;
}
