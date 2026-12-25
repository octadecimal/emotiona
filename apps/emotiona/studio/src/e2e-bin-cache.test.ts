// @vitest-environment node
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  apiBinaryName,
  computeCacheKey,
  extractCargoExecutables,
  inspectBinaryName,
  isBinCacheDisabled,
  parseE2eArgs,
  pruneCache,
  publishCacheEntry,
  readValidCacheEntry,
  resolveCacheRoot,
  resolveDefaultBinaryPaths,
  resolveOrBuildE2eBinaries,
} from "../e2e/bin-cache.ts";
import type { BuiltBinaries } from "../e2e/bin-cache.ts";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

interface FixtureRepo {
  readonly root: string;
  readonly home: string;
  readonly cacheRoot: string;
}

async function createFixtureRepo(): Promise<FixtureRepo> {
  const base = await makeTempDir("emotiona-bin-cache-test-");
  const root = join(base, "repo");
  const home = join(base, "home");
  const cacheRoot = join(base, "cache");
  await mkdir(join(root, "apps", "emotiona", "api", "src"), {
    recursive: true,
  });
  await mkdir(join(root, "libs", "emotiona", "export", "examples"), {
    recursive: true,
  });
  await mkdir(join(root, "libs", "emotiona", "contract"), { recursive: true });
  await mkdir(join(root, "libs", "emotiona", "core"), { recursive: true });
  await mkdir(home, { recursive: true });
  await writeFile(
    join(root, "Cargo.toml"),
    '[workspace]\nmembers = ["libs/emotiona/*"]\n',
    "utf8",
  );
  await writeFile(join(root, "Cargo.lock"), "version = 4\n", "utf8");
  await writeFile(
    join(root, "rust-toolchain.toml"),
    '[toolchain]\nchannel = "1.91.1"\n',
    "utf8",
  );
  await writeFile(
    join(root, "apps", "emotiona", "api", "src", "main.rs"),
    "fn main() {}\n",
    "utf8",
  );
  await writeFile(
    join(root, "libs", "emotiona", "export", "examples", "inspect.rs"),
    "fn main() {}\n",
    "utf8",
  );
  return { root, home, cacheRoot };
}

function fakeToolRunner(
  overrides: Partial<Record<string, string>> = {},
): (program: string, args: readonly string[]) => string {
  const defaults: Record<string, string> = {
    "rustc -vV":
      "rustc 1.91.1 (ed61e7d7e 2025-11-07)\nhost: x86_64-unknown-linux-gnu\n",
    "cargo -Vv": "cargo 1.91.1 (ea2d97820 2025-10-10)\n",
    "rustc --print sysroot": "/toolchains/1.91.1",
    "cc --version": "cc (GCC) 13.3.0",
    "gcc --version": "gcc (MinGW) 13.3.0",
    "ar --version": "GNU ar 2.42",
    "ld --version": "GNU ld 2.42",
  };
  const responses: Record<string, string> = { ...defaults };
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) {
      responses[key] = value;
    }
  }
  return (program, args) => {
    const key = `${program} ${args.join(" ")}`;
    const response = responses[key];
    if (response !== undefined) return response;
    if (program.toLowerCase().endsWith("vswhere.exe")) {
      const msvc = responses["vswhere"];
      if (msvc !== undefined) return msvc;
    }
    throw new Error(`Unexpected tool invocation: ${key}`);
  };
}

async function writeFakeBuiltBinaries(
  dir: string,
  apiContent: string,
  inspectContent: string,
  platform: NodeJS.Platform = process.platform,
): Promise<BuiltBinaries> {
  const releaseDir = join(dir, "target", "release");
  const examplesDir = join(releaseDir, "examples");
  await mkdir(examplesDir, { recursive: true });
  const apiBin = join(releaseDir, apiBinaryName(platform));
  const inspectBin = join(examplesDir, inspectBinaryName(platform));
  await writeFile(apiBin, apiContent, "utf8");
  await writeFile(inspectBin, inspectContent, "utf8");
  if (platform !== "win32") {
    await chmod(apiBin, 0o755);
    await chmod(inspectBin, 0o755);
  }
  return { apiBin, inspectBin };
}

