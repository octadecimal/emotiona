import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, win32 } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  crateFolders,
  FINGERPRINTED_ENV,
  fingerprint,
  hasCustomCargoConfig,
  hasEnvOverride,
  parseRustcHost,
  probeNativeTools,
} from "./cargo-cache-input.mjs";
import { trackedFiles } from "./watched-paths.mjs";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const nx = fileURLToPath(import.meta.resolve("nx"));
const systemEnv = /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|COMSPEC|WINDIR|PROGRAMFILES(?:\(X86\))?|PROGRAMW6432|PROGRAMDATA|TEMP|TMP|TMPDIR|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|RUSTUP_HOME|RUSTUP_TOOLCHAIN)$/i;

test("Nx reuses Cargo verdicts and reruns them when their inputs change", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "emotiona-cargo-cache-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const workspace = join(sandbox, "workspace");
  const cargoHome = join(sandbox, "cargo-home");
  const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => systemEnv.test(name)));
  mkdirSync(workspace);
  symlinkSync(join(repo, "node_modules"), join(workspace, "node_modules"), "junction");

  function write(path, contents) {
    const file = join(workspace, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
  }

  // The real Nx targets run against a tiny offline Cargo workspace.
  const crates = ["apps/emotiona/api", "libs/emotiona/contract", "libs/emotiona/core", "libs/emotiona/export"];
  const projects = crates.map((crate) => `${crate}/project.json`);
  for (const path of ["nx.json", ...projects, "rust-toolchain.toml", ".gitignore", "scripts/ci"]) {
    cpSync(join(repo, path), join(workspace, path), { recursive: true });
  }
  write("package.json", '{"name":"probe","private":true}');
  write("Cargo.toml", `[workspace]\nresolver = "3"\nmembers = ${JSON.stringify(crates)}\n`);
  let lock = "version = 4\n";
  for (const crate of crates) {
    const name = `emotiona-${crate.split("/").at(-1)}`;
    const api = name === "emotiona-api";
    write(`${crate}/Cargo.toml`, `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2024"\n`
      + (api ? '\n[dependencies]\nemotiona-contract = { path = "../../../libs/emotiona/contract" }\n' : ""));
    write(`${crate}/src/lib.rs`, "pub fn ready() -> bool {\n    true\n}\n");
    lock += `\n[[package]]\nname = "${name}"\nversion = "0.1.0"\n${api ? 'dependencies = [\n "emotiona-contract",\n]\n' : ""}`;
  }
  write("Cargo.lock", lock);
  const source = "apps/emotiona/api/src/lib.rs";
  const dependency = "libs/emotiona/contract/src/lib.rs";
  const integration = "apps/emotiona/api/tests/reference.rs";
  write(
    integration,
    'const REFERENCE: &str = include_str!("../../../../docs/emotiona/solar-ridge/reference/runs.json");\n'
      + 'const REELS: &str = include_str!("../../../../docs/emotiona/reel-strips/v3/examples.json");\n\n'
      + "#[test]\nfn has_reference() {\n    assert!(!REFERENCE.is_empty());\n    assert!(!REELS.is_empty());\n}\n",
  );
  const fixture = "docs/emotiona/solar-ridge/reference/runs.json";
  write(fixture, "{}\n");
  const reelFixture = "docs/emotiona/reel-strips/v3/examples.json";
  write(reelFixture, "{}\n");

  function run(target, expected, { args = [], env = {} } = {}) {
    const result = spawnSync(process.execPath, [
      nx,
      "run", `emotiona-api:${target}`, "--outputStyle=static", ...args,
    ], {
      cwd: workspace,
      env: {
        ...baseEnv,
        CARGO_TERM_COLOR: "never",
        CARGO_HOME: cargoHome,
        CARGO_TARGET_DIR: join(workspace, "target"),
        CARGO_BUILD_TARGET_DIR: join(workspace, "target"),
        CARGO_BUILD_BUILD_DIR: join(workspace, "target"),
        NX_CACHE_DIRECTORY: join(sandbox, "nx-cache"),
        NX_WORKSPACE_DATA_DIRECTORY: join(sandbox, "nx-workspace-data"),
        NX_DAEMON: "false",
        NX_NO_CLOUD: "true",
        NX_SKIP_NX_CACHE: "false",
        NX_DISABLE_NX_CACHE: "false",
        FORCE_COLOR: "0",
        ...env,
      },
      encoding: "utf8",
      timeout: 60_000,
    });
    assert.ifError(result.error);
    const output = `${result.stdout}\n${result.stderr}`;
    if (expected === "failure") {
      assert.equal(result.status, 1, output);
      assert.match(output, /utf-8/i);
      return;
    }
    assert.equal(result.status, 0, output);
    assert.equal(output.includes("Nx read the output from the cache"), expected === "hit", `${target} expected ${expected}\n${output}`);
  }

  for (const target of ["format", "lint", "typecheck"]) {
    run(target, "fresh");
    run(target, "hit");
    run(target, "fresh", { args: ["--skip-nx-cache"] });
  }

  rmSync(join(workspace, "target"), { recursive: true, force: true });
  run("typecheck", "hit");
  assert.equal(existsSync(join(workspace, "target")), false);

  for (const path of [source, dependency, integration, "Cargo.toml", "apps/emotiona/api/Cargo.toml", "Cargo.lock", "rust-toolchain.toml", fixture, reelFixture]) {
    write(path, Buffer.concat([readFileSync(join(workspace, path)), Buffer.from("\n")]));
    run("typecheck", "fresh");
    run("typecheck", "hit");
  }

  for (const override of [
    { RUSTFLAGS: "-D warnings" },
    { CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUSTFLAGS: "-D warnings" },
    { LIBSQLITE3_FLAGS: "-DSQLITE_ENABLE_FTS5" },
  ]) {
    run("typecheck", "fresh", { env: override });
    run("typecheck", "fresh", { env: override });
  }
  const color = { CARGO_TERM_COLOR: "auto" };
  run("typecheck", "fresh", { env: color });
  run("typecheck", "hit", { env: color });

  for (const location of [".cargo/config.toml", "../.cargo/config.toml", "../cargo-home/config"]) {
    write(location, "[build]\njobs = 1\n");
    run("typecheck", "fresh");
    run("typecheck", "fresh");
    rmSync(join(workspace, location));
    run("typecheck", "hit");
  }

  write(fixture, Buffer.from([0xff]));
  run("typecheck", "failure");
  run("typecheck", "failure");

  write(fixture, "{}\n");
  for (const target of ["test", "build"]) {
    run(target, "fresh");
    run(target, "fresh");
  }
});

