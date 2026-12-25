import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import {
  access,
  chmod,
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { homedir, machine, release } from "node:os";
import { join, posix, resolve, win32 } from "node:path";
import {
  FINGERPRINTED_ENV,
  hasCustomCargoConfig,
  hasEnvOverride,
  normalizeEnv,
  OVERRIDE_PATTERNS,
  parseRustcHost,
  probeNativeTools,
  readToolVersion,
} from "../../../../scripts/ci/cargo-cache-input.mjs";
import type {
  EnvRecord,
  ToolVersionRunner,
} from "../../../../scripts/ci/cargo-cache-input.mjs";

const CACHE_FORMAT_VERSION = "emotiona-e2e-bin-cache-v1";
const DEFAULT_MAX_ENTRIES = 5;
const DEFAULT_STALE_TMP_MS = 60 * 60 * 1000;
const STALE_LOCK_MS = 60 * 60 * 1000;
const HEX_SHA256_RE = /^[0-9a-f]{64}$/u;

const BLOCKED_TARGET_ENV = new Set([
  "CARGO_TARGET_DIR",
  "CARGO_BUILD_TARGET_DIR",
  "CARGO_BUILD_BUILD_DIR",
]);

export const BIN_CACHE_ALLOWED_ENV: ReadonlySet<string> = new Set(
  [...FINGERPRINTED_ENV].filter((name) => !BLOCKED_TARGET_ENV.has(name)),
);

const COLLISION_ERROR_CODES = new Set([
  "EEXIST",
  "ENOTEMPTY",
  "EPERM",
  "EACCES",
]);

const IGNORABLE_PRUNE_ERROR_CODES = new Set([
  "EBUSY",
  "EPERM",
  "EACCES",
  "ENOTEMPTY",
  "ENOENT",
]);

export const CARGO_E2E_BUILD_ARGS: readonly string[] = [
  "build",
  "--locked",
  "--release",
  "-p",
  "emotiona-api",
  "--bin",
  "emotiona-api",
  "-p",
  "emotiona-export",
  "--example",
  "inspect",
];

export const CARGO_E2E_BUILD_JSON_ARGS: readonly string[] = [
  "build",
  "--locked",
  "--release",
  "--message-format=json-render-diagnostics",
  "-p",
  "emotiona-api",
  "--bin",
  "emotiona-api",
  "-p",
  "emotiona-export",
  "--example",
  "inspect",
];

export interface ParsedE2eArgs {
  readonly noBinCache: boolean;
  readonly playwrightArgs: string[];
}

export interface BuiltBinaries {
  readonly apiBin: string;
  readonly inspectBin: string;
}

export interface CacheEntryBinaryMeta {
  readonly file: string;
  readonly sha256: string;
}

export interface CacheEntryMeta {
  readonly version: 1;
  readonly key: string;
  readonly createdAt: string;
  readonly binaries: {
    readonly api: CacheEntryBinaryMeta;
    readonly inspect: CacheEntryBinaryMeta;
  };
}

export type CacheKeyResult =
  | { readonly status: "ok"; readonly key: string }
  | { readonly status: "bypass"; readonly reason: string };

export interface ComputeCacheKeyOptions {
  readonly repoRoot: string;
  readonly env?: EnvRecord | undefined;
  readonly homeDir?: string | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly arch?: string | undefined;
  readonly machineName?: string | undefined;
  readonly osRelease?: string | undefined;
  readonly runVersion?: ToolVersionRunner | undefined;
}

export interface ResolveCacheRootOptions {
  readonly env?: EnvRecord | undefined;
  readonly homeDir?: string | undefined;
  readonly platform?: NodeJS.Platform | undefined;
}

export interface PublishCacheEntryOptions {
  readonly cacheRoot: string;
  readonly key: string;
  readonly binaries: BuiltBinaries;
  readonly platform?: NodeJS.Platform | undefined;
  readonly now?: (() => number) | undefined;
}

export interface PublishCacheEntryResult {
  readonly published: boolean;
  readonly collided: boolean;
  readonly entryDir: string;
}

export interface PruneCacheOptions {
  readonly maxEntries?: number | undefined;
  readonly staleTmpMs?: number | undefined;
  readonly nowMs?: number | undefined;
  readonly keepKey?: string | undefined;
}

export interface ResolveE2eBinariesOptions {
  readonly repoRoot: string;
  readonly env?: EnvRecord | undefined;
  readonly homeDir?: string | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly arch?: string | undefined;
  readonly machineName?: string | undefined;
  readonly osRelease?: string | undefined;
  readonly cacheRoot?: string | undefined;
  readonly maxEntries?: number | undefined;
  readonly staleTmpMs?: number | undefined;
  readonly runVersion?: ToolVersionRunner | undefined;
  readonly buildCargo?: (() => Promise<BuiltBinaries>) | undefined;
  readonly warn?: ((message: string) => void) | undefined;
  readonly log?: ((message: string) => void) | undefined;
  readonly now?: (() => number) | undefined;
}

export interface ResolvedE2eBinaries extends BuiltBinaries {
  readonly source: "cache-hit" | "built-published" | "built-unpub" | "bypassed";
  readonly key?: string | undefined;
  readonly reason?: string | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorCode(error: unknown): string | undefined {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    return error.code;
  }
  return undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function compareCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function readEnv(
  env: EnvRecord,
  name: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (Object.prototype.hasOwnProperty.call(env, name)) {
    return env[name];
  }
  if (platform === "win32") {
    const target = name.toUpperCase();
    for (const [key, value] of Object.entries(env)) {
      if (key.toUpperCase() === target) return value;
    }
  }
  return undefined;
}

export function apiBinaryName(
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === "win32" ? "emotiona-api.exe" : "emotiona-api";
}

export function inspectBinaryName(
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === "win32" ? "inspect.exe" : "inspect";
}

/** Strips `--no-bin-cache` from CLI args forwarded to Playwright. */
export function parseE2eArgs(args: readonly string[]): ParsedE2eArgs {
  let noBinCache = false;
  const playwrightArgs: string[] = [];
  for (const arg of args) {
    if (arg === "--no-bin-cache") {
      noBinCache = true;
      continue;
    }
    playwrightArgs.push(arg);
  }
  return { noBinCache, playwrightArgs };
}

/** Returns whether local E2E binary caching is disabled by CLI flag or env var. */
export function isBinCacheDisabled(
  env: EnvRecord = process.env,
  noBinCacheFlag = false,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (noBinCacheFlag) return true;
  const value = readEnv(env, "EMOTIONA_E2E_BIN_CACHE", platform);
  return value !== undefined && value.trim().toLowerCase() === "false";
}

/**
 * Resolves the default Cargo release binary paths, resolving any relative
 * `CARGO_TARGET_DIR` against `repoRoot` to match Cargo's working directory.
 */
export function resolveDefaultBinaryPaths(
  repoRoot: string,
  env: EnvRecord = process.env,
  platform: NodeJS.Platform = process.platform,
): BuiltBinaries {
  const rawTargetDir = readEnv(env, "CARGO_TARGET_DIR", platform);
  const targetDir =
    rawTargetDir && rawTargetDir.length > 0
      ? resolve(repoRoot, rawTargetDir)
      : join(repoRoot, "target");
  const releaseDir = join(targetDir, "release");
  return {
    apiBin: join(releaseDir, apiBinaryName(platform)),
    inspectBin: join(releaseDir, "examples", inspectBinaryName(platform)),
  };
}

/** Resolves the cache root directory from `EMOTIONA_E2E_BIN_CACHE_DIR` or OS defaults. */
export function resolveCacheRoot({
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
}: ResolveCacheRootOptions = {}): string {
  const override = readEnv(env, "EMOTIONA_E2E_BIN_CACHE_DIR", platform);
  if (override && override.trim().length > 0) {
    return resolve(override.trim());
  }
  if (platform === "win32") {
    const localAppData = readEnv(env, "LOCALAPPDATA", platform);
    if (localAppData && localAppData.trim().length > 0) {
      return win32.join(localAppData.trim(), "emotiona", "e2e-bin-cache");
    }
    return win32.join(homeDir, "AppData", "Local", "emotiona", "e2e-bin-cache");
  }
  if (platform === "darwin") {
    return posix.join(
      homeDir,
      "Library",
      "Caches",
      "emotiona",
      "e2e-bin-cache",
    );
  }
  const xdgCacheHome = readEnv(env, "XDG_CACHE_HOME", platform);
  const baseCacheDir =
    xdgCacheHome && xdgCacheHome.trim().length > 0
      ? xdgCacheHome.trim()
      : posix.join(homeDir, ".cache");
  return posix.join(baseCacheDir, "emotiona", "e2e-bin-cache");
}

function findDisallowedEnvOverride(
  env: EnvRecord,
  platform: NodeJS.Platform,
): string | null {
  if (!hasEnvOverride(env, { platform, allowedEnv: BIN_CACHE_ALLOWED_ENV })) {
    return null;
  }
  const match = normalizeEnv(env, platform).find(
    ([name]) =>
      !BIN_CACHE_ALLOWED_ENV.has(name) &&
      OVERRIDE_PATTERNS.some((pattern) => pattern.test(name)),
  );
  return match?.[0] ?? "build-affecting environment override";
}

// Every crate in the Cargo workspace. scripts/ci/cargo-projects.test.mjs compares
// this list with Cargo's.
const crateFolders = [
  "apps/emotiona/api",
  "libs/emotiona/contract",
  "libs/emotiona/core",
  "libs/emotiona/export",
];

async function collectRustInputFiles(
  repoRoot: string,
): Promise<
  | { readonly status: "ok"; readonly files: string[] }
  | { readonly status: "bypass"; readonly reason: string }
> {
  const files: string[] = [];

  for (const requiredFile of ["Cargo.toml", "Cargo.lock"]) {
    const fullPath = join(repoRoot, requiredFile);
    let stat;
    try {
      stat = await lstat(fullPath);
    } catch (error) {
      return {
        status: "bypass",
        reason: `could not inspect ${requiredFile}: ${errorMessage(error)}`,
      };
    }
    if (stat.isSymbolicLink()) {
      return {
        status: "bypass",
        reason: `symlink encountered in Rust inputs: ${requiredFile}`,
      };
    }
    if (!stat.isFile()) {
      return {
        status: "bypass",
        reason: `non-regular file encountered in Rust inputs: ${requiredFile}`,
      };
    }
    files.push(requiredFile);
  }

  let rootEntries: string[];
  try {
    rootEntries = await readdir(repoRoot);
  } catch (error) {
    return {
      status: "bypass",
      reason: `could not read repository root: ${errorMessage(error)}`,
    };
  }

  for (const entry of rootEntries) {
    if (!entry.startsWith("rust-toolchain")) continue;
    const fullPath = join(repoRoot, entry);
    let stat;
    try {
      stat = await lstat(fullPath);
    } catch (error) {
      return {
        status: "bypass",
        reason: `could not inspect ${entry}: ${errorMessage(error)}`,
      };
    }
    if (stat.isSymbolicLink()) {
      return {
        status: "bypass",
        reason: `symlink encountered in Rust inputs: ${entry}`,
      };
    }
    if (!stat.isFile()) {
      return {
        status: "bypass",
        reason: `non-regular file encountered in Rust inputs: ${entry}`,
      };
    }
    files.push(entry);
  }

  const walk = async (
    currentDir: string,
    posixPrefix: string,
  ): Promise<string | null> => {
    const entries = await readdir(currentDir);
    entries.sort(compareCodePoint);
    for (const entry of entries) {
      const fullPath = join(currentDir, entry);
      const relPosix = `${posixPrefix}/${entry}`;
      const stat = await lstat(fullPath);
      if (stat.isSymbolicLink()) {
        return `symlink encountered in Rust inputs: ${relPosix}`;
      }
      if (stat.isDirectory()) {
        const nestedBypass = await walk(fullPath, relPosix);
        if (nestedBypass !== null) return nestedBypass;
      } else if (stat.isFile()) {
        files.push(relPosix);
      } else {
        return `non-regular file encountered in Rust inputs: ${relPosix}`;
      }
    }
    return null;
  };

  for (const folder of crateFolders) {
    const crateDir = join(repoRoot, folder);
    try {
      const stat = await lstat(crateDir);
      if (stat.isSymbolicLink()) {
        return {
          status: "bypass",
          reason: `symlink encountered in Rust inputs: ${folder}`,
        };
      }
      if (!stat.isDirectory()) {
        return { status: "bypass", reason: `${folder} is not a directory` };
      }
      const bypassReason = await walk(crateDir, folder);
      if (bypassReason !== null) {
        return { status: "bypass", reason: bypassReason };
      }
    } catch (error) {
      return {
        status: "bypass",
        reason: `could not walk ${folder}: ${errorMessage(error)}`,
      };
    }
  }

  files.sort(compareCodePoint);
  return { status: "ok", files };
}

/**
 * Computes a deterministic SHA-256 content key for the E2E binaries, or
 * fails closed (`status: "bypass"`) when build-affecting overrides, custom
 * Cargo configs, symlinks, or toolchain probe errors are detected.
 */
export async function computeCacheKey({
  repoRoot,
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
  arch = process.arch,
  machineName = machine(),
  osRelease = release(),
  runVersion,
}: ComputeCacheKeyOptions): Promise<CacheKeyResult> {
  const disallowedEnv = findDisallowedEnvOverride(env, platform);
  if (disallowedEnv !== null) {
    return {
      status: "bypass",
      reason: `disallowed environment override ${disallowedEnv} is set`,
    };
  }

  try {
    if (hasCustomCargoConfig({ rootDir: repoRoot, env, homeDir, platform })) {
      return {
        status: "bypass",
        reason: "custom .cargo/config* file detected",
      };
    }
  } catch (error) {
    return {
      status: "bypass",
      reason: `could not inspect Cargo configuration: ${errorMessage(error)}`,
    };
  }

  const versionRunner: ToolVersionRunner =
    runVersion ??
    ((program, args) => readToolVersion(program, args, { cwd: repoRoot, env }));

  let toolchainInputs: unknown[];
  try {
    const rustcVerbose = versionRunner("rustc", ["-vV"]);
    const host = parseRustcHost(rustcVerbose);
    if (!host) {
      return {
        status: "bypass",
        reason: "could not determine rustc host triple",
      };
    }
    const cargoVerbose = versionRunner("cargo", ["-Vv"]);
    const rustcSysroot = versionRunner("rustc", ["--print", "sysroot"]);
    const nativeTools = probeNativeTools({
      platform,
      host,
      env,
      cwd: repoRoot,
      runVersion: versionRunner,
    });
    const vcpkgRoot = readEnv(env, "VCPKG_INSTALLATION_ROOT", platform) ?? "";
    toolchainInputs = [
      CACHE_FORMAT_VERSION,
      platform,
      arch,
      machineName,
      osRelease,
      host,
      rustcVerbose,
      cargoVerbose,
      rustcSysroot,
      nativeTools,
      vcpkgRoot,
    ];
  } catch (error) {
    return {
      status: "bypass",
      reason: `could not fingerprint Rust/native toolchain: ${errorMessage(error)}`,
    };
  }

  const collected = await collectRustInputFiles(repoRoot);
  if (collected.status === "bypass") {
    return collected;
  }

  const hash = createHash("sha256");
  hash.update("toolchain\0");
  hash.update(JSON.stringify(toolchainInputs));
  hash.update("\0");

  try {
    for (const relPosix of collected.files) {
      const fullPath = join(repoRoot, ...relPosix.split("/"));
      const stat = await lstat(fullPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        return {
          status: "bypass",
          reason: `non-regular file or symlink encountered while hashing: ${relPosix}`,
        };
      }
      const contents = await readFile(fullPath);
      hash.update("file\0");
      hash.update(relPosix);
      hash.update("\0");
      hash.update(String(contents.byteLength));
      hash.update("\0");
      hash.update(contents);
      hash.update("\0");
    }
  } catch (error) {
    return {
      status: "bypass",
      reason: `could not hash Rust inputs: ${errorMessage(error)}`,
    };
  }

  return { status: "ok", key: hash.digest("hex") };
}

/** Extracts `emotiona-api` and `inspect` executable paths from Cargo JSON stdout. */
export function extractCargoExecutables(stdout: string): BuiltBinaries {
  let apiBin: string | undefined;
  let inspectBin: string | undefined;

  for (const rawLine of stdout.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line.startsWith("{")) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(parsed) || parsed["reason"] !== "compiler-artifact") {
      continue;
    }
    const executable = parsed["executable"];
    if (typeof executable !== "string" || executable.length === 0) {
      continue;
    }
    const target = parsed["target"];
    if (!isRecord(target)) continue;
    const name = target["name"];
    const kind = target["kind"];
    if (
      typeof name !== "string" ||
      !Array.isArray(kind) ||
      !kind.every((item): item is string => typeof item === "string")
    ) {
      continue;
    }
    if (name === "emotiona-api" && kind.includes("bin")) {
      apiBin = executable;
    } else if (name === "inspect" && kind.includes("example")) {
      inspectBin = executable;
    }
  }

  if (!apiBin) {
    throw new Error(
      "Cargo build JSON output did not report an executable for bin target 'emotiona-api'",
    );
  }
  if (!inspectBin) {
    throw new Error(
      "Cargo build JSON output did not report an executable for example target 'inspect'",
    );
  }
  return { apiBin, inspectBin };
}

