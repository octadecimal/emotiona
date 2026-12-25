import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";
import { createRemoteJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { createCacheService, githubAuthorization } from "./remote-cache-service.mjs";

const exec = promisify(execFile);
const client = fileURLToPath(new URL("./remote-cache-client.mjs", import.meta.url));
const repo = fileURLToPath(new URL("../../", import.meta.url));
const modules = join(repo, "node_modules");
const systemEnv = /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|COMSPEC|WINDIR|TEMP|TMP|TMPDIR|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMFILES(?:\(X86\))?|PROGRAMW6432|RUSTUP_HOME)$/i;
const cleanups = new WeakMap();

function cleanup(t, callback) {
  if (!cleanups.has(t)) {
    const callbacks = [];
    cleanups.set(t, callbacks);
    t.after(async () => {
      for (const dispose of callbacks.reverse()) await dispose();
    });
  }
  cleanups.get(t).push(callback);
}

async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanup(t, async () => {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  });
  return `http://127.0.0.1:${server.address().port}`;
}

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "emotiona-remote-cache-"));
  cleanup(t, () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function baseWorkspace(t) {
  const dir = scratch(t);
  symlinkSync(modules, join(dir, "node_modules"), "junction");
  writeFileSync(join(dir, "nx.json"), '{"neverConnectToCloud":true}');
  writeFileSync(join(dir, "package.json"), '{"name":"cache-test","private":true}');
  return dir;
}

function workspace(t, fail = false) {
  const dir = baseWorkspace(t);
  mkdirSync(join(dir, "probe"));
  writeFileSync(join(dir, "probe/project.json"), JSON.stringify({
    name: "probe",
    targets: { check: { command: "node probe/check.mjs", cache: true, inputs: ["{projectRoot}/check.mjs"], outputs: [] } },
  }));
  writeFileSync(join(dir, "probe/check.mjs"), `
    import { appendFileSync } from "node:fs";
    appendFileSync("executed", "ran\\n");
    console.log("probe task");
    process.exit(${fail ? 1 : 0});
  `);
  return dir;
}

async function run(dir, env = {}, args = [], target = "probe:check") {
  try {
    const { stdout, stderr } = await exec(process.execPath, [
      client, "run", target, "--outputStyle=static", ...args,
    ], {
      cwd: dir,
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([name]) => systemEnv.test(name))),
        NX_DAEMON: "false",
        NX_ISOLATE_PLUGINS: "false",
        NX_NO_CLOUD: "true",
        FORCE_COLOR: "0",
        ...env,
      },
      timeout: 25_000,
    });
    return { code: 0, output: stdout + stderr };
  } catch (error) {
    if (!Number.isInteger(error.code)) throw error;
    return { code: error.code, output: error.stdout + error.stderr };
  }
}

const claims = {
  iss: "https://token.actions.githubusercontent.com",
  aud: "emotiona-nx-cache",
  repository: "octadecimal/slotbench",
  repository_id: "123456789",
  event_name: "push",
  ref: "refs/heads/main",
  ref_type: "branch",
  ref_protected: "true",
  workflow_ref: "octadecimal/slotbench/.github/workflows/ci.yml@refs/heads/main",
  job_workflow_ref: "octadecimal/slotbench/.github/workflows/ci.yml@refs/heads/main",
};

async function identity(t) {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...await exportJWK(publicKey), kid: "test-key", alg: "RS256" };
  let mint;
  let requests = 0;
  const sign = (overrides = {}, key = privateKey) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ iat: now, nbf: now, exp: now + 300, ...claims, ...overrides })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" }).sign(key);
  };
  mint = sign;
  const issuer = await listen(t, createServer(async (req, res) => {
    if (req.url === "/jwks") return res.end(JSON.stringify({ keys: [jwk] }));
    requests += 1;
    const requestUrl = new URL(req.url, "http://127.0.0.1");
    assert.equal(requestUrl.searchParams.get("audience"), "emotiona-nx-cache");
    assert.equal(req.headers.authorization, "Bearer test-request");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ value: await mint() }));
  }));
  return {
    sign,
    get requests() { return requests; },
    useMint(callback) { mint = callback; },
    authorize: githubAuthorization({
      repositoryId: "123456789", keys: createRemoteJWKSet(new URL("/jwks", issuer)),
    }),
    env: {
      ACTIONS_ID_TOKEN_REQUEST_URL: `${issuer}/token?original=1`,
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: "test-request",
      GITHUB_EVENT_NAME: "push",
      GITHUB_REPOSITORY: "octadecimal/slotbench",
      GITHUB_REF: "refs/heads/main",
      GITHUB_REF_PROTECTED: "true",
    },
  };
}

