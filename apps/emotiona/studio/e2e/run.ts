import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CARGO_E2E_BUILD_ARGS,
  isBinCacheDisabled,
  parseE2eArgs,
  resolveDefaultBinaryPaths,
  resolveOrBuildE2eBinaries,
} from "./bin-cache.ts";
import type { BuiltBinaries } from "./bin-cache.ts";
import { flakyLogLine, flakySummary, flakyTests } from "./flaky.ts";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const studioRoot = fileURLToPath(new URL("../", import.meta.url));
const password = "test";
const accounts = [
  ["create-root", "studio-root"],
  ["create-member", "studio-member"],
  ["create-member", "studio-guest"],
  ["create-member", "analysis-desktop"],
  ["create-member", "analysis-phone"],
  ...[
    "history",
    "artifacts",
    "pause",
    "pause-retry",
    "slots",
    "reconnect",
    "scale",
    "saturation",
  ].flatMap((scenario) =>
    ["desktop", "phone"].map(
      (device) =>
        ["create-member", `generation-${scenario}-${device}`] as const,
    ),
  ),
  ["create-member", "saved-desktop"],
  ["create-member", "saved-phone"],
  ["create-member", "reader-desktop"],
  ["create-member", "reader-phone"],
  ["create-member", "temporary-desktop"],
  ["create-member", "temporary-phone"],
  ["create-member", "mixed-saved-desktop"],
  ["create-member", "mixed-saved-phone"],
  ["create-member", "mixed-reader-desktop"],
  ["create-member", "mixed-reader-phone"],
  ["create-member", "export-desktop"],
  ["create-member", "export-phone"],
  ["create-member", "refine-desktop"],
  ["create-member", "refine-phone"],
  ["create-member", "feature-export-desktop"],
  ["create-member", "feature-export-phone"],
  ["create-member", "maximum-return-desktop"],
  ["create-member", "maximum-return-phone"],
  ["create-member", "diversity-desktop"],
  ["create-member", "diversity-phone"],
  ["create-member", "journey-desktop"],
  ["create-member", "journey-phone"],
  ["create-member", "workflow-desktop"],
  ["create-member", "workflow-phone"],
  ["create-member", "tour-desktop"],
  ["create-member", "tour-phone"],
  ["create-member", "stage-tour-desktop"],
  ["create-member", "stage-tour-phone"],
  ["create-member", "live-tour-desktop"],
  ["create-member", "live-tour-phone"],
  ["create-member", "results-tour-desktop"],
  ["create-member", "results-tour-phone"],
  ["create-member", "playtest-desktop"],
  ["create-member", "playtest-phone"],
  ["create-member", "grid-dimensions-desktop"],
  ["create-member", "grid-dimensions-phone"],
  ["create-member", "verifier-desktop"],
  ["create-member", "verifier-phone"],
  ["create-member", "wager-modes-desktop"],
  ["create-member", "wager-modes-phone"],
  ["create-member", "preferences-desktop"],
  ["create-member", "preferences-phone"],
  ["create-member", "visual-kit-desktop"],
  ["create-member", "visual-kit-phone"],
  ["create-member", "save-journey-desktop"],
  ["create-member", "save-journey-phone"],
  ["create-member", "section-links-desktop"],
  ["create-member", "section-links-phone"],
] as const;

