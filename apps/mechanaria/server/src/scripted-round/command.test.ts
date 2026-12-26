import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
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

const command = join(import.meta.dirname, "command.ts");
const run = (...given: string[]) =>
  spawnSync(process.execPath, [command, ...given], {
    encoding: "utf8",
    cwd: folder,
  });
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

it(
  "takes an empty folder name as none, and leaves nothing behind",
  limit,
  () => {
    const { stderr, stdout } = run("");
    expect([stderr, stdout]).toEqual(["", expected]);
    expect(readdirSync(folder)).toEqual([]);
  },
);

it("lets one of two at once have a folder", limit, async () => {
  const both = await Promise.all(
    [1, 2].map(async () => {
      const child = spawn(process.execPath, [command, folder]);
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (text) => (stdout += String(text)));
      child.stderr.on("data", (text) => (stderr += String(text)));
      await once(child, "close");
      return { stdout, stderr };
    }),
  );
  const [won, lost] = both.sort((a, b) => b.stdout.length - a.stdout.length);
  expect(won).toEqual({ stdout: expected, stderr: "" });
  expect(lost?.stdout).toBe("");
  expect(lost?.stderr).toContain("there already");
});