async function expectRun(dir, env, expected, args) {
  const result = await run(dir, env, args);
  assert.equal(result.code, expected === "fail" ? 1 : 0, result.output);
  assert.equal(existsSync(join(dir, "executed")), expected !== "hit", result.output);
  assert.match(result.output, /probe task/);
  if (expected !== "hit") assert.equal(readFileSync(join(dir, "executed"), "utf8"), "ran\n", result.output);
}

function transfer(endpoint, jwt, hash, body) {
  return fetch(`${endpoint}/v1/cache/${hash}`, {
    headers: { authorization: `Bearer ${jwt}` },
    method: body ? "PUT" : "GET",
    body,
  });
}

test("authenticated Nx checks reuse a successful result across separate workspaces", async (t) => {
  const id = await identity(t);
  const directory = scratch(t);
  const endpoint = await listen(t, createCacheService({ directory, authorize: id.authorize }));
  const env = { ...id.env, EMOTIONA_CACHE_URL: endpoint };
  await expectRun(workspace(t), env, "fresh");
  assert.equal(readdirSync(directory).filter((name) => name !== ".lock").length, 1);
  await expectRun(workspace(t), env, "hit");
  const before = id.requests;
  await expectRun(workspace(t), env, "fresh", ["--skip-nx-cache"]);
  await expectRun(workspace(t), { ...env, EMOTIONA_CACHE_URL: "" }, "fresh");
  await expectRun(workspace(t), { ...env, ACTIONS_ID_TOKEN_REQUEST_TOKEN: "" }, "fresh");
  await expectRun(workspace(t), { ...env, GITHUB_EVENT_NAME: "pull_request" }, "fresh");
  assert.equal(id.requests, before);
});

test("the real Cargo format target can restore an outputless verdict on a fresh workspace", async (t) => {
  const id = await identity(t);
  const directory = scratch(t);
  const endpoint = await listen(t, createCacheService({ directory, authorize: id.authorize }));
  const env = {
    ...id.env,
    EMOTIONA_CACHE_URL: endpoint,
    CARGO_HOME: scratch(t),
    CARGO_TERM_COLOR: "never",
  };
  function cargoWorkspace() {
    const dir = baseWorkspace(t);
    mkdirSync(join(dir, "scripts/ci"), { recursive: true });
    mkdirSync(join(dir, "libs/emotiona/core/src"), { recursive: true });
    for (const file of ["libs/emotiona/core/project.json", "rust-toolchain.toml", "scripts/ci/cargo-cache-input.mjs"]) {
      copyFileSync(join(repo, file), join(dir, file));
    }
    writeFileSync(join(dir, "Cargo.toml"), '[workspace]\nresolver = "3"\nmembers = ["libs/emotiona/core"]\n');
    writeFileSync(join(dir, "libs/emotiona/core/Cargo.toml"), '[package]\nname = "emotiona-core"\nversion = "0.1.0"\nedition = "2024"\n');
    writeFileSync(join(dir, "libs/emotiona/core/src/lib.rs"), "pub fn ready() -> bool {\n    true\n}\n");
    return dir;
  }
  const cold = await run(cargoWorkspace(), env, [], "emotiona-core:format");
  assert.equal(cold.code, 0, cold.output);
  assert.match(cold.output, /cargo fmt -p emotiona-core --check/);
  assert.equal(readdirSync(directory).filter((name) => name !== ".lock").length, 1);
  const warm = await run(cargoWorkspace(), env, [], "emotiona-core:format");
  assert.equal(warm.code, 0, warm.output);
  assert.match(warm.output, /Nx read the output from the cache/);
});

