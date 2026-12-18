import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const nx = fileURLToPath(import.meta.resolve("nx"));
const systemEnv = /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|COMSPEC|WINDIR|PROGRAMFILES(?:\(X86\))?|PROGRAMW6432|PROGRAMDATA|TEMP|TMP|TMPDIR|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA)$/i;

test("Nx caches Studio checks, invalidates on source and fixture edits, resolves asymmetric affected projects, and leaves build uncached", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "emotiona-studio-cache-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const workspace = join(sandbox, "workspace");
  const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => systemEnv.test(name)));
  mkdirSync(join(workspace, "apps/studio"), { recursive: true });
  symlinkSync(join(repo, "node_modules"), join(workspace, "node_modules"), "junction");
  symlinkSync(join(repo, "apps/studio/node_modules"), join(workspace, "apps/studio/node_modules"), "junction");

  function write(path, contents) {
    const file = join(workspace, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
  }

  for (const path of [
    "nx.json",
    "project.json",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    ".nvmrc",
    ".gitignore",
    "apps/studio/project.json",
    "apps/studio/package.json",
    "apps/studio/.gitignore",
    "apps/studio/.prettierignore",
    "apps/studio/.prettierrc.json",
    "apps/studio/eslint.config.mjs",
    "apps/studio/tsconfig.json",
    "apps/studio/vite.config.ts",
    "apps/studio/vitest.config.ts",
  ]) {
    cpSync(join(repo, path), join(workspace, path), { recursive: true });
  }

  const probeHtml = [
    "<!doctype html>",
    '<html lang="en">',
    "  <head>",
    '    <meta charset="UTF-8" />',
    "    <title>Probe</title>",
    "  </head>",
    "  <body>",
    '    <script type="module" src="/src/main.ts"></script>',
    "  </body>",
    "</html>",
    "",
  ].join("\n");
  write("apps/studio/index.html", probeHtml);
  write("apps/studio/sign-in.html", probeHtml);
  write("apps/studio/src/test-setup.ts", "export {};\n");

  const contractFixture = "crates/emotiona-contract/tests/fixtures/lines-v1.json";
  const solarReferenceFixture = "docs/solar-ridge/reference/runs.json";
  const solarServiceFixture = "docs/solar-ridge/service/examples.json";
  const symbolFixture = "docs/symbol-model/v2/examples.json";
  const reelFixture = "docs/reel-strips/v3/examples.json";
  write(contractFixture, '{"version":1}\n');
  write(solarReferenceFixture, '{"runs":[]}\n');
  write(solarServiceFixture, '{"examples":[]}\n');
  write(symbolFixture, '{"examples":[]}\n');
  write(reelFixture, '{"examples":[]}\n');

  const studioSource = "apps/studio/src/main.ts";
  write(
    studioSource,
    [
      'import lines from "../../../crates/emotiona-contract/tests/fixtures/lines-v1.json";',
      'import reelExamples from "../../../docs/reel-strips/v3/examples.json";',
      'import solarRuns from "../../../docs/solar-ridge/reference/runs.json";',
      'import solarExamples from "../../../docs/solar-ridge/service/examples.json";',
      'import symbolExamples from "../../../docs/symbol-model/v2/examples.json";',
      "",
      "export function summarizeFixtures(): number {",
      "  return (",
      "    lines.version +",
      "    reelExamples.examples.length +",
      "    solarRuns.runs.length +",
      "    solarExamples.examples.length +",
      "    symbolExamples.examples.length",
      "  );",
      "}",
      "",
    ].join("\n"),
  );
  write(
    "apps/studio/src/main.test.ts",
    [
      'import { describe, expect, it } from "vitest";',
      'import { summarizeFixtures } from "./main.ts";',
      "",
      'describe("probe fixtures", () => {',
      '  it("loads external fixtures", () => {',
      "    expect(summarizeFixtures()).toBe(1);",
      "  });",
      "});",
      "",
    ].join("\n"),
  );

  function execNx(args, { env = {} } = {}) {
    const result = spawnSync(process.execPath, [nx, ...args], {
      cwd: workspace,
      env: {
        ...baseEnv,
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
    return result;
  }

  function run(target, expected, { args = [], env = {} } = {}) {
    const result = execNx(["run", `studio:${target}`, "--outputStyle=static", ...args], { env });
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);
    assert.equal(
      output.includes("Nx read the output from the cache"),
      expected === "hit",
      `studio:${target} expected ${expected}\n${output}`,
    );
  }

  for (const target of ["format", "lint", "typecheck", "test"]) {
    run(target, "fresh");
    run(target, "hit");
    run(target, "fresh", { args: ["--skip-nx-cache"] });
  }

  // Studio source changes invalidate format, lint, typecheck, and test.
  write(
    studioSource,
    readFileSync(join(workspace, studioSource), "utf8").replace(
      "export function summarizeFixtures(): number {",
      "// studio source edit\nexport function summarizeFixtures(): number {",
    ),
  );
  for (const target of ["format", "lint", "typecheck", "test"]) {
    run(target, "fresh");
    run(target, "hit");
  }

  // External fixture edits invalidate typecheck/test without invalidating format.
  for (const fixturePath of [contractFixture, reelFixture]) {
    write(fixturePath, `${readFileSync(join(workspace, fixturePath), "utf8")}\n`);
    run("format", "hit");
    run("typecheck", "fresh");
    run("typecheck", "hit");
    run("test", "fresh");
    run("test", "hit");
  }
  for (const fixturePath of [solarReferenceFixture, solarServiceFixture, symbolFixture]) {
    write(fixturePath, `${readFileSync(join(workspace, fixturePath), "utf8")}\n`);
    run("typecheck", "fresh");
    run("typecheck", "hit");
  }

  // studio:build stays uncached and its dist output does not invalidate cached Studio checks.
  run("build", "fresh");
  assert.equal(existsSync(join(workspace, "apps/studio/dist/index.html")), true);
  run("build", "fresh");
  run("format", "hit");
  run("typecheck", "hit");

  // Asymmetric affected graph: Studio edits affect only studio; Rust/fixture edits affect both.
  function affectedProjects(files) {
    const result = execNx(["show", "projects", "--affected", `--files=${files.join(",")}`, "--json"]);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);
    return JSON.parse(result.stdout).sort();
  }

  assert.deepEqual(affectedProjects([studioSource]), ["studio"]);
  assert.deepEqual(affectedProjects([reelFixture]), ["rust-workspace", "studio"]);
  assert.deepEqual(affectedProjects([contractFixture]), ["rust-workspace", "studio"]);
});