test("parseRustcHost extracts host triples across LF and CRLF output", () => {
  assert.equal(
    parseRustcHost("rustc 1.97.1\nbinary: rustc\nhost: x86_64-pc-windows-gnu\nrelease: 1.97.1\n"),
    "x86_64-pc-windows-gnu",
  );
  assert.equal(
    parseRustcHost("rustc 1.97.1\r\nhost: x86_64-pc-windows-msvc\r\nrelease: 1.97.1\r\n"),
    "x86_64-pc-windows-msvc",
  );
  assert.equal(parseRustcHost("rustc 1.97.1\nrelease: 1.97.1\n"), null);
});

test("probeNativeTools resolves Windows GNU toolchains without vswhere or ProgramFiles(x86)", () => {
  const calls = [];
  const result = probeNativeTools({
    platform: "win32",
    host: "x86_64-pc-windows-gnu",
    env: {},
    runVersion(program, args) {
      calls.push([program, args]);
      return `${program} 14.2.0`;
    },
  });
  assert.deepEqual(calls, [
    ["gcc", ["--version"]],
    ["ar", ["--version"]],
    ["ld", ["--version"]],
  ]);
  assert.deepEqual(result, ["gcc 14.2.0", "ar 14.2.0", "ld 14.2.0"]);

  assert.throws(
    () => probeNativeTools({
      platform: "win32",
      host: "x86_64-pc-windows-gnu",
      env: {},
      runVersion(program) {
        if (program === "ld") throw new Error("Could not identify ld");
        return `${program} 14.2.0`;
      },
    }),
    /Could not identify ld/,
  );
});

