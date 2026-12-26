import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import type { Browser } from "@playwright/test";
import { createTestAccounts } from "../test-accounts.ts";
import {
  buildWeb,
  checkOut,
  git,
  resolveCommit,
  serverBinaries,
} from "./build.ts";
import type { Checkout } from "./build.ts";
import { accountNames, capture } from "./capture.ts";
import { parseCompareArgs } from "./options.ts";
import { writeReport } from "./report.ts";
import { screens, shotsOf } from "./screens.ts";
import { startServer } from "./server.ts";
import type { Server } from "./server.ts";
import {
  exitCode,
  judge,
  pictureFile,
  shotName,
  summarize,
} from "./verdict.ts";
import type { Side } from "./verdict.ts";

const repoRoot = fileURLToPath(new URL("../../../../../", import.meta.url));
// Ignored by Git, and outside the folders that format, lint and Nx inputs read.
const outputRoot = join(repoRoot, ".preview", "compare");
const workers = 3;
// Chromium otherwise repaints only parts of a page, on several threads, which
// can leave a gradient a shade off from one run to the next.
const steadyRaster = [
  "--disable-gpu",
  "--disable-partial-raster",
  "--disable-skia-runtime-opts",
  "--num-raster-threads=1",
  "--force-color-profile=srgb",
];
const sides = ["base", "head"] as const;

interface Run {
  readonly base: string;
  readonly head: string;
  readonly only: readonly string[] | undefined;
  readonly failures: readonly (readonly [string, string])[];
}

const seconds = (since: number) => ((Date.now() - since) / 1000).toFixed(1);

async function timed<T>(part: string, work: () => T | Promise<T>): Promise<T> {
  const started = Date.now();
  const result = await work();
  console.log(`${part}: ${seconds(started)}s`);
  return result;
}

const chosen = (only: readonly string[] | undefined) =>
  only ? screens.filter(({ name }) => only.includes(name)) : screens;

/** Judges the pictures in `folder`, prints the verdict and sets the exit code. */
async function verdict(browser: Browser, folder: string, record: Run) {
  const results = await judge(
    folder,
    shotsOf(chosen(record.only)).map(({ screen, width }) => ({
      screen,
      width,
    })),
    new Map(record.failures),
  );
  await writeReport(browser, folder, results);
  console.log(`\nbase ${record.base}\nhead ${record.head}`);
  console.log(`Pictures and report: ${folder}`);
  for (const line of summarize(results, record.only)) console.log(line);
  process.exitCode = exitCode(results, record.only !== undefined);
}

function readRun(text: string): Run {
  const value: unknown = JSON.parse(text);
  const isText = (entry: unknown): entry is string => typeof entry === "string";
  if (
    typeof value !== "object" ||
    value === null ||
    !("base" in value && isText(value.base)) ||
    !("head" in value && isText(value.head)) ||
    !("failures" in value && Array.isArray(value.failures))
  )
    throw new Error("run.json is not a record of a run");
  const failures = value.failures.map((failure: unknown) => {
    if (!Array.isArray(failure) || !failure.every(isText))
      throw new Error("run.json has an unreadable failure");
    const [name = "", reason = ""] = failure;
    return [name, reason] as const;
  });
  let only: string[] | undefined;
  if ("only" in value) {
    if (!Array.isArray(value.only) || !value.only.every(isText))
      throw new Error("run.json has an unreadable list of screens");
    only = value.only;
  }
  return { base: value.base, head: value.head, only, failures };
}

async function captureAll(
  browser: Browser,
  folder: string,
  scratch: string,
  checkouts: Record<Side, Checkout>,
  only: readonly string[] | undefined,
) {
  const binaries = await timed("Server binaries", () =>
    serverBinaries(checkouts.base, checkouts.head, scratch),
  );
  for (const side of sides) {
    const seed = join(scratch, `${side}-accounts`);
    await mkdir(seed);
    createTestAccounts(binaries[side], seed, [
      ["create-root", accountNames.root],
      ["create-member", accountNames.member],
    ]);
    await mkdir(join(folder, side));
  }
  const failures: [string, string][] = [];
  const queue = shotsOf(chosen(only));
  const work = async () => {
    for (let shot = queue.shift(); shot; shot = queue.shift()) {
      const name = shotName(shot);
      const started = Date.now();
      for (const side of sides) {
        let server: Server | undefined;
        try {
          // A fresh store for every picture, so no screen sees another's work.
          const data = join(scratch, `${side}-${name}`);
          await cp(join(scratch, `${side}-accounts`), data, {
            recursive: true,
          });
          server = await startServer(
            binaries[side],
            data,
            join(scratch, `${side}-web`),
          );
          const clipped = await capture(
            browser,
            server.url,
            shot.entry,
            shot.width,
            join(folder, pictureFile(side, shot)),
          );
          if (clipped > 1)
            console.log(`note: ${side} ${name} still hides ${clipped}px`);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          failures.push([name, `${side}: ${reason}`]);
          console.log(`failed: ${side} ${name}: ${reason}`);
          // The shot has failed; its first reason is the one reported.
          break;
        } finally {
          await server?.stop();
        }
      }
      console.log(`${name}: ${seconds(started)}s`);
    }
  };
  await Promise.all(Array.from({ length: workers }, work));
  return failures;
}

async function main() {
  const options = parseCompareArgs(
    process.argv.slice(2),
    screens.map(({ name }) => name),
  );
  const started = Date.now();
  if (options.kind === "recheck") {
    const folder = resolve(repoRoot, options.folder);
    const record = readRun(await readFile(join(folder, "run.json"), "utf8"));
    console.log(
      "Judging the saved pictures of an earlier run. Nothing is built.",
    );
    const browser = await chromium.launch({ args: steadyRaster });
    try {
      await verdict(browser, folder, record);
    } finally {
      await browser.close();
    }
    return;
  }
  const commits = {
    base: resolveCommit(repoRoot, options.base),
    head: resolveCommit(repoRoot, options.head),
  };
  if (git(repoRoot, "status", "--porcelain"))
    console.log("note: uncommitted changes are not compared, only commits.");
  await mkdir(outputRoot, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/gu, "-");
  const folder = await mkdtemp(join(outputRoot, `${stamp}-`));
  // Everything that is removed afterwards is created inside this folder.
  const scratch = await mkdtemp(join(tmpdir(), "cmp-"));
  try {
    const checkouts = await timed("Checkouts", () => ({
      base: checkOut(repoRoot, "base", commits.base, join(scratch, "base")),
      head: checkOut(repoRoot, "head", commits.head, join(scratch, "head")),
    }));
    for (const side of sides)
      await timed(`Web build of ${side}`, () =>
        buildWeb(checkouts[side], join(scratch, `${side}-web`)),
      );
    const browser = await chromium.launch({ args: steadyRaster });
    try {
      const failures = await timed("Screens", () =>
        captureAll(browser, folder, scratch, checkouts, options.only),
      );
      const record: Run = { ...commits, only: options.only, failures };
      await writeFile(join(folder, "run.json"), JSON.stringify(record));
      await verdict(browser, folder, record);
    } finally {
      await browser.close();
    }
  } finally {
    // Windows holds files for a moment after a program exits.
    await rm(scratch, {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 250,
    });
    console.log(`Total: ${seconds(started)}s`);
  }
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
});
