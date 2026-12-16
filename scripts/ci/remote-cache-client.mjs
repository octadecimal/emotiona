import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { constants } from "node:os";
import { addAbortSignal } from "node:stream";
import { fileURLToPath } from "node:url";
import {
  artifactLength, audience, cacheHash, isCheckArtifact, mainRef, readArtifact, reply, repository,
} from "./remote-cache-protocol.mjs";

function secureUrl(value) {
  const url = new URL(value);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
    || url.username || url.password || url.hash) throw new Error("Invalid cache URL");
  return url;
}

async function startAdapter(endpoint, oidcEndpoint, oidcSecret) {
  const capability = randomBytes(32).toString("hex");
  const readOnly = new Set();
  let reported = false;
  function bypass(res) {
    reply(res, res.req.method === "GET" ? 404 : 403);
  }
  function warn() {
    if (!reported) {
      reported = true;
      console.error("Emotiona remote cache request failed. Nx will continue with local checks.");
    }
  }

  async function forward(req, res) {
    const hash = cacheHash(req.url);
    if (!hash || req.headers.authorization !== `Bearer ${capability}`
      || (req.method !== "GET" && req.method !== "PUT")) return reply(res, 404);
    if (req.method === "PUT" && readOnly.has(hash)) return bypass(res);

    const signal = AbortSignal.timeout(3_000);
    const options = { signal, redirect: "error" };
    let body;
    if (req.method === "PUT") {
      const length = artifactLength(req.headers["content-length"]);
      if (length === null) return bypass(res);
      body = await readArtifact(addAbortSignal(signal, req), length);
      if (!isCheckArtifact(body)) return bypass(res);
    }

    const oidc = await fetch(oidcEndpoint, {
      ...options,
      headers: { authorization: `Bearer ${oidcSecret}` },
    });
    if (!oidc.ok) {
      await oidc.body?.cancel();
      throw new Error("OIDC token request failed");
    }
    const { value: jwt } = await oidc.json();
    if (typeof jwt !== "string" || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(jwt)) {
      throw new Error("Invalid OIDC token response");
    }

    const upstream = await fetch(new URL(`v1/cache/${hash}`, endpoint), {
      ...options,
      method: req.method,
      headers: {
        authorization: `Bearer ${jwt}`,
        ...(body && { "content-type": "application/octet-stream" }),
      },
      body,
    });
    if (req.method === "GET" && upstream.headers.get("x-emotiona-cache-access") === "read") readOnly.add(hash);
    if (req.method === "PUT" || upstream.status !== 200) {
      await upstream.body?.cancel();
      if (req.method === "PUT" && [200, 403, 409].includes(upstream.status)) return reply(res, upstream.status);
      if (!(req.method === "GET" && upstream.status === 404)) warn();
      return bypass(res);
    }

    const length = artifactLength(upstream.headers.get("content-length"));
    if (length === null) {
      await upstream.body?.cancel();
      throw new Error("Invalid cache response length");
    }
    const artifact = await readArtifact(upstream.body, length);
    if (!isCheckArtifact(artifact)) throw new Error("Invalid cache response archive");
    reply(res, 200, artifact);
  }

  const server = createServer((req, res) => {
    forward(req, res).catch(() => {
      warn();
      if (!res.destroyed && !res.headersSent) bypass(res);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, endpoint: `http://127.0.0.1:${server.address().port}`, capability };
}

async function runNx(args) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(NX_SELF_HOSTED_REMOTE_CACHE_|ACTIONS_ID_TOKEN_REQUEST_)/i.test(name)) delete env[name];
  }

  let adapter;
  const {
    EMOTIONA_CACHE_URL, ACTIONS_ID_TOKEN_REQUEST_URL, ACTIONS_ID_TOKEN_REQUEST_TOKEN,
    GITHUB_EVENT_NAME, GITHUB_REPOSITORY, GITHUB_REF, GITHUB_REF_PROTECTED,
  } = process.env;
  if (EMOTIONA_CACHE_URL && ACTIONS_ID_TOKEN_REQUEST_URL && ACTIONS_ID_TOKEN_REQUEST_TOKEN
    && GITHUB_EVENT_NAME === "push" && GITHUB_REPOSITORY === repository
    && GITHUB_REF === mainRef && GITHUB_REF_PROTECTED === "true") {
    try {
      if (env.NODE_TLS_REJECT_UNAUTHORIZED === "0") throw new Error("TLS verification is disabled");
      const endpoint = secureUrl(EMOTIONA_CACHE_URL);
      if (endpoint.search) throw new Error("Invalid cache endpoint");
      if (!endpoint.pathname.endsWith("/")) endpoint.pathname += "/";
      const oidcEndpoint = secureUrl(ACTIONS_ID_TOKEN_REQUEST_URL);
      oidcEndpoint.searchParams.set("audience", audience);
      adapter = await startAdapter(endpoint, oidcEndpoint, ACTIONS_ID_TOKEN_REQUEST_TOKEN);
      env.NX_DAEMON = "false";
      env.NX_SELF_HOSTED_REMOTE_CACHE_SERVER = adapter.endpoint;
      env.NX_SELF_HOSTED_REMOTE_CACHE_ACCESS_TOKEN = adapter.capability;
      env.NO_PROXY = env.no_proxy = [env.no_proxy ?? env.NO_PROXY, "127.0.0.1"].filter(Boolean).join(",");
    } catch {
      console.error("Emotiona remote cache setup failed. Nx will continue with local checks.");
    }
  }

  const child = spawn(process.execPath, [fileURLToPath(import.meta.resolve("nx")), ...args], { env, stdio: "inherit" });
  const interrupt = () => child.kill("SIGINT");
  const terminate = () => child.kill("SIGTERM");
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", terminate);
  try {
    const [code, signal] = await once(child, "exit");
    return code ?? 128 + constants.signals[signal];
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", terminate);
    adapter?.server.close();
    adapter?.server.closeAllConnections();
  }
}

if (import.meta.main) {
  process.exitCode = await runNx(process.argv.slice(2));
}