test("only a verified protected main push from the approved workflow can access the service", async (t) => {
  const id = await identity(t);
  const endpoint = await listen(t, createCacheService({ directory: scratch(t), authorize: id.authorize }));
  const artifact = checkArtifact();
  const token = await id.sign();
  assert.equal((await transfer(endpoint, token, "41", artifact)).status, 200);
  for (const invalid of [
    { event_name: "pull_request" },
    { event_name: "pull_request_target" },
    { repository: "fork/slotbench" },
    { repository_id: "555" },
    { ref: "refs/heads/example" },
    { ref_protected: "false" },
    { ref_protected: undefined },
    { workflow_ref: "octadecimal/slotbench/.github/workflows/other.yml@refs/heads/main" },
    { job_workflow_ref: "another/repo/.github/workflows/ci.yml@refs/heads/main" },
    { iss: "https://example.invalid" },
    { aud: "another-service" },
    { exp: 1 },
  ]) {
    const rejected = await id.sign(invalid);
    assert.equal((await transfer(endpoint, rejected, "41")).status, 401, JSON.stringify(invalid));
    assert.equal((await transfer(endpoint, rejected, "42", artifact)).status, 401, JSON.stringify(invalid));
  }
  const fakeKey = (await generateKeyPair("RS256")).privateKey;
  assert.equal((await transfer(endpoint, await id.sign({}, fakeKey), "42", artifact)).status, 401);
  assert.equal((await fetch(`${endpoint}/v1/cache/41`)).status, 401);
  assert.equal((await transfer(endpoint, token, "42")).status, 404);
});

test("revoked credentials on either transfer and a read-only miss leave task exit status intact", async (t) => {
  const id = await identity(t);
  const directory = scratch(t);
  let readOnly = false;
  const endpoint = await listen(t, createCacheService({
    directory,
    authorize: async (header) => {
      const access = await id.authorize(header);
      return access && readOnly ? "read" : access;
    },
  }));
  const env = { ...id.env, EMOTIONA_CACHE_URL: endpoint };
  id.useMint(() => id.sign({ exp: 1 }));
  await expectRun(workspace(t), env, "fresh");
  await expectRun(workspace(t, true), env, "fail");

  // GET gets a valid token, then authorization expires before the upload.
  const before = id.requests;
  id.useMint(() => id.sign(id.requests > before + 1 ? { exp: 1 } : {}));
  await expectRun(workspace(t), env, "fresh");
  assert.equal(id.requests, before + 2);

  id.useMint(() => id.sign());
  readOnly = true;
  const beforeReadOnly = id.requests;
  await expectRun(workspace(t), env, "fresh");
  assert.equal(id.requests, beforeReadOnly + 1);
  assert.equal((await transfer(endpoint, await id.sign(), "123", checkArtifact())).status, 403);
  assert.deepEqual(readdirSync(directory), [".lock"]);
});

test("partial, invalid and stalled responses each fall back before Nx gets an archive", async (t) => {
  const id = await identity(t);
  let scenario = "invalid";
  const endpoint = await listen(t, createServer(async (req, res) => {
    assert.equal(await id.authorize(req.headers.authorization), "write");
    if (req.method === "PUT") return res.writeHead(507).end();
    const body = scenario === "invalid" ? checkArtifact({ exitCode: 1 }) : checkArtifact();
    res.writeHead(200, { "content-length": body.length });
    if (scenario === "invalid") return res.end(body);
    res.write(body.subarray(0, 10), () => {
      if (scenario === "partial") res.destroy();
    });
  }));
  const env = { ...id.env, EMOTIONA_CACHE_URL: endpoint };
  for (scenario of ["invalid", "partial", "stalled"]) {
    await expectRun(workspace(t), env, "fresh");
  }
});