test("probeNativeTools resolves Windows MSVC via vswhere and fails closed when unavailable", () => {
  const calls = [];
  const expectedVswhere = win32.join("C:\\Program Files (x86)", "Microsoft Visual Studio", "Installer", "vswhere.exe");
  const result = probeNativeTools({
    platform: "win32",
    host: "x86_64-pc-windows-msvc",
    env: { "PROGRAMFILES(X86)": "C:\\Program Files (x86)" },
    runVersion(program, args) {
      calls.push([program, args]);
      return JSON.stringify([
        { installationPath: "C:\\VS\\2022", installationVersion: "17.12.0" },
      ]);
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], expectedVswhere);
  assert.deepEqual(result, [["C:\\VS\\2022", "17.12.0"]]);

  assert.throws(
    () => probeNativeTools({
      platform: "win32",
      host: "x86_64-pc-windows-msvc",
      env: {},
      runVersion() {
        throw new Error("should not run");
      },
    }),
    /ProgramFiles\(x86\)/,
  );

  assert.throws(
    () => probeNativeTools({
      platform: "win32",
      host: "x86_64-pc-windows-msvc",
      env: { "ProgramFiles(x86)": "C:\\Program Files (x86)" },
      runVersion() {
        return "[]";
      },
    }),
    /MSVC installation/,
  );
});

test("probeNativeTools fails closed on unknown Windows triples and keeps Unix cc/ar/ld probes", () => {
  let called = false;
  for (const host of ["x86_64-pc-windows-gnullvm", "x86_64-unknown-none", null]) {
    assert.throws(
      () => probeNativeTools({
        platform: "win32",
        host,
        env: { "ProgramFiles(x86)": "C:\\Program Files (x86)" },
        runVersion() {
          called = true;
          return "";
        },
      }),
      /Unsupported Windows rustc host triple|Could not determine the Windows rustc host triple/,
    );
  }
  assert.equal(called, false);

  for (const platform of ["linux", "darwin"]) {
    const calls = [];
    const result = probeNativeTools({
      platform,
      env: {},
      runVersion(program, args) {
        calls.push([program, args]);
        return `${program} 1.0`;
      },
    });
    assert.deepEqual(calls, [
      ["cc", ["--version"]],
      ["ar", ["--version"]],
      ["ld", ["--version"]],
    ]);
    assert.deepEqual(result, ["cc 1.0", "ar 1.0", "ld 1.0"]);
  }
});

test("fingerprint is deterministic on Windows GNU and fails closed to random UUIDs on unknown triples or overrides", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "emotiona-cargo-fp-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const rootDir = join(sandbox, "workspace");
  const homeDir = join(sandbox, "home");
  mkdirSync(rootDir);
  mkdirSync(homeDir);

  function fakeRunner(host) {
    return (program, args) => {
      if (program === "rustc" && args[0] === "-vV") return `rustc 1.97.1\nhost: ${host}\n`;
      return `${program} ${args.join(" ")}`.trim();
    };
  }

  const baseOptions = {
    rootDir,
    homeDir,
    env: { PATH: "C:\\mingw64\\bin", CARGO_HOME: join(sandbox, "cargo-home") },
    platform: "win32",
    arch: "x64",
    machineName: "x86_64",
    osRelease: "10.0.22631",
  };

  const gnuA = fingerprint({ ...baseOptions, runVersion: fakeRunner("x86_64-pc-windows-gnu") });
  const gnuB = fingerprint({ ...baseOptions, runVersion: fakeRunner("x86_64-pc-windows-gnu") });
  assert.match(gnuA, /^[0-9a-f]{64}$/);
  assert.equal(gnuA, gnuB);

  const unknownA = fingerprint({ ...baseOptions, runVersion: fakeRunner("x86_64-pc-windows-gnullvm") });
  const unknownB = fingerprint({ ...baseOptions, runVersion: fakeRunner("x86_64-pc-windows-gnullvm") });
  assert.notEqual(unknownA, unknownB);

  const overrideA = fingerprint({
    ...baseOptions,
    env: { ...baseOptions.env, RUSTFLAGS: "-D warnings" },
    runVersion: fakeRunner("x86_64-pc-windows-gnu"),
  });
  const overrideB = fingerprint({
    ...baseOptions,
    env: { ...baseOptions.env, RUSTFLAGS: "-D warnings" },
    runVersion: fakeRunner("x86_64-pc-windows-gnu"),
  });
  assert.notEqual(overrideA, overrideB);
});

