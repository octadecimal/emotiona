import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const studioRoot = fileURLToPath(new URL("../", import.meta.url));
const password = "test";
const accounts = [
  ["create-root", "studio-root"],
  ["create-member", "studio-member"],
  ["create-member", "studio-guest"],
  ["create-member", "saved-desktop"],
  ["create-member", "saved-phone"],
  ["create-member", "reader-desktop"],
  ["create-member", "reader-phone"],
  ["create-member", "temporary-desktop"],
  ["create-member", "temporary-phone"],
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

// The API serves the built Studio files, and the browser signs in to a real
// account store, so both are prepared here before Playwright starts.
run(
  "cargo",
  ["build", "--locked", "--release", "-p", "emotiona-api"],
  repoRoot,
);

const scratch = await mkdtemp(join(tmpdir(), "emotiona-e2e-"));
const dataDir = join(scratch, "data");
const staticDir = join(scratch, "dist");
const binary = join(
  process.env.CARGO_TARGET_DIR ?? join(repoRoot, "target"),
  "release",
  process.platform === "win32" ? "emotiona-api.exe" : "emotiona-api",
);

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

  const [studioPort, apiPort] = await freePorts();
  const cli = fileURLToPath(import.meta.resolve("@playwright/test/cli"));
  const tests = spawn(
    process.execPath,
    [cli, "test", ...process.argv.slice(2)],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        EMOTIONA_E2E_STUDIO_PORT: String(studioPort),
        EMOTIONA_E2E_API_PORT: String(apiPort),
        EMOTIONA_E2E_API_BIN: binary,
        EMOTIONA_DATA_DIR: dataDir,
        EMOTIONA_E2E_STATIC_DIR: staticDir,
      },
    },
  );
  process.exitCode = await new Promise<number>((resolve, reject) => {
    tests.once("error", reject);
    tests.once("exit", (code) => resolve(code ?? 1));
  });
} finally {
  // SQLite files can stay locked for a moment after the server exits on Windows.
  await rm(scratch, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 250,
  });
}