test("capacity reservations cover concurrent uploads and release an interrupted write", async (t) => {
  const id = await identity(t);
  const directory = scratch(t);
  const artifact = checkArtifact();
  const different = checkArtifact({ output: "another result" });
  const cap = Math.max(artifact.length, different.length);
  const jwt = await id.sign();
  let markAuthorized;
  const endpoint = await listen(t, createCacheService({
    directory, maxBytes: cap,
    authorize: async (header) => {
      const access = await id.authorize(header);
      if (markAuthorized) {
        setImmediate(markAuthorized);
        markAuthorized = undefined;
      }
      return access;
    },
  }));

  const pending = request(`${endpoint}/v1/cache/100`, {
    method: "PUT",
    headers: { "content-length": artifact.length, authorization: `Bearer ${jwt}` },
  });
  const started = new Promise((resolve) => { markAuthorized = resolve; });
  pending.write(artifact.subarray(0, 1));
  await started;
  assert.equal((await transfer(endpoint, jwt, "101", artifact)).status, 507);
  assert.equal((await transfer(endpoint, jwt, "100", different)).status, 409);
  assert.equal((await transfer(endpoint, jwt, "100")).status, 404);

  // A complete upload can claim the capacity again once the first one aborts.
  pending.on("error", () => {});
  pending.destroy();
  const deadline = Date.now() + 3_000;
  let status;
  do {
    status = (await transfer(endpoint, jwt, "101", artifact)).status;
  } while (status === 507 && Date.now() < deadline);
  assert.equal(status, 200);
  assert.equal((await transfer(endpoint, jwt, "101", different)).status, 409);
  assert.equal((await transfer(endpoint, jwt, "102", artifact)).status, 507);
  assert.deepEqual(readdirSync(directory), [".lock", "101"]);
  assert.deepEqual(Buffer.from(await (await transfer(endpoint, jwt, "101")).arrayBuffer()), artifact);
  const env = { ...id.env, EMOTIONA_CACHE_URL: endpoint };
  await expectRun(workspace(t), env, "fresh");
});

test("startup clears interrupted and expired files and rejects invalid new entries", async (t) => {
  const id = await identity(t);
  const directory = scratch(t);
  const artifact = checkArtifact();
  const expired = join(directory, "123");
  writeFileSync(expired, artifact);
  utimesSync(expired, 1, 1);
  writeFileSync(join(directory, "456.partial"), artifact.subarray(0, 8));
  const options = { directory, authorize: id.authorize, maxBytes: artifact.length };
  const service = createCacheService(options);
  assert.throws(() => createCacheService(options), { code: "EEXIST" });
  const endpoint = await listen(t, service);
  assert.deepEqual(readdirSync(directory), [".lock"]);
  const jwt = await id.sign();
  assert.equal((await transfer(endpoint, jwt, "123")).status, 404);
  assert.equal((await transfer(endpoint, jwt, "456", artifact.subarray(0, 8))).status, 400);
  assert.equal((await transfer(endpoint, jwt, "456", artifact)).status, 200);
  assert.deepEqual(readdirSync(directory), [".lock", "456"]);
});

// Make a small independent Nx-format tar with two regular files.
function checkArtifact({ output = "test", exitCode = 0 } = {}) {
  const code = Buffer.alloc(4);
  code.writeInt32LE(exitCode);
  const files = [["terminalOutput", Buffer.from(output)], ["code", code]];
  return gzipSync(Buffer.concat(files.flatMap(([name, body]) => {
    const header = Buffer.alloc(512);
    header.write(name);
    header.write(body.length.toString(8).padStart(11, "0"), 124);
    header.fill(32, 148, 156);
    header.write([...header].reduce((sum, byte) => sum + byte, 0).toString(8).padStart(7, "0"), 148);
    header[155] = 0;
    const contents = Buffer.alloc(512);
    body.copy(contents);
    return [header, contents];
  }).concat(Buffer.alloc(1024))));
}
