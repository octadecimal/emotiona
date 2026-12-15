import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readdirSync } from "node:fs";
import { homedir, machine, release } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

const fingerprintedEnv = new Set([
  "PATH", "HOME", "USERPROFILE", "CARGO_HOME", "CARGO_TARGET_DIR",
  "CARGO_BUILD_TARGET_DIR", "CARGO_BUILD_BUILD_DIR", "CARGO_TERM_COLOR",
  "RUSTUP_HOME", "RUSTUP_TOOLCHAIN", "VCPKG_INSTALLATION_ROOT",
]);

// Overrides may point to mutable wrappers, headers, libraries, or toolchains.
const overrides = [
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
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

function hasCustomConfig() {
  const home = homedir();
  const cargoHome = resolve(root, process.env.CARGO_HOME || join(home, ".cargo"));
  if (["config", "config.toml"].some((name) => exists(join(cargoHome, name)))) return true;

  const configPaths = [
    ".cargo/config", ".cargo/config.toml", ".rustfmt.toml", "rustfmt.toml", ".clippy.toml", "clippy.toml",
  ];
  for (let dir = resolve(root); ; dir = dirname(dir)) {
    if (configPaths.some((name) => exists(join(dir, name)))) return true;
    if (dirname(dir) === dir) break;
  }
  for (const dir of [home, process.env.XDG_CONFIG_HOME || join(home, ".config")]) {
    if (["rustfmt.toml", ".rustfmt.toml", "rustfmt/rustfmt.toml", "rustfmt/.rustfmt.toml"].some((name) => exists(join(dir, name)))) {
      return true;
    }
  }

  // Nx may load target-specific dotenv files into the task's environment.
  return readdirSync(root).some((name) => /^\.env(?:\.|$)|^\..+\.env$/.test(name));
}

function version(program, ...args) {
  const result = spawnSync(program, args, { cwd: root, encoding: "utf8", timeout: 5_000, windowsHide: true });
  if (result.status !== 0 || !result.stdout.trim()) throw new Error(`Could not identify ${program}`);
  return result.stdout.trim();
}

function nativeTools() {
  if (process.platform === "win32") {
    const vswhere = join(process.env["ProgramFiles(x86)"], "Microsoft Visual Studio/Installer/vswhere.exe");
    const installs = JSON.parse(version(vswhere, "-all", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-format", "json"));
    if (!installs.length) throw new Error("Could not identify the MSVC installation");
    return installs.map(({ installationPath, installationVersion }) => [installationPath, installationVersion]);
  }
  return [version("cc", "--version"), version("ar", "--version"), version("ld", "--version")];
}

function fingerprint() {
  const env = Object.entries(process.env).map(([name, value]) => [
    process.platform === "win32" ? name.toUpperCase() : name,
    value,
  ]);
  const hasOverride = env.some(([name]) =>
    !fingerprintedEnv.has(name) && overrides.some((pattern) => pattern.test(name)));
  if (hasOverride || hasCustomConfig()) {
    return randomUUID();
  }
  const inputs = [
    process.platform, process.arch, machine(), release(),
    env.filter(([name]) => fingerprintedEnv.has(name)).sort(),
    version("cargo", "-Vv"),
    version("rustc", "-vV"),
    version("rustc", "--print", "sysroot"),
    version("cargo", "clippy", "--version"),
    version("cargo", "fmt", "--version"),
    nativeTools(),
  ];
  return createHash("sha256").update(JSON.stringify(inputs)).digest("hex");
}

try {
  console.log(fingerprint());
} catch {
  // A new key forces Nx to run Cargo and report any errors itself.
  console.log(randomUUID());
}
