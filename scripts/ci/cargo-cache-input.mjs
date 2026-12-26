import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir, machine, release } from "node:os";
import { dirname, join, posix, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";

const defaultRoot = fileURLToPath(new URL("../../", import.meta.url));

export const FINGERPRINTED_ENV = new Set([
  "PATH", "HOME", "USERPROFILE", "CARGO_HOME", "CARGO_TARGET_DIR",
  "CARGO_BUILD_TARGET_DIR", "CARGO_BUILD_BUILD_DIR", "CARGO_TERM_COLOR",
  "RUSTUP_HOME", "RUSTUP_TOOLCHAIN", "VCPKG_INSTALLATION_ROOT",
]);

// Overrides may point to mutable wrappers, headers, libraries, or toolchains.
export const OVERRIDE_PATTERNS = [
  /^(?:CARGO_|RUST|CLIPPY_)/i,
  /^(?:(?:HOST|TARGET)_)?(?:CC|CXX|AR|RANLIB|CFLAGS|CPPFLAGS|CXXFLAGS|ARFLAGS|RANLIBFLAGS)(?:_|$)/i,
  /^(?:CRATE_CC_NO_DEFAULTS|CROSS_COMPILE|SDKROOT|MACOSX_DEPLOYMENT_TARGET|LD_|DYLD_)/i,
  /^(?:CPATH|C_INCLUDE_PATH|CPLUS_INCLUDE_PATH|LIBRARY_PATH|INCLUDE|LIB|LIBPATH|CL|_CL_|LINK|_LINK_)$/i,
  /^(?:VCINSTALLDIR|VCTOOLS|VSINSTALLDIR|WindowsSDK|UniversalCRT|UCRT)/i,
  /(?:^|_)(?:LIBSQLITE3_|SQLITE3?_|LIBSQLCIPHER_|SQLCIPHER_|OPENSSL_|VCPKG|PKG_CONFIG)/i,
];

function exists(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

function readEnv(env, name, platform = process.platform) {
  if (Object.prototype.hasOwnProperty.call(env, name)) return env[name];
  if (platform === "win32") {
    const target = name.toUpperCase();
    for (const [key, value] of Object.entries(env)) {
      if (key.toUpperCase() === target) return value;
    }
  }
  return undefined;
}

export function normalizeEnv(env = process.env, platform = process.platform) {
  return Object.entries(env)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => [platform === "win32" ? name.toUpperCase() : name, value]);
}

export function hasEnvOverride(
  env = process.env,
  {
    platform = process.platform,
    allowedEnv = FINGERPRINTED_ENV,
    patterns = OVERRIDE_PATTERNS,
  } = {},
) {
  return normalizeEnv(env, platform).some(([name]) =>
    !allowedEnv.has(name) && patterns.some((pattern) => pattern.test(name)));
}

export function hasCustomCargoConfig({
  rootDir = defaultRoot,
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
} = {}) {
  const cargoHome = resolve(rootDir, readEnv(env, "CARGO_HOME", platform) || join(homeDir, ".cargo"));
  if (["config", "config.toml"].some((name) => exists(join(cargoHome, name)))) return true;

  for (let dir = resolve(rootDir); ; dir = dirname(dir)) {
    if ([".cargo/config", ".cargo/config.toml"].some((name) => exists(join(dir, name)))) return true;
    if (dirname(dir) === dir) break;
  }
  return false;
}

// Each crate's folder and the folders between it and the root, from the root Cargo.toml.
// rustfmt and Clippy read their settings there too, and Nx loads a project's dotenv files.
function crateFolders(rootDir) {
  const manifest = join(rootDir, "Cargo.toml");
  if (!exists(manifest)) return [];
  const folders = new Set();
  // A crate with a workspace of its own is under `exclude`.
  for (const [, list] of readFileSync(manifest, "utf8").matchAll(/^(?:members|exclude)\s*=\s*\[([^\]]*)\]/gm)) {
    for (const [, member] of list.matchAll(/"([^"]+)"/g)) {
      if (member.includes("*")) throw new Error(`Cannot list the crates in ${member}`);
      for (let folder = member; folder !== "."; folder = posix.dirname(folder)) folders.add(join(rootDir, folder));
    }
  }
  if (!folders.size) throw new Error("Cargo.toml lists no crates");
  return [...folders];
}

