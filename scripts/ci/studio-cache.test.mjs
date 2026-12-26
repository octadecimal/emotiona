import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  mkdirSync(join(workspace, "apps/emotiona/studio"), { recursive: true });
  mkdirSync(join(workspace, "libs/shared/emotiona-consumer"), { recursive: true });
  symlinkSync(join(repo, "node_modules"), join(workspace, "node_modules"), "junction");
  mkdirSync(join(workspace, "apps/emotiona/studio/node_modules/@emotiona"), { recursive: true });
  for (const entry of readdirSync(join(repo, "apps/emotiona/studio/node_modules"))) {
    if (entry === "@emotiona" || entry === "@slotbench") continue;
    symlinkSync(
      join(repo, "apps/emotiona/studio/node_modules", entry),
      join(workspace, "apps/emotiona/studio/node_modules", entry),
      "junction",
    );
  }
  symlinkSync(
    join(workspace, "libs/shared/emotiona-consumer"),
    join(workspace, "apps/emotiona/studio/node_modules/@emotiona/consumer"),
    "junction",
  );
  for (const entry of readdirSync(join(repo, "libs/shared/emotiona-consumer/node_modules"))) {
    if (entry === "@slotbench") continue;
    mkdirSync(join(workspace, "libs/shared/emotiona-consumer/node_modules"), { recursive: true });
    symlinkSync(
      join(repo, "libs/shared/emotiona-consumer/node_modules", entry),
      join(workspace, "libs/shared/emotiona-consumer/node_modules", entry),
      "junction",
    );
  }
  mkdirSync(join(workspace, "libs/shared/lint"), { recursive: true });
  symlinkSync(join(repo, "libs/shared/lint/node_modules"), join(workspace, "libs/shared/lint/node_modules"), "junction");
  for (const user of ["apps/emotiona/studio", "libs/shared/emotiona-consumer"]) {
    mkdirSync(join(workspace, user, "node_modules/@slotbench"), { recursive: true });
    symlinkSync(join(workspace, "libs/shared/lint"), join(workspace, user, "node_modules/@slotbench/lint"), "junction");
  }

  function write(path, contents) {
    const file = join(workspace, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
  }

  for (const path of [
    "nx.json",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    ".nvmrc",
    ".gitignore",
    "apps/emotiona/api/project.json",
    "libs/emotiona/contract/project.json",
    "libs/emotiona/core/project.json",
    "libs/emotiona/export/project.json",
    "apps/emotiona/studio/project.json",
    "apps/emotiona/studio/package.json",
    "apps/emotiona/studio/.gitignore",
    "apps/emotiona/studio/.prettierignore",
    "apps/emotiona/studio/.prettierrc.json",
    "apps/emotiona/studio/eslint.config.mjs",
    "apps/emotiona/studio/module-layers.mjs",
    "apps/emotiona/studio/tsconfig.json",
    "apps/emotiona/studio/vite.config.ts",
    "apps/emotiona/studio/vitest.config.ts",
    "libs/shared/emotiona-consumer/project.json",
    "libs/shared/emotiona-consumer/package.json",
    "libs/shared/emotiona-consumer/.gitignore",
    "libs/shared/emotiona-consumer/.prettierignore",
    "libs/shared/emotiona-consumer/.prettierrc.json",
    "libs/shared/emotiona-consumer/eslint.config.mjs",
    "libs/shared/emotiona-consumer/tsconfig.json",
    "libs/shared/emotiona-consumer/tsconfig.build.json",
    "libs/shared/emotiona-consumer/vitest.config.ts",
    "libs/shared/lint/package.json",
    "libs/shared/lint/project.json",
    "libs/shared/lint/src/product-boundaries.ts",
    "tsconfig.base.json",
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
  write("apps/emotiona/studio/index.html", probeHtml);
  write("apps/emotiona/studio/sign-in.html", probeHtml);
  write("apps/emotiona/studio/verify.html", probeHtml);
  write("apps/emotiona/studio/connect.html", probeHtml);
  write("apps/emotiona/studio/src/test-setup.ts", "export {};\n");

  const contractFixture = "libs/emotiona/contract/tests/fixtures/lines-v1.json";
  const exportFixture = "libs/emotiona/export/tests/fixtures/probe.tar";
  const exportV1Fixture = "libs/emotiona/export/examples/fixtures/lines-v1.tar";
  const solarReferenceFixture = "docs/emotiona/solar-ridge/reference/runs.json";
  const solarServiceFixture = "docs/emotiona/solar-ridge/service/examples.json";
  const symbolFixture = "docs/emotiona/symbol-model/v2/examples.json";
  const reelFixture = "docs/emotiona/reel-strips/v3/examples.json";
  write(contractFixture, '{"version":1}\n');
  write(exportFixture, "probe\n");
  write(exportV1Fixture, "probe-v1\n");
  write(solarReferenceFixture, '{"runs":[]}\n');
  write(solarServiceFixture, '{"examples":[]}\n');
  write(symbolFixture, '{"examples":[]}\n');
  write(reelFixture, '{"examples":[]}\n');

  const consumerSource = "libs/shared/emotiona-consumer/src/index.ts";
  const button = "libs/shared/ui/src/button/button.css";
  write("libs/shared/ui/src/styles.css", '@import "./button/button.css";\n');
  write(button, ".button { display: flex; }\n");
  write(
    consumerSource,
    ["export function probeVersion(): number {", "  return 1;", "}", ""].join("\n"),
  );
  write(
    "libs/shared/emotiona-consumer/src/index.test.ts",
    [
      'import { readFileSync } from "node:fs";',
      'import { describe, expect, it } from "vitest";',
      'import { probeVersion } from "./index.js";',
      "",
      'describe("consumer probe", () => {',
      '  it("reads export fixture", () => {',
      "    const content = readFileSync(",
      '      "../../emotiona/export/tests/fixtures/probe.tar",',
      '      "utf8",',
      "    );",
      "    expect(probeVersion()).toBe(1);",
      '    expect(content).toContain("probe");',
      "  });",
      "});",
      "",
    ].join("\n"),
  );

  const studioSource = "apps/emotiona/studio/src/main.ts";
  write(
    studioSource,
    [
      'import { probeVersion } from "@emotiona/consumer";',
      'import lines from "../../../../libs/emotiona/contract/tests/fixtures/lines-v1.json";',
      'import reelExamples from "../../../../docs/emotiona/reel-strips/v3/examples.json";',
      'import solarRuns from "../../../../docs/emotiona/solar-ridge/reference/runs.json";',
      'import solarExamples from "../../../../docs/emotiona/solar-ridge/service/examples.json";',
      'import symbolExamples from "../../../../docs/emotiona/symbol-model/v2/examples.json";',
      "",
      "export function summarizeFixtures(): number {",
      "  return (",
      "    probeVersion() +",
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
    "apps/emotiona/studio/src/main.test.ts",
    [
      'import { describe, expect, it } from "vitest";',
      'import { summarizeFixtures } from "./main.ts";',
      "",
      'describe("probe fixtures", () => {',
      '  it("loads external fixtures", () => {',
      "    expect(summarizeFixtures()).toBe(2);",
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
    const result = execNx(["run", `emotiona-studio:${target}`, "--outputStyle=static", ...args], { env });
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);
    assert.equal(
      output.includes("Nx read the output from the cache"),
      expected === "hit",
      `emotiona-studio:${target} expected ${expected}\n${output}`,
    );
  }

  for (const target of ["format", "lint", "typecheck", "test"]) {
    run(target, "fresh");
    run(target, "hit");
    run(target, "fresh", { args: ["--skip-nx-cache"] });
  }

  // An edit of the shared lint rule invalidates lint alone.
  const lintSource = "libs/shared/lint/src/product-boundaries.ts";
  write(lintSource, `${readFileSync(join(workspace, lintSource), "utf8")}\n`);
  run("lint", "fresh");
  run("lint", "hit");
  run("typecheck", "hit");

  write(button, ".button { display: inline-flex; }\n");
  run("lint", "fresh");
  run("lint", "hit");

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
  for (const fixturePath of [contractFixture, reelFixture, button]) {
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

  // emotiona-studio:build stays uncached and its dist output does not invalidate cached Studio checks.
  run("build", "fresh");
  assert.equal(existsSync(join(workspace, "apps/emotiona/studio/dist/index.html")), true);
  assert.equal(existsSync(join(workspace, "apps/emotiona/studio/dist/verify.html")), true);
  run("build", "fresh");
  run("format", "hit");
  run("typecheck", "hit");

  // Asymmetric affected graph: Studio edits affect only studio; consumer edits affect consumer + studio; Rust and fixture edits also affect what builds on them.
  function affectedProjects(files) {
    const result = execNx(["show", "projects", "--affected", `--files=${files.join(",")}`, "--json"]);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);
    return JSON.parse(result.stdout).sort();
  }

  assert.deepEqual(affectedProjects([studioSource]), ["emotiona-studio"]);
  assert.deepEqual(affectedProjects([consumerSource]), ["emotiona-consumer", "emotiona-studio"]);
  assert.deepEqual(affectedProjects([exportFixture]), ["emotiona-api", "emotiona-consumer", "emotiona-export", "emotiona-studio"]);
  assert.deepEqual(affectedProjects([reelFixture]), ["emotiona-api", "emotiona-core", "emotiona-studio"]);
  assert.deepEqual(affectedProjects([contractFixture]), ["emotiona-api", "emotiona-contract", "emotiona-export", "emotiona-studio"]);

  function runConsumer(target, expected, { args = [], env = {} } = {}) {
    const result = execNx(["run", `emotiona-consumer:${target}`, "--outputStyle=static", ...args], { env });
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);
    assert.equal(
      output.includes("Nx read the output from the cache"),
      expected === "hit",
      `emotiona-consumer:${target} expected ${expected}\n${output}`,
    );
  }

  for (const target of ["format", "lint", "typecheck", "test"]) {
    runConsumer(target, "fresh");
    runConsumer(target, "hit");
  }
  write(exportFixture, "probe-updated\n");
  runConsumer("format", "hit");
  runConsumer("typecheck", "hit");
  runConsumer("test", "fresh");
  runConsumer("test", "hit");

  runConsumer("build", "fresh");
  assert.equal(existsSync(join(workspace, "libs/shared/emotiona-consumer/dist/index.js")), true);
  assert.equal(existsSync(join(workspace, "libs/shared/emotiona-consumer/dist/index.d.ts")), true);
  runConsumer("build", "fresh");
  runConsumer("format", "hit");
  runConsumer("typecheck", "hit");

  // No input names the lockfile, but an update of a package in it still expires every result.
  const lockfile = readFileSync(join(workspace, "pnpm-lock.yaml"), "utf8");
  const updated = lockfile.replace(/^( {2}typescript@[^:]+:\r?\n {4}resolution: \{integrity: sha512-)(.)/m, (_, start, first) => start + (first === "A" ? "B" : "A"));
  assert.notEqual(updated, lockfile);
  write("pnpm-lock.yaml", updated);
  for (const target of ["format", "lint", "typecheck", "test"]) {
    run(target, "fresh");
    runConsumer(target, "fresh");
  }
});
