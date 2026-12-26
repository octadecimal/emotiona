import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import {
  apiBinaryName,
  buildCargoE2eBinaries,
  computeCacheKey,
  isBinCacheDisabled,
  resolveOrBuildE2eBinaries,
} from "../bin-cache.ts";
import type { Side } from "./verdict.ts";

export interface Checkout {
  readonly side: Side;
  readonly commit: string;
  readonly root: string;
}

function run(command: string, args: string[], cwd: string, shell = false) {
  const line = [command, ...args].join(" ");
  // A shell takes one line. It is only for fixed words, never a path.
  const result = spawnSync(shell ? line : command, shell ? [] : args, {
    cwd,
    stdio: "inherit",
    shell,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${line} exited with ${result.status}`);
}

export function git(cwd: string, ...args: string[]): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

export const resolveCommit = (repoRoot: string, ref: string) =>
  git(repoRoot, "rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`);

/** Fails unless the checkout still is exactly the commit that was asked for. */
function verifyCheckout({ side, commit, root }: Checkout) {
  const head = git(root, "rev-parse", "HEAD");
  if (head !== commit)
    throw new Error(`The ${side} checkout is at ${head}, not ${commit}`);
  const changes = git(root, "status", "--porcelain");
  if (changes)
    throw new Error(
      `The ${side} checkout changed after ${commit}:\n${changes}`,
    );
}

/** A new clone of `commit` in `root`, which leaves the source repository alone. */
export function checkOut(
  repoRoot: string,
  side: Side,
  commit: string,
  root: string,
): Checkout {
  git(repoRoot, "clone", "--quiet", "--shared", "--no-checkout", ".", root);
  git(root, "checkout", "--quiet", "--detach", commit);
  const checkout = { side, commit, root };
  verifyCheckout(checkout);
  return checkout;
}

/** Installs what the commit locks and writes its Studio files to `webDir`. */
export function buildWeb(checkout: Checkout, webDir: string) {
  const studio = join(checkout.root, "apps", "emotiona", "studio");
  run(
    "corepack",
    [
      "pnpm",
      "install",
      "--frozen-lockfile",
      "--prefer-offline",
      "--reporter=silent",
      "--filter",
      "@emotiona/studio...",
    ],
    checkout.root,
    true,
  );
  run(
    process.execPath,
    [
      join(studio, "node_modules", "vite", "bin", "vite.js"),
      "build",
      "--logLevel",
      "warn",
      "--outDir",
      webDir,
      "--emptyOutDir",
    ],
    studio,
  );
  if (!existsSync(join(webDir, "index.html")))
    throw new Error(`The ${checkout.side} build wrote no index.html`);
  verifyCheckout(checkout);
}

/**
 * The server for each version. One binary serves both only when the browser
 * tests' cache key, a hash of the toolchain and every Rust input, is the same
 * for the two checkouts. A key that cannot be computed means two builds.
 */
export async function serverBinaries(
  base: Checkout,
  head: Checkout,
  folder: string,
): Promise<Record<Side, string>> {
  const uncached = isBinCacheDisabled(process.env);
  const binaryFor = async ({ side, root }: Checkout) => {
    const built = uncached
      ? await buildCargoE2eBinaries(root)
      : await resolveOrBuildE2eBinaries({ repoRoot: root });
    // A copy, so that pruning the shared cache cannot take it mid-run.
    const copy = join(folder, `${side}-${apiBinaryName()}`);
    await copyFile(built.apiBin, copy);
    return copy;
  };
  const [baseKey, headKey] = await Promise.all(
    [base, head].map(({ root }) => computeCacheKey({ repoRoot: root })),
  );
  if (
    baseKey?.status === "ok" &&
    headKey?.status === "ok" &&
    baseKey.key === headKey.key
  ) {
    console.log(
      `Server: one binary for both, as their Rust inputs match (${baseKey.key.slice(0, 12)}).`,
    );
    const binary = await binaryFor(base);
    return { base: binary, head: binary };
  }
  console.log("Server: a binary for each, as their Rust inputs may differ.");
  return { base: await binaryFor(base), head: await binaryFor(head) };
}