/** Runs `cargo build` with JSON artifact messages and returns built executable paths. */
export async function buildCargoE2eBinaries(
  repoRoot: string,
  env: EnvRecord = process.env,
): Promise<BuiltBinaries> {
  const stdout = await new Promise<string>((resolveStdout, reject) => {
    const child = spawn("cargo", [...CARGO_E2E_BUILD_JSON_ARGS], {
      cwd: repoRoot,
      env: { ...env },
      stdio: ["inherit", "pipe", "inherit"],
    });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    });
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code !== 0) {
        const detail =
          signal !== null
            ? `terminated by signal ${signal}`
            : `exited with ${String(code)}`;
        reject(
          new Error(`cargo ${CARGO_E2E_BUILD_JSON_ARGS.join(" ")} ${detail}`),
        );
        return;
      }
      resolveStdout(Buffer.concat(chunks).toString("utf8"));
    });
  });

  return extractCargoExecutables(stdout);
}

async function sha256File(filePath: string): Promise<string> {
  const data = await readFile(filePath);
  return createHash("sha256").update(data).digest("hex");
}

function parseCacheEntryMeta(
  raw: string,
  expectedKey: string,
  expectedApiFile: string,
  expectedInspectFile: string,
): CacheEntryMeta | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed["version"] !== 1) return null;
  if (parsed["key"] !== expectedKey) return null;
  const createdAt = parsed["createdAt"];
  if (typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt))) {
    return null;
  }
  const binaries = parsed["binaries"];
  if (!isRecord(binaries)) return null;
  const api = binaries["api"];
  const inspect = binaries["inspect"];
  if (!isRecord(api) || !isRecord(inspect)) return null;
  if (
    api["file"] !== expectedApiFile ||
    typeof api["sha256"] !== "string" ||
    !HEX_SHA256_RE.test(api["sha256"])
  ) {
    return null;
  }
  if (
    inspect["file"] !== expectedInspectFile ||
    typeof inspect["sha256"] !== "string" ||
    !HEX_SHA256_RE.test(inspect["sha256"])
  ) {
    return null;
  }
  return {
    version: 1,
    key: expectedKey,
    createdAt,
    binaries: {
      api: { file: expectedApiFile, sha256: api["sha256"] },
      inspect: { file: expectedInspectFile, sha256: inspect["sha256"] },
    },
  };
}