describe("E2E binary cache", () => {
  it("strips --no-bin-cache from Playwright args and respects EMOTIONA_E2E_BIN_CACHE=false", () => {
    expect(
      parseE2eArgs(["--no-bin-cache", "auth.spec.ts", "--project=desktop"]),
    ).toEqual({
      noBinCache: true,
      playwrightArgs: ["auth.spec.ts", "--project=desktop"],
    });
    expect(parseE2eArgs(["auth.spec.ts", "--no-bin-cache"])).toEqual({
      noBinCache: true,
      playwrightArgs: ["auth.spec.ts"],
    });
    expect(parseE2eArgs(["auth.spec.ts"])).toEqual({
      noBinCache: false,
      playwrightArgs: ["auth.spec.ts"],
    });

    expect(isBinCacheDisabled({}, false)).toBe(false);
    expect(isBinCacheDisabled({}, true)).toBe(true);
    expect(isBinCacheDisabled({ EMOTIONA_E2E_BIN_CACHE: "false" }, false)).toBe(
      true,
    );
    expect(
      isBinCacheDisabled({ EMOTIONA_E2E_BIN_CACHE: " FALSE " }, false),
    ).toBe(true);
    expect(isBinCacheDisabled({ EMOTIONA_E2E_BIN_CACHE: "true" }, false)).toBe(
      false,
    );
  });

  it("resolves cache roots per OS and honors EMOTIONA_E2E_BIN_CACHE_DIR", () => {
    const customDir = resolve("custom-e2e-bin-cache");
    expect(
      resolveCacheRoot({
        env: { EMOTIONA_E2E_BIN_CACHE_DIR: customDir },
        platform: "linux",
        homeDir: "/home/dev",
      }),
    ).toBe(customDir);
    expect(
      resolveCacheRoot({
        env: { LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local" },
        platform: "win32",
        homeDir: "C:\\Users\\dev",
      }),
    ).toBe("C:\\Users\\dev\\AppData\\Local\\emotiona\\e2e-bin-cache");
    expect(
      resolveCacheRoot({
        env: {},
        platform: "darwin",
        homeDir: "/Users/dev",
      }),
    ).toBe("/Users/dev/Library/Caches/emotiona/e2e-bin-cache");
    expect(
      resolveCacheRoot({
        env: { XDG_CACHE_HOME: "/var/tmp/xdg" },
        platform: "linux",
        homeDir: "/home/dev",
      }),
    ).toBe("/var/tmp/xdg/emotiona/e2e-bin-cache");
    expect(
      resolveCacheRoot({
        env: {},
        platform: "linux",
        homeDir: "/home/dev",
      }),
    ).toBe("/home/dev/.cache/emotiona/e2e-bin-cache");
  });

  it("resolves relative CARGO_TARGET_DIR against repoRoot for non-cached builds", () => {
    const repoRoot = resolve("fake-repo-root");
    expect(resolveDefaultBinaryPaths(repoRoot, {}, "linux")).toEqual({
      apiBin: join(repoRoot, "target", "release", "emotiona-api"),
      inspectBin: join(repoRoot, "target", "release", "examples", "inspect"),
    });
    expect(
      resolveDefaultBinaryPaths(
        repoRoot,
        { CARGO_TARGET_DIR: "custom/target-dir" },
        "win32",
      ),
    ).toEqual({
      apiBin: join(
        resolve(repoRoot, "custom/target-dir"),
        "release",
        "emotiona-api.exe",
      ),
      inspectBin: join(
        resolve(repoRoot, "custom/target-dir"),
        "release",
        "examples",
        "inspect.exe",
      ),
    });
  });

  it("produces stable keys and invalidates on Cargo, crate, toolchain, and native-tool changes", async () => {
    const repo = await createFixtureRepo();
    const baseOpts = {
      repoRoot: repo.root,
      homeDir: repo.home,
      env: { PATH: "/usr/bin" },
      platform: "linux" as const,
      arch: "x64",
      machineName: "x86_64",
      osRelease: "6.8.0",
      runVersion: fakeToolRunner(),
    };

    const first = await computeCacheKey(baseOpts);
    const second = await computeCacheKey(baseOpts);
    expect(first.status).toBe("ok");
    expect(second).toEqual(first);
    if (first.status !== "ok") return;

    // Non-Rust files outside Cargo.toml, Cargo.lock, rust-toolchain* and the crates do not change the key.
    await writeFile(join(repo.root, "README.md"), "updated docs\n", "utf8");
    const afterDocs = await computeCacheKey(baseOpts);
    expect(afterDocs).toEqual(first);

    // Crate source edit invalidates key.
    await writeFile(
      join(repo.root, "apps", "emotiona", "api", "src", "main.rs"),
      'fn main() { println!("v2"); }\n',
      "utf8",
    );
    const afterCrate = await computeCacheKey(baseOpts);
    expect(afterCrate.status).toBe("ok");
    if (afterCrate.status === "ok") {
      expect(afterCrate.key).not.toBe(first.key);
    }

    // Cargo.toml edit invalidates key.
    await writeFile(
      join(repo.root, "Cargo.toml"),
      '[workspace]\nmembers = ["libs/emotiona/*"]\n# change\n',
      "utf8",
    );
    const afterCargoToml = await computeCacheKey(baseOpts);
    expect(afterCargoToml.status).toBe("ok");
    if (afterCrate.status === "ok" && afterCargoToml.status === "ok") {
      expect(afterCargoToml.key).not.toBe(afterCrate.key);
    }

    // Cargo.lock edit invalidates key.
    await writeFile(join(repo.root, "Cargo.lock"), "version = 4\n# lock\n");
    const afterCargoLock = await computeCacheKey(baseOpts);
    expect(afterCargoLock.status).toBe("ok");
    if (afterCargoToml.status === "ok" && afterCargoLock.status === "ok") {
      expect(afterCargoLock.key).not.toBe(afterCargoToml.key);
    }

    // rust-toolchain.toml edit invalidates key.
    await writeFile(
      join(repo.root, "rust-toolchain.toml"),
      '[toolchain]\nchannel = "1.92.0"\n',
      "utf8",
    );
    const afterToolchainFile = await computeCacheKey(baseOpts);
    expect(afterToolchainFile.status).toBe("ok");
    if (afterCargoLock.status === "ok" && afterToolchainFile.status === "ok") {
      expect(afterToolchainFile.key).not.toBe(afterCargoLock.key);
    }

    // Toolchain version or native tool change invalidates key (including Windows GNU & MSVC).
    const afterNativeTool = await computeCacheKey({
      ...baseOpts,
      runVersion: fakeToolRunner({ "cc --version": "cc (GCC) 14.1.0" }),
    });
    expect(afterNativeTool.status).toBe("ok");
    if (afterToolchainFile.status === "ok" && afterNativeTool.status === "ok") {
      expect(afterNativeTool.key).not.toBe(afterToolchainFile.key);
    }

    const winGnu = await computeCacheKey({
      ...baseOpts,
      platform: "win32",
      env: { PATH: "C:\\mingw64\\bin" },
      runVersion: fakeToolRunner({
        "rustc -vV": "rustc 1.91.1\nhost: x86_64-pc-windows-gnu\n",
      }),
    });
    const winMsvc = await computeCacheKey({
      ...baseOpts,
      platform: "win32",
      env: {
        PATH: "C:\\Windows\\System32",
        "ProgramFiles(x86)": "C:\\Program Files (x86)",
      },
      runVersion: fakeToolRunner({
        "rustc -vV": "rustc 1.91.1\nhost: x86_64-pc-windows-msvc\n",
        vswhere: JSON.stringify([
          {
            installationPath: "C:\\VS\\2022\\BuildTools",
            installationVersion: "17.12.0",
          },
        ]),
      }),
    });
    expect(winGnu.status).toBe("ok");
    expect(winMsvc.status).toBe("ok");
    if (winGnu.status === "ok" && winMsvc.status === "ok") {
      expect(winGnu.key).not.toBe(winMsvc.key);
    }
  });

  it("fails closed on disallowed env overrides, target-dir vars, custom .cargo/config*, and symlinks", async () => {
    const repo = await createFixtureRepo();
    const baseOpts = {
      repoRoot: repo.root,
      homeDir: repo.home,
      platform: "linux" as const,
      arch: "x64",
      machineName: "x86_64",
      osRelease: "6.8.0",
      runVersion: fakeToolRunner(),
    };

    const blockedEnvs: Array<Record<string, string>> = [
      { RUSTFLAGS: "-C target-cpu=native" },
      { CC: "clang" },
      { HOST_CC: "clang" },
      { TARGET_CFLAGS: "-O3" },
      { CARGO_TARGET_DIR: "/tmp/shared-target" },
      { CARGO_BUILD_TARGET_DIR: "/tmp/shared-target" },
      { CARGO_BUILD_BUILD_DIR: "/tmp/shared-build" },
    ];
    for (const extraEnv of blockedEnvs) {
      const result = await computeCacheKey({
        ...baseOpts,
        env: { PATH: "/usr/bin", ...extraEnv },
      });
      expect(result.status).toBe("bypass");
    }

    // Custom .cargo/config.toml in repo root bypasses cache.
    await mkdir(join(repo.root, ".cargo"), { recursive: true });
    await writeFile(
      join(repo.root, ".cargo", "config.toml"),
      "[build]\njobs = 2\n",
      "utf8",
    );
    const customConfigResult = await computeCacheKey({
      ...baseOpts,
      env: { PATH: "/usr/bin" },
    });
    expect(customConfigResult.status).toBe("bypass");
    await rm(join(repo.root, ".cargo"), { recursive: true, force: true });

    // Custom config in CARGO_HOME also bypasses cache.
    const customCargoHome = join(repo.home, "custom-cargo");
    await mkdir(customCargoHome, { recursive: true });
    await writeFile(
      join(customCargoHome, "config.toml"),
      "[net]\noffline = true\n",
      "utf8",
    );
    const cargoHomeConfigResult = await computeCacheKey({
      ...baseOpts,
      env: { PATH: "/usr/bin", CARGO_HOME: customCargoHome },
    });
    expect(cargoHomeConfigResult.status).toBe("bypass");

    // Symlink inside a crate fails closed.
    const outsideDir = await makeTempDir("emotiona-symlink-target-");
    await writeFile(join(outsideDir, "lib.rs"), "pub fn x() {}\n", "utf8");
    await symlink(
      outsideDir,
      join(repo.root, "libs", "emotiona", "core", "linked"),
      process.platform === "win32" ? "junction" : "dir",
    );
    const symlinkResult = await computeCacheKey({
      ...baseOpts,
      env: { PATH: "/usr/bin" },
    });
    expect(symlinkResult.status).toBe("bypass");
    if (symlinkResult.status === "bypass") {
      expect(symlinkResult.reason).toMatch(/symlink/iu);
    }
  });

  it("extracts exact emotiona-api and inspect executable paths from Cargo JSON messages", () => {
    const stdout = [
      "warning: non-json noise line",
      JSON.stringify({ reason: "build-script-executed", package_id: "foo" }),
      JSON.stringify({
        reason: "compiler-artifact",
        target: { name: "emotiona-core", kind: ["lib"] },
        executable: null,
      }),
      JSON.stringify({
        reason: "compiler-artifact",
        target: { name: "emotiona-api", kind: ["bin"] },
        executable: "/work/target/release/emotiona-api",
      }),
      JSON.stringify({
        reason: "compiler-artifact",
        target: { name: "inspect", kind: ["example"] },
        executable: "/work/target/release/examples/inspect",
      }),
      JSON.stringify({ reason: "build-finished", success: true }),
    ].join("\n");

    expect(extractCargoExecutables(stdout)).toEqual({
      apiBin: "/work/target/release/emotiona-api",
      inspectBin: "/work/target/release/examples/inspect",
    });

    expect(() =>
      extractCargoExecutables(
        JSON.stringify({
          reason: "compiler-artifact",
          target: { name: "emotiona-api", kind: ["bin"] },
          executable: "/work/target/release/emotiona-api",
        }),
      ),
    ).toThrow(/inspect/u);
    expect(() => extractCargoExecutables("")).toThrow(/emotiona-api/u);
  });

  it("populates on miss, hits on repeat without building, and rebuilds corrupt entries", async () => {
    const repo = await createFixtureRepo();
    let buildCalls = 0;
    const warnings: string[] = [];

    const options = {
      repoRoot: repo.root,
      homeDir: repo.home,
      cacheRoot: repo.cacheRoot,
      env: { PATH: "/usr/bin" },
      platform: process.platform,
      arch: "x64",
      machineName: "x86_64",
      osRelease: "6.8.0",
      runVersion: fakeToolRunner({
        "rustc -vV":
          process.platform === "win32"
            ? "rustc 1.91.1\nhost: x86_64-pc-windows-gnu\n"
            : "rustc 1.91.1\nhost: x86_64-unknown-linux-gnu\n",
      }),
      buildCargo: async () => {
        buildCalls += 1;
        return writeFakeBuiltBinaries(
          repo.root,
          `api-build-${buildCalls}`,
          `inspect-build-${buildCalls}`,
        );
      },
      warn: (msg: string) => warnings.push(msg),
      log: () => undefined,
    };

    const first = await resolveOrBuildE2eBinaries(options);
    expect(first.source).toBe("built-published");
    expect(buildCalls).toBe(1);
    expect(first.key).toBeDefined();

    // Second run reuses the cache directly without invoking Cargo.
    const second = await resolveOrBuildE2eBinaries(options);
    expect(second.source).toBe("cache-hit");
    expect(buildCalls).toBe(1);
    expect(second.apiBin).toBe(
      join(repo.cacheRoot, first.key ?? "", apiBinaryName(process.platform)),
    );
    expect(second.inspectBin).toBe(
      join(
        repo.cacheRoot,
        first.key ?? "",
        inspectBinaryName(process.platform),
      ),
    );
    expect(await readFile(second.apiBin, "utf8")).toBe("api-build-1");

    // Corrupting the cached binary causes verification failure and clean rebuild.
    await writeFile(second.apiBin, "corrupted-bytes", "utf8");
    const third = await resolveOrBuildE2eBinaries(options);
    expect(third.source).toBe("built-published");
    expect(buildCalls).toBe(2);
    expect(warnings.some((msg) => msg.includes("invalid cache entry"))).toBe(
      true,
    );

    const fourth = await resolveOrBuildE2eBinaries(options);
    expect(fourth.source).toBe("cache-hit");
    expect(buildCalls).toBe(2);
    expect(await readFile(fourth.apiBin, "utf8")).toBe("api-build-2");
  });

  it("skips publishing when Rust inputs change mid-build or when worktree lock is held", async () => {
    const repo = await createFixtureRepo();
    const warnings: string[] = [];
    const baseOpts = {
      repoRoot: repo.root,
      homeDir: repo.home,
      cacheRoot: repo.cacheRoot,
      env: { PATH: "/usr/bin" },
      platform: process.platform,
      arch: "x64",
      machineName: "x86_64",
      osRelease: "6.8.0",
      runVersion: fakeToolRunner({
        "rustc -vV":
          process.platform === "win32"
            ? "rustc 1.91.1\nhost: x86_64-pc-windows-gnu\n"
            : "rustc 1.91.1\nhost: x86_64-unknown-linux-gnu\n",
      }),
      warn: (msg: string) => warnings.push(msg),
      log: () => undefined,
    };

    const midBuildResult = await resolveOrBuildE2eBinaries({
      ...baseOpts,
      buildCargo: async () => {
        const built = await writeFakeBuiltBinaries(
          repo.root,
          "api-mid",
          "inspect-mid",
        );
        await writeFile(
          join(repo.root, "apps", "emotiona", "api", "src", "main.rs"),
          "fn main() { /* edited during build */ }\n",
          "utf8",
        );
        return built;
      },
    });
    expect(midBuildResult.source).toBe("built-unpub");
    expect(await readFile(midBuildResult.apiBin, "utf8")).toBe("api-mid");
    expect(
      warnings.some((msg) => msg.includes("Rust inputs changed during build")),
    ).toBe(true);
    await expect(
      readValidCacheEntry(repo.cacheRoot, midBuildResult.key ?? ""),
    ).resolves.toBeNull();

    // Contended per-worktree lockfile prevents publication while still running E2E.
    const lockPath = join(repo.root, "target", ".emotiona-e2e-build.lock");
    await mkdir(join(repo.root, "target"), { recursive: true });
    await writeFile(lockPath, '{"pid":999999}\n', "utf8");
    warnings.length = 0;

    const contendedResult = await resolveOrBuildE2eBinaries({
      ...baseOpts,
      buildCargo: async () =>
        writeFakeBuiltBinaries(repo.root, "api-locked", "inspect-locked"),
    });
    expect(contendedResult.source).toBe("built-unpub");
    expect(warnings.some((msg) => msg.includes("worktree build lock"))).toBe(
      true,
    );
    await expect(lstat(lockPath)).resolves.toBeDefined();
    await expect(
      readValidCacheEntry(repo.cacheRoot, contendedResult.key ?? ""),
    ).resolves.toBeNull();
  });

  it("handles concurrent publish collisions safely and cleans up staging dirs", async () => {
    const repo = await createFixtureRepo();
    const key = "a".repeat(64);
    const firstBuilt = await writeFakeBuiltBinaries(
      join(repo.root, "w1"),
      "winner-api",
      "winner-inspect",
    );
    const secondBuilt = await writeFakeBuiltBinaries(
      join(repo.root, "w2"),
      "loser-api",
      "loser-inspect",
    );

    const firstPublish = await publishCacheEntry({
      cacheRoot: repo.cacheRoot,
      key,
      binaries: firstBuilt,
    });
    expect(firstPublish.published).toBe(true);
    expect(firstPublish.collided).toBe(false);

    const secondPublish = await publishCacheEntry({
      cacheRoot: repo.cacheRoot,
      key,
      binaries: secondBuilt,
    });
    expect(secondPublish.published).toBe(false);
    expect(secondPublish.collided).toBe(true);

    // Winner's entry remains intact and no .tmp-* staging dirs are left behind.
    const hit = await readValidCacheEntry(repo.cacheRoot, key);
    expect(hit).not.toBeNull();
    if (hit !== null) {
      expect(await readFile(hit.apiBin, "utf8")).toBe("winner-api");
    }
    const cacheNames = await readdir(repo.cacheRoot);
    expect(cacheNames.filter((name) => name.startsWith(".tmp-"))).toEqual([]);
  });

  it("prunes entries beyond the 5 most recently used and removes stale .tmp-* dirs", async () => {
    const repo = await createFixtureRepo();
    const built = await writeFakeBuiltBinaries(
      repo.root,
      "api-bin",
      "inspect-bin",
    );
    const baseTime = Date.UTC(2026, 11, 18, 10, 0, 0);
    const keys = Array.from({ length: 7 }, (_, index) =>
      String(index + 1).repeat(64),
    );

    for (const [index, key] of keys.entries()) {
      await publishCacheEntry({
        cacheRoot: repo.cacheRoot,
        key,
        binaries: built,
        now: () => baseTime + index * 10_000,
      });
      const entryMeta = join(repo.cacheRoot, key, "meta.json");
      const ts = new Date(baseTime + index * 10_000);
      await utimes(entryMeta, ts, ts);
    }

    // Touch the oldest entry (keys[0]) so LRU retains it and evicts keys[1] and keys[2].
    const oldestKey = keys[0] ?? "";
    const hit = await readValidCacheEntry(repo.cacheRoot, oldestKey, {
      now: () => baseTime + 100_000,
    });
    expect(hit).not.toBeNull();

    // Add one stale (> 1h) and one fresh (< 1h) .tmp-* directory.
    const staleTmp = join(repo.cacheRoot, ".tmp-stale-123");
    const freshTmp = join(repo.cacheRoot, ".tmp-fresh-456");
    await mkdir(staleTmp, { recursive: true });
    await mkdir(freshTmp, { recursive: true });
    const nowMs = baseTime + 2 * 60 * 60 * 1000;
    const staleDate = new Date(nowMs - 2 * 60 * 60 * 1000);
    const freshDate = new Date(nowMs - 10 * 60 * 1000);
    await utimes(staleTmp, staleDate, staleDate);
    await utimes(freshTmp, freshDate, freshDate);

    await pruneCache(repo.cacheRoot, { maxEntries: 5, nowMs });

    const remaining = (await readdir(repo.cacheRoot)).sort();
    expect(remaining).toEqual(
      [
        ".tmp-fresh-456",
        keys[0] ?? "",
        keys[3] ?? "",
        keys[4] ?? "",
        keys[5] ?? "",
        keys[6] ?? "",
      ].sort(),
    );
  });

  it("falls back to the local Cargo build on cache I/O errors instead of failing E2E", async () => {
    const repo = await createFixtureRepo();
    const blockingFile = join(repo.home, "not-a-directory");
    await writeFile(blockingFile, "block cache root\n", "utf8");
    const warnings: string[] = [];

    const result = await resolveOrBuildE2eBinaries({
      repoRoot: repo.root,
      homeDir: repo.home,
      cacheRoot: blockingFile,
      env: { PATH: "/usr/bin" },
      platform: process.platform,
      arch: "x64",
      machineName: "x86_64",
      osRelease: "6.8.0",
      runVersion: fakeToolRunner({
        "rustc -vV":
          process.platform === "win32"
            ? "rustc 1.91.1\nhost: x86_64-pc-windows-gnu\n"
            : "rustc 1.91.1\nhost: x86_64-unknown-linux-gnu\n",
      }),
      buildCargo: async () =>
        writeFakeBuiltBinaries(repo.root, "fallback-api", "fallback-inspect"),
      warn: (msg) => warnings.push(msg),
      log: () => undefined,
    });

    expect(result.source).toBe("built-unpub");
    expect(await readFile(result.apiBin, "utf8")).toBe("fallback-api");
    expect(warnings.length).toBeGreaterThan(0);
  });
});
