import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

// Starting a process takes seconds on a busy machine, and these tests start several.
const limit = { timeout: 60_000 };

let folder = "";
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "mechanaria-command-"));
});
afterEach(() => rmSync(folder, { recursive: true }));

const run = (...given: string[]) =>
  spawnSync(
    process.execPath,
    [join(import.meta.dirname, "command.ts"), ...given],
    { encoding: "utf8" },
  );
const expected = readFileSync(
  join(import.meta.dirname, "expected-output.txt"),
  "utf8",
).replaceAll("\r\n", "\n");

it(
  "prints the same with and without a folder, and leaves one file in it",
  limit,
  () => {
    const without = run();
    expect([without.stderr, without.stdout]).toEqual(["", expected]);

    const given = join(folder, "new", "folder");
    const within = run(given);
    expect([within.stderr, within.stdout]).toEqual(["", expected]);
    expect(readdirSync(given)).toEqual(["scripted-round.ndjson"]);
  },
);

it("does not touch a journal that is there already", limit, () => {
  const path = join(folder, "scripted-round.ndjson");
  writeFileSync(path, "mine");
  const { status, stderr } = run(folder);
  expect([status, stderr.includes("there already")]).toEqual([1, true]);
  expect(readFileSync(path, "utf8")).toBe("mine");
});