test("settings in a crate's folder, or above it, make every fingerprint new", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "emotiona-crate-settings-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const rootDir = join(sandbox, "workspace");
  const homeDir = join(sandbox, "home");
  for (const dir of [homeDir, join(rootDir, "apps/emotiona/studio")]) mkdirSync(dir, { recursive: true });
  for (const crate of ["apps/emotiona/api", "libs/emotiona/core"]) {
    mkdirSync(join(rootDir, crate), { recursive: true });
    writeFileSync(join(rootDir, crate, "Cargo.toml"), "\n");
  }
  // Studio is no crate, so its settings leave the Cargo results alone.
  writeFileSync(join(rootDir, "apps/emotiona/studio/.env"), "\n");
  const options = { rootDir, homeDir, env: {}, platform: "linux", runVersion: (program, args) => `${program} ${args.join(" ")}` };
  const settled = () => fingerprint(options) === fingerprint(options);
  assert.equal(settled(), true);
  for (const path of [
    "apps/emotiona/api/.env", "apps/emotiona/api/.env.local", "apps/emotiona/api/.lint.env", "apps/emotiona/.env",
    "libs/emotiona/core/rustfmt.toml", "libs/emotiona/.rustfmt.toml", "libs/clippy.toml", "apps/emotiona/.clippy.toml",
  ]) {
    writeFileSync(join(rootDir, path), "\n");
    assert.equal(settled(), false, path);
    rmSync(join(rootDir, path));
    assert.equal(settled(), true, `without ${path}`);
  }
  // It finds every crate in this repository that is an Nx project.
  const files = trackedFiles(repo);
  const crates = files.filter((path) => path.endsWith("/Cargo.toml") && files.includes(path.replace("Cargo.toml", "project.json")));
  assert.ok(crates.length > 4);
  const folders = crateFolders(resolve(repo));
  for (const crate of crates) assert.ok(folders.includes(dirname(join(repo, crate))), crate);
});

test("exported override and custom Cargo config helpers support parameterized consumers", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "emotiona-cargo-helpers-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const rootDir = join(sandbox, "workspace");
  const homeDir = join(sandbox, "home");
  const cargoHome = join(sandbox, "cargo-home");
  mkdirSync(rootDir);
  mkdirSync(homeDir);
  mkdirSync(cargoHome);

  assert.equal(hasEnvOverride({ PATH: "/usr/bin", CARGO_TARGET_DIR: "/tmp/t" }, { platform: "linux" }), false);
  assert.equal(hasEnvOverride({ HOST_CC: "clang" }, { platform: "linux" }), true);

  const strictAllowed = new Set([...FINGERPRINTED_ENV].filter((name) => name !== "CARGO_TARGET_DIR"));
  assert.equal(
    hasEnvOverride({ CARGO_TARGET_DIR: "/tmp/t" }, { platform: "linux", allowedEnv: strictAllowed }),
    true,
  );

  writeFileSync(join(rootDir, ".env.local"), "FOO=bar\n");
  writeFileSync(join(rootDir, "rustfmt.toml"), "max_width = 100\n");
  assert.equal(hasCustomCargoConfig({ rootDir, homeDir, env: { CARGO_HOME: cargoHome } }), false);

  mkdirSync(join(rootDir, ".cargo"));
  writeFileSync(join(rootDir, ".cargo/config.toml"), "[build]\njobs = 1\n");
  assert.equal(hasCustomCargoConfig({ rootDir, homeDir, env: { CARGO_HOME: cargoHome } }), true);
});
