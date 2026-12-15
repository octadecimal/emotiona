import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const nx = fileURLToPath(import.meta.resolve("nx"));
const systemEnv = /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|COMSPEC|WINDIR|PROGRAMFILES(?:\(X86\))?|PROGRAMW6432|PROGRAMDATA|TEMP|TMP|TMPDIR|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|RUSTUP_HOME)$/i;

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
  for (const path of ["nx.json", "project.json", "rust-toolchain.toml", ".gitignore", "scripts/ci"]) {
    cpSync(join(repo, path), join(workspace, path), { recursive: true });
  }
  write("package.json", '{"name":"probe","private":true}');
  write("Cargo.toml", '[workspace]\nresolver = "3"\nmembers = ["crates/probe"]\n');
  write("Cargo.lock", 'version = 4\n\n[[package]]\nname = "probe"\nversion = "0.1.0"\n');
  write("crates/probe/Cargo.toml", '[package]\nname = "probe"\nversion = "0.1.0"\nedition = "2024"\n');
  const source = "crates/probe/src/lib.rs";
  write(source, "pub fn ready() -> bool {\n    true\n}\n");
  const integration = "crates/probe/tests/reference.rs";
  write(integration, 'const REFERENCE: &str = include_str!("../../../docs/solar-ridge/reference/runs.json");\n\n#[test]\nfn has_reference() {\n    assert!(!REFERENCE.is_empty());\n}\n');
  const fixture = "docs/solar-ridge/reference/runs.json";
  write(fixture, "{}\n");

  function run(target, expected, { args = [], env = {} } = {}) {
    const result = spawnSync(process.execPath, [
      nx,
      "run", `rust-workspace:${target}`, "--outputStyle=static", ...args,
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

  for (const path of [source, integration, "Cargo.toml", "crates/probe/Cargo.toml", "Cargo.lock", "rust-toolchain.toml", fixture]) {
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