async function verifyCachedBinary(
  filePath: string,
  expectedSha256: string,
  platform: NodeJS.Platform,
): Promise<boolean> {
  let stat;
  try {
    stat = await lstat(filePath);
  } catch {
    return false;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return false;
  if (platform !== "win32") {
    try {
      await access(filePath, fsConstants.X_OK);
    } catch {
      return false;
    }
  }
  const actual = await sha256File(filePath);
  return actual === expectedSha256;
}

/**
 * Verifies a cached entry's regular-file status and SHA-256 digests against
 * `meta.json`. On a valid hit, touches `meta.json` mtime for LRU tracking.
 * Returns `null` on miss or corruption (removing corrupt entries best-effort).
 */
export async function readValidCacheEntry(
  cacheRoot: string,
  key: string,
  {
    platform = process.platform,
    now = () => Date.now(),
    warn = (message: string) => console.warn(message),
  }: {
    readonly platform?: NodeJS.Platform | undefined;
    readonly now?: (() => number) | undefined;
    readonly warn?: ((message: string) => void) | undefined;
  } = {},
): Promise<BuiltBinaries | null> {
  const entryDir = join(cacheRoot, key);
  let entryStat;
  try {
    entryStat = await lstat(entryDir);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }

  const removeCorrupt = async (reason: string): Promise<null> => {
    warn(
      `[e2e-bin-cache] invalid cache entry ${key.slice(0, 12)} (${reason}); rebuilding`,
    );
    try {
      await rm(entryDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup failures (e.g., Windows file lock); rebuild will still proceed.
    }
    return null;
  };

  if (entryStat.isSymbolicLink() || !entryStat.isDirectory()) {
    return removeCorrupt("entry is not a directory");
  }

  const metaPath = join(entryDir, "meta.json");
  let metaStat;
  try {
    metaStat = await lstat(metaPath);
  } catch {
    return removeCorrupt("missing meta.json");
  }
  if (metaStat.isSymbolicLink() || !metaStat.isFile()) {
    return removeCorrupt("meta.json is not a regular file");
  }

  const expectedApiFile = apiBinaryName(platform);
  const expectedInspectFile = inspectBinaryName(platform);
  let rawMeta: string;
  try {
    rawMeta = await readFile(metaPath, "utf8");
  } catch {
    return removeCorrupt("unreadable meta.json");
  }
  const meta = parseCacheEntryMeta(
    rawMeta,
    key,
    expectedApiFile,
    expectedInspectFile,
  );
  if (!meta) {
    return removeCorrupt("malformed meta.json");
  }

  const apiBin = join(entryDir, meta.binaries.api.file);
  const inspectBin = join(entryDir, meta.binaries.inspect.file);

  const [apiValid, inspectValid] = await Promise.all([
    verifyCachedBinary(apiBin, meta.binaries.api.sha256, platform),
    verifyCachedBinary(inspectBin, meta.binaries.inspect.sha256, platform),
  ]);
  if (!apiValid || !inspectValid) {
    return removeCorrupt("binary missing or SHA-256 mismatch");
  }

  try {
    const touchTime = new Date(now());
    await utimes(metaPath, touchTime, touchTime);
  } catch {
    // Non-fatal: a locked file on Windows should not prevent reusing a valid entry.
  }

  return { apiBin, inspectBin };
}

/**
 * Stages binaries and `meta.json` in a sibling `.tmp-*` directory and atomically
 * renames it into `<cacheRoot>/<key>`, handling concurrent publish races safely.
 */
export async function publishCacheEntry({
  cacheRoot,
  key,
  binaries,
  platform = process.platform,
  now = () => Date.now(),
}: PublishCacheEntryOptions): Promise<PublishCacheEntryResult> {
  await mkdir(cacheRoot, { recursive: true });
  const entryDir = join(cacheRoot, key);
  const stageDir = join(
    cacheRoot,
    `.tmp-${key.slice(0, 12)}-${process.pid}-${randomBytes(6).toString("hex")}`,
  );
  const apiFile = apiBinaryName(platform);
  const inspectFile = inspectBinaryName(platform);

  await mkdir(stageDir, { recursive: false });
  let renamed = false;
  try {
    const stageApi = join(stageDir, apiFile);
    const stageInspect = join(stageDir, inspectFile);
    await copyFile(binaries.apiBin, stageApi);
    await copyFile(binaries.inspectBin, stageInspect);
    if (platform !== "win32") {
      await chmod(stageApi, 0o755);
      await chmod(stageInspect, 0o755);
    }

    const [apiSha256, inspectSha256] = await Promise.all([
      sha256File(stageApi),
      sha256File(stageInspect),
    ]);

    const meta: CacheEntryMeta = {
      version: 1,
      key,
      createdAt: new Date(now()).toISOString(),
      binaries: {
        api: { file: apiFile, sha256: apiSha256 },
        inspect: { file: inspectFile, sha256: inspectSha256 },
      },
    };
    await writeFile(
      join(stageDir, "meta.json"),
      `${JSON.stringify(meta, null, 2)}\n`,
      "utf8",
    );

    try {
      await rename(stageDir, entryDir);
      renamed = true;
      return { published: true, collided: false, entryDir };
    } catch (error) {
      const code = errorCode(error);
      if (code !== undefined && COLLISION_ERROR_CODES.has(code)) {
        try {
          const existing = await lstat(entryDir);
          if (existing.isDirectory()) {
            return { published: false, collided: true, entryDir };
          }
        } catch {
          // Fall through and rethrow original error if entryDir does not exist.
        }
      }
      throw error;
    }
  } finally {
    if (!renamed) {
      try {
        await rm(stageDir, { recursive: true, force: true });
      } catch {
        // Best-effort staging cleanup; pruneCache will collect stale .tmp-* dirs.
      }
    }
  }
}

/**
 * Prunes cache entries beyond the `maxEntries` (default 5) most recently used
 * and removes stale `.tmp-*` staging directories older than `staleTmpMs` (default 1h).
 * Ignores Windows file-lock errors (`EBUSY`/`EPERM`/`EACCES`).
 */
export async function pruneCache(
  cacheRoot: string,
  {
    maxEntries = DEFAULT_MAX_ENTRIES,
    staleTmpMs = DEFAULT_STALE_TMP_MS,
    nowMs = Date.now(),
    keepKey,
  }: PruneCacheOptions = {},
): Promise<void> {
  let names: string[];
  try {
    names = await readdir(cacheRoot);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return;
    throw error;
  }

  const entries: Array<{
    readonly name: string;
    readonly path: string;
    readonly mtimeMs: number;
  }> = [];

  for (const name of names) {
    const fullPath = join(cacheRoot, name);
    let stat;
    try {
      stat = await lstat(fullPath);
    } catch {
      continue;
    }

    if (name.startsWith(".tmp-")) {
      if (nowMs - stat.mtimeMs > staleTmpMs) {
        await safeRemove(fullPath);
      }
      continue;
    }

    if (!HEX_SHA256_RE.test(name) || !stat.isDirectory()) {
      continue;
    }

    let lruMs = stat.mtimeMs;
    try {
      const metaStat = await lstat(join(fullPath, "meta.json"));
      lruMs = metaStat.mtimeMs;
    } catch {
      // Fall back to directory mtime if meta.json is missing.
    }
    entries.push({ name, path: fullPath, mtimeMs: lruMs });
  }

  entries.sort((a, b) => {
    if (keepKey !== undefined) {
      if (a.name === keepKey && b.name !== keepKey) return -1;
      if (b.name === keepKey && a.name !== keepKey) return 1;
    }
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return compareCodePoint(a.name, b.name);
  });

  for (const stale of entries.slice(Math.max(0, maxEntries))) {
    await safeRemove(stale.path);
  }
}

async function safeRemove(targetPath: string): Promise<void> {
  try {
    await rm(targetPath, { recursive: true, force: true });
  } catch (error) {
    const code = errorCode(error);
    if (code !== undefined && IGNORABLE_PRUNE_ERROR_CODES.has(code)) {
      return;
    }
    throw error;
  }
}

interface WorktreeLock {
  readonly release: () => Promise<void>;
}

async function acquireWorktreeLock(
  repoRoot: string,
  nowMs: number,
): Promise<WorktreeLock | null> {
  const targetDir = join(repoRoot, "target");
  await mkdir(targetDir, { recursive: true });
  const lockPath = join(targetDir, ".emotiona-e2e-build.lock");

  const tryCreate = async (): Promise<WorktreeLock | null> => {
    const handle = await open(lockPath, "wx");
    try {
      await handle.writeFile(
        `${JSON.stringify({ pid: process.pid, startedAt: new Date(nowMs).toISOString() })}\n`,
        "utf8",
      );
    } finally {
      await handle.close();
    }
    return {
      release: async () => {
        try {
          await rm(lockPath, { force: true });
        } catch {
          // Ignore unlock errors.
        }
      },
    };
  };

  try {
    return await tryCreate();
  } catch (error) {
    if (errorCode(error) !== "EEXIST") throw error;
    // Only reclaim a lockfile that is clearly stale (> 1 hour old).
    try {
      const stat = await lstat(lockPath);
      if (nowMs - stat.mtimeMs > STALE_LOCK_MS) {
        await rm(lockPath, { force: true });
        try {
          return await tryCreate();
        } catch (retryError) {
          if (errorCode(retryError) === "EEXIST") return null;
          throw retryError;
        }
      }
    } catch {
      // Lock disappeared or could not be inspected; treat as contended.
    }
    return null;
  }
}

/**
 * Resolves cached E2E binaries or builds them via Cargo with fail-closed
 * publication safety, per-worktree locking, mid-build key verification,
 * atomic staging, and LRU pruning.
 */
export async function resolveOrBuildE2eBinaries({
  repoRoot,
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
  arch = process.arch,
  machineName = machine(),
  osRelease = release(),
  cacheRoot,
  maxEntries = DEFAULT_MAX_ENTRIES,
  staleTmpMs = DEFAULT_STALE_TMP_MS,
  runVersion,
  buildCargo,
  warn = (message: string) => console.warn(message),
  log = (message: string) => console.log(message),
  now = () => Date.now(),
}: ResolveE2eBinariesOptions): Promise<ResolvedE2eBinaries> {
  const runBuild = buildCargo ?? (() => buildCargoE2eBinaries(repoRoot, env));
  const keyOptions: ComputeCacheKeyOptions = {
    repoRoot,
    env,
    homeDir,
    platform,
    arch,
    machineName,
    osRelease,
    ...(runVersion !== undefined ? { runVersion } : {}),
  };

  const initialKey = await computeCacheKey(keyOptions);
  if (initialKey.status === "bypass") {
    warn(`[e2e-bin-cache] bypassing cache (${initialKey.reason})`);
    const built = await runBuild();
    return { ...built, source: "bypassed", reason: initialKey.reason };
  }

  const resolvedCacheRoot =
    cacheRoot ?? resolveCacheRoot({ env, homeDir, platform });

  try {
    const hit = await readValidCacheEntry(resolvedCacheRoot, initialKey.key, {
      platform,
      now,
      warn,
    });
    if (hit !== null) {
      log(
        `[e2e-bin-cache] cache hit (${initialKey.key.slice(0, 12)}) in ${resolvedCacheRoot}`,
      );
      return { ...hit, source: "cache-hit", key: initialKey.key };
    }
  } catch (error) {
    warn(
      `[e2e-bin-cache] cache lookup failed (${errorMessage(error)}); falling back to local Cargo build`,
    );
    const built = await runBuild();
    return {
      ...built,
      source: "built-unpub",
      key: initialKey.key,
      reason: errorMessage(error),
    };
  }

  let lock: WorktreeLock | null = null;
  let lockContended = false;
  try {
    lock = await acquireWorktreeLock(repoRoot, now());
    if (lock === null) {
      lockContended = true;
      warn(
        "[e2e-bin-cache] worktree build lock is held by another process; building without publishing",
      );
    }
  } catch (error) {
    lockContended = true;
    warn(
      `[e2e-bin-cache] could not acquire worktree build lock (${errorMessage(error)}); building without publishing`,
    );
  }

  try {
    const built = await runBuild();

    if (lockContended) {
      return {
        ...built,
        source: "built-unpub",
        key: initialKey.key,
        reason: "worktree build lock contended",
      };
    }

    const postBuildKey = await computeCacheKey(keyOptions);
    if (postBuildKey.status !== "ok") {
      warn(
        `[e2e-bin-cache] cache key became ineligible during build (${postBuildKey.reason}); skipping publish`,
      );
      return {
        ...built,
        source: "built-unpub",
        key: initialKey.key,
        reason: postBuildKey.reason,
      };
    }
    if (postBuildKey.key !== initialKey.key) {
      warn(
        "[e2e-bin-cache] Rust inputs changed during build; skipping cache publish",
      );
      return {
        ...built,
        source: "built-unpub",
        key: initialKey.key,
        reason: "inputs changed during build",
      };
    }

    try {
      const published = await publishCacheEntry({
        cacheRoot: resolvedCacheRoot,
        key: initialKey.key,
        binaries: built,
        platform,
        now,
      });
      await pruneCache(resolvedCacheRoot, {
        maxEntries,
        staleTmpMs,
        nowMs: now(),
        keepKey: initialKey.key,
      });
      if (published.published) {
        log(
          `[e2e-bin-cache] cached binaries (${initialKey.key.slice(0, 12)}) in ${resolvedCacheRoot}`,
        );
      } else if (published.collided) {
        log(
          `[e2e-bin-cache] cache entry (${initialKey.key.slice(0, 12)}) already published by a concurrent build`,
        );
      }
      return { ...built, source: "built-published", key: initialKey.key };
    } catch (error) {
      warn(
        `[e2e-bin-cache] could not publish cache entry (${errorMessage(error)}); continuing with local build`,
      );
      return {
        ...built,
        source: "built-unpub",
        key: initialKey.key,
        reason: errorMessage(error),
      };
    }
  } finally {
    if (lock !== null) {
      await lock.release();
    }
  }
}