function run(command: string, args: string[], cwd: string, shell = false) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: shell && process.platform === "win32",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} exited with ${result.status}`,
    );
  }
}

async function freePorts(): Promise<[number, number]> {
  const servers = [createServer(), createServer()];
  const [studioPort, apiPort] = await Promise.all(
    servers.map(
      (server) =>
        new Promise<number>((resolve, reject) => {
          server.once("error", reject);
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            if (address && typeof address !== "string") resolve(address.port);
            else reject(new Error("Could not allocate an E2E loopback port"));
          });
        }),
    ),
  ).finally(() =>
    Promise.all(
      servers.map((server) => new Promise((resolve) => server.close(resolve))),
    ),
  );
  if (studioPort === undefined || apiPort === undefined) {
    throw new Error("Could not allocate E2E loopback ports");
  }
  return [studioPort, apiPort];
}

const { noBinCache, playwrightArgs } = parseE2eArgs(process.argv.slice(2));

// The API serves the built Studio files, and the browser signs in to a real
// account store, so both are prepared here before Playwright starts.
let binaries: BuiltBinaries;
if (process.env.EMOTIONA_E2E_PREBUILT_API === "true") {
  binaries = resolveDefaultBinaryPaths(repoRoot, process.env, process.platform);
} else if (isBinCacheDisabled(process.env, noBinCache, process.platform)) {
  run("cargo", [...CARGO_E2E_BUILD_ARGS], repoRoot);
  binaries = resolveDefaultBinaryPaths(repoRoot, process.env, process.platform);
} else {
  binaries = await resolveOrBuildE2eBinaries({
    repoRoot,
    env: process.env,
    platform: process.platform,
  });
}

const scratch = await mkdtemp(join(tmpdir(), "emotiona-e2e-"));
const dataDir = join(scratch, "data");
const staticDir = join(scratch, "dist");
const binary = binaries.apiBin;
const consumer = binaries.inspectBin;

try {
  // Run Vite's own entry with this Node, so the path needs no shell quoting.
  run(
    process.execPath,
    [
      join(studioRoot, "node_modules", "vite", "bin", "vite.js"),
      "build",
      "--outDir",
      staticDir,
      "--emptyOutDir",
    ],
    studioRoot,
  );
  if (!existsSync(join(staticDir, "index.html"))) {
    throw new Error(`The Studio build did not write ${staticDir}/index.html`);
  }
  await mkdir(dataDir);
  for (const [command, name] of accounts) {
    const result = spawnSync(binary, [command, name], {
      env: { ...process.env, EMOTIONA_DATA_DIR: dataDir },
      input: `${password}\n`,
      stdio: ["pipe", "inherit", "inherit"],
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`${command} ${name} exited with ${result.status}`);
    }
  }

  // In CI, Playwright also writes a JSON report so flaky tests can be listed.
  const summaryFile = process.env.CI
    ? process.env.GITHUB_STEP_SUMMARY
    : undefined;
  const jsonReport = process.env.CI ? join(scratch, "report.json") : undefined;

  const [studioPort, apiPort] = await freePorts();
  const cli = fileURLToPath(import.meta.resolve("@playwright/test/cli"));
  const tests = spawn(process.execPath, [cli, "test", ...playwrightArgs], {
    stdio: "inherit",
    env: {
      ...process.env,
      EMOTIONA_E2E_STUDIO_PORT: String(studioPort),
      EMOTIONA_E2E_API_PORT: String(apiPort),
      EMOTIONA_E2E_API_BIN: binary,
      EMOTIONA_E2E_PACKAGE_CONSUMER: consumer,
      EMOTIONA_DATA_DIR: dataDir,
      // Ask Studio answers from recorded replies. It stays offered to root only.
      EMOTIONA_CHAT_SOURCE: "recorded",
      EMOTIONA_E2E_STATIC_DIR: staticDir,
      EMOTIONA_E2E_AUTH_FILE: join(scratch, "member.json"),
      ...(jsonReport ? { EMOTIONA_E2E_JSON_REPORT: jsonReport } : {}),
    },
  });
  // Playwright exits 0 when every failed test passed on its retry and non-zero
  // when any test failed every attempt; that exit code is the job's result.
  process.exitCode = await new Promise<number>((resolve, reject) => {
    tests.once("error", reject);
    tests.once("exit", (code) => resolve(code ?? 1));
  });
  // The flaky list is only a report, so a missing or odd JSON file never
  // changes the exit code.
  if (jsonReport) {
    try {
      const flaky = flakyTests(await readFile(jsonReport, "utf8"));
      if (flaky.length > 0) {
        console.warn(flakyLogLine(flaky));
        if (summaryFile) {
          const summary = flakySummary(flaky);
          if (summary) await appendFile(summaryFile, `${summary}\n`);
        }
      }
    } catch (error) {
      console.warn(
        `Could not list flaky browser tests: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
} finally {
  // SQLite files can stay locked for a moment after the server exits on Windows.
  await rm(scratch, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 250,
  });
}
