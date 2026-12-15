import {
  closeSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync,
  renameSync, unlinkSync, writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { isAbsolute, join } from "node:path";
import { addAbortSignal } from "node:stream";
import { createRemoteJWKSet, jwtVerify } from "jose";
import {
  artifactLength, audience, cacheHash, hashPattern, isCheckArtifact, mainRef,
  maxArtifactBytes, readArtifact, reply, repository,
} from "./remote-cache-protocol.mjs";

const issuer = "https://token.actions.githubusercontent.com";
const workflowRef = `${repository}/.github/workflows/ci.yml@${mainRef}`;
const capacity = 1024 ** 3;
const retention = 7 * 24 * 60 * 60 * 1000;

export function githubAuthorization({
  repositoryId,
  keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks`), { timeoutDuration: 2_000 }),
}) {
  if (!/^[1-9][0-9]*$/.test(repositoryId ?? "")) throw new Error("A GitHub repository ID is required");
  return async (header) => {
    const token = /^Bearer ([\w.-]+)$/.exec(header)?.[1];
    if (!token) return null;
    let claims;
    try {
      ({ payload: claims } = await jwtVerify(token, keys, {
        issuer, audience, algorithms: ["RS256"],
        requiredClaims: ["exp", "iat", "nbf"], maxTokenAge: "5 minutes",
      }));
    } catch {
      return null;
    }
    return claims.aud === audience
      && claims.repository === repository && claims.repository_id === repositoryId
      && claims.event_name === "push" && claims.ref_type === "branch" && claims.ref === mainRef
      && (claims.ref_protected === "true" || claims.ref_protected === true)
      && claims.workflow_ref === workflowRef
      && (claims.job_workflow_ref === undefined || claims.job_workflow_ref === workflowRef)
      ? "write" : null;
  };
}

export function createCacheService({
  directory, authorize, maxBytes = capacity, ttlMs = retention, uploadTimeoutMs = 5_000,
}) {
  if (!isAbsolute(directory) || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > capacity
    || !Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > retention) {
    throw new Error("Invalid cache directory, capacity or retention");
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!lstatSync(directory).isDirectory()) throw new Error("The cache requires a dedicated directory");
  const lock = join(directory, ".lock");
  closeSync(openSync(lock, "wx", 0o600));

  const entries = new Map();
  const pending = new Set();
  let used = 0;
  let closing = false;
  let writesDisabled = false;
  function expire() {
    for (const [hash, entry] of entries) {
      if (entry.expires > Date.now()) continue;
      const path = join(directory, hash);
      try {
        unlinkSync(path);
      } catch (error) {
        if (error.code !== "ENOENT") continue;
      }
      entries.delete(hash);
      used -= entry.size;
    }
  }

  try {
    for (const name of readdirSync(directory)) {
      if (name === ".lock") continue;
      const path = join(directory, name);
      const info = lstatSync(path);
      if (!info.isFile() || (name.endsWith(".partial") ? !hashPattern.test(name.slice(0, -8)) : !hashPattern.test(name))) {
        throw new Error("Unexpected contents in the cache directory");
      }
      if (name.endsWith(".partial")) {
        unlinkSync(path);
      } else {
        entries.set(name, { size: info.size, expires: info.mtimeMs + ttlMs });
        used += info.size;
      }
    }
    expire();
    if (used > maxBytes) throw new Error("Existing cache exceeds its configured capacity");
  } catch (error) {
    unlinkSync(lock);
    throw error;
  }

  async function upload(req, res, hash) {
    const length = artifactLength(req.headers["content-length"]);
    if (length === null) return reply(res, 413);
    if (entries.has(hash) || pending.has(hash)) return reply(res, 409);
    if (writesDisabled || used + length > maxBytes || pending.size >= 16) return reply(res, 507);
    // Reserve synchronously, before awaiting any bytes. The reservation covers
    // the temporary file until it is atomically renamed or removed.
    pending.add(hash);
    used += length;
    const temporary = join(directory, `${hash}.partial`);
    let committed = false;
    try {
      const body = await readArtifact(addAbortSignal(AbortSignal.timeout(uploadTimeoutMs), req), length);
      if (closing || !isCheckArtifact(body)) return reply(res, 400);
      writeFileSync(temporary, body, { flag: "wx", mode: 0o600 });
      renameSync(temporary, join(directory, hash));
      committed = true;
      entries.set(hash, { size: length, expires: Date.now() + ttlMs });
      reply(res, 200);
    } finally {
      pending.delete(hash);
      if (!committed && !closing) {
        try {
          unlinkSync(temporary);
        } catch (error) {
          // Keep the reservation and stop accepting uploads if cleanup failed.
          if (error.code !== "ENOENT") {
            writesDisabled = true;
          }
        }
        if (!writesDisabled) used -= length;
      }
    }
  }

  async function handle(req, res) {
    const hash = cacheHash(req.url);
    if (!hash) return reply(res, 404);
    if (req.method !== "GET" && req.method !== "PUT") return reply(res, 405);
    const access = await authorize(req.headers.authorization);
    if (closing || (access !== "write" && access !== "read")) return reply(res, 401);
    expire();
    if (req.method === "PUT") {
      if (access !== "write") return reply(res, 403);
      return upload(req, res, hash);
    }
    if (access === "read") res.setHeader("x-emotiona-cache-access", "read");
    const entry = entries.get(hash);
    if (!entry || entry.expires <= Date.now() || entry.size > maxArtifactBytes) return reply(res, 404);
    const body = readFileSync(join(directory, hash));
    return body.length === entry.size && isCheckArtifact(body) ? reply(res, 200, body) : reply(res, 404);
  }

  const server = createServer({ headersTimeout: 5_000, requestTimeout: 10_000 }, (req, res) => {
    handle(req, res).catch(() => {
      if (!res.destroyed && !res.headersSent) reply(res, 503);
    });
  });
  const prune = setInterval(expire, Math.min(ttlMs, 60_000)).unref();
  server.once("close", () => {
    closing = true;
    clearInterval(prune);
    unlinkSync(lock);
  });
  return server;
}

if (import.meta.main) {
  const port = Number(process.env.EMOTIONA_CACHE_PORT || 8081);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("Invalid cache port");
  const server = createCacheService({
    directory: process.env.EMOTIONA_CACHE_DIRECTORY ?? "",
    authorize: githubAuthorization({ repositoryId: process.env.EMOTIONA_CACHE_REPOSITORY_ID }),
  });
  // Run behind the cache endpoint's TLS terminator on the same host.
  server.on("error", (error) => {
    console.error(`Cache service failed: ${error.code ?? "unknown error"}`);
    process.exitCode = 1;
    server.close();
  });
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close());
  server.listen(port, "127.0.0.1");
}