export function hasCustomConfig({
  rootDir = defaultRoot,
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
} = {}) {
  if (hasCustomCargoConfig({ rootDir, env, homeDir, platform })) return true;

  const toolConfigPaths = [".rustfmt.toml", "rustfmt.toml", ".clippy.toml", "clippy.toml"];
  for (let dir = resolve(rootDir); ; dir = dirname(dir)) {
    if (toolConfigPaths.some((name) => exists(join(dir, name)))) return true;
    if (dirname(dir) === dir) break;
  }
  const crates = crateFolders(rootDir);
  if (crates.some((dir) => toolConfigPaths.some((name) => exists(join(dir, name))))) return true;
  for (const dir of [homeDir, readEnv(env, "XDG_CONFIG_HOME", platform) || join(homeDir, ".config")]) {
    if (["rustfmt.toml", ".rustfmt.toml", "rustfmt/rustfmt.toml", "rustfmt/.rustfmt.toml"].some((name) => exists(join(dir, name)))) {
      return true;
    }
  }

  // Nx may load target-specific dotenv files into the task's environment.
  return [rootDir, ...crates.filter(exists)].some((dir) =>
    readdirSync(dir).some((name) => /^\.env(?:\.|$)|^\..+\.env$/.test(name)));
}

export function parseRustcHost(rustcVerboseVersion) {
  const match = /^host:\s*(\S+)\s*$/m.exec(rustcVerboseVersion);
  return match?.[1] ?? null;
}

export function readToolVersion(
  program,
  args = [],
  { cwd = defaultRoot, env = process.env, timeoutMs = 5_000 } = {},
) {
  const result = spawnSync(program, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
  });
  if (result.error || result.status !== 0 || !result.stdout.trim()) {
    throw new Error(`Could not identify ${program}`);
  }
  return result.stdout.trim();
}

export function probeNativeTools({
  platform = process.platform,
  host,
  env = process.env,
  cwd = defaultRoot,
  runVersion = (program, args) => readToolVersion(program, args, { cwd, env }),
} = {}) {
  if (platform === "win32") {
    const resolvedHost = host === undefined ? parseRustcHost(runVersion("rustc", ["-vV"])) : host;
    if (!resolvedHost) throw new Error("Could not determine the Windows rustc host triple");

    if (resolvedHost.endsWith("-msvc")) {
      const programFilesX86 = readEnv(env, "ProgramFiles(x86)", platform);
      if (!programFilesX86) throw new Error("ProgramFiles(x86) is not set");
      const vswhere = win32.join(programFilesX86, "Microsoft Visual Studio", "Installer", "vswhere.exe");
      const installs = JSON.parse(runVersion(vswhere, [
        "-all", "-products", "*",
        "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
        "-format", "json",
      ]));
      if (!Array.isArray(installs) || !installs.length) {
        throw new Error("Could not identify the MSVC installation");
      }
      return installs.map(({ installationPath, installationVersion }) => {
        if (typeof installationPath !== "string" || typeof installationVersion !== "string") {
          throw new Error("Invalid MSVC installation metadata");
        }
        return [installationPath, installationVersion];
      });
    }

    if (resolvedHost.endsWith("-gnu")) {
      return [
        runVersion("gcc", ["--version"]),
        runVersion("ar", ["--version"]),
        runVersion("ld", ["--version"]),
      ];
    }

    throw new Error(`Unsupported Windows rustc host triple: ${resolvedHost}`);
  }

  return [
    runVersion("cc", ["--version"]),
    runVersion("ar", ["--version"]),
    runVersion("ld", ["--version"]),
  ];
}

export function fingerprint({
  rootDir = defaultRoot,
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
  arch = process.arch,
  machineName = machine(),
  osRelease = release(),
  runVersion = (program, args) => readToolVersion(program, args, { cwd: rootDir, env }),
} = {}) {
  try {
    if (hasEnvOverride(env, { platform }) || hasCustomConfig({ rootDir, env, homeDir, platform })) {
      return randomUUID();
    }
    const rustcVerbose = runVersion("rustc", ["-vV"]);
    const host = parseRustcHost(rustcVerbose);
    const normalizedEnv = normalizeEnv(env, platform)
      .filter(([name]) => FINGERPRINTED_ENV.has(name))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const inputs = [
      platform,
      arch,
      machineName,
      osRelease,
      normalizedEnv,
      runVersion("cargo", ["-Vv"]),
      rustcVerbose,
      runVersion("rustc", ["--print", "sysroot"]),
      runVersion("cargo", ["clippy", "--version"]),
      runVersion("cargo", ["fmt", "--version"]),
      probeNativeTools({ platform, host, env, cwd: rootDir, runVersion }),
    ];
    return createHash("sha256").update(JSON.stringify(inputs)).digest("hex");
  } catch {
    // A new key forces Nx to run Cargo and report any errors itself.
    return randomUUID();
  }
}

if (import.meta.main) {
  console.log(fingerprint());
}
