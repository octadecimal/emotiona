import { gunzipSync } from "node:zlib";

export const audience = "emotiona-nx-cache";
export const repository = "octadecimal/slotbench";
export const mainRef = "refs/heads/main";
export const hashPattern = /^(?:0|[1-9][0-9]{0,19})$/;
export const maxArtifactBytes = 1024 * 1024;

export function cacheHash(path) {
  const prefix = "/v1/cache/";
  const hash = path?.startsWith(prefix) && path.slice(prefix.length);
  return hash && hashPattern.test(hash) ? hash : null;
}

export function artifactLength(header) {
  if (typeof header !== "string" || !/^[1-9][0-9]*$/.test(header)) return null;
  const length = Number(header);
  return length <= maxArtifactBytes ? length : null;
}

export async function readArtifact(stream, length) {
  if (length === null || !stream) throw new Error("Missing or excessive cache body length");
  const body = Buffer.alloc(length);
  let offset = 0;
  for await (const chunk of stream) {
    if (offset + chunk.length > length) throw new Error("Excess cache body");
    body.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== length) throw new Error("Incomplete cache body");
  return body;
}

// Nx 24.1.1 emits gzip-compressed tar archives. Only successful, outputless
// checks are eligible here. Validate before Nx can unpack any archive paths.
export function isCheckArtifact(body) {
  try {
    const tar = gunzipSync(body, { maxOutputLength: 4 * maxArtifactBytes });
    const block = 512;
    const seen = new Set();
    const zero = (bytes) => bytes.every((byte) => byte === 0);
    let offset = 0;
    while (offset + block <= tar.length) {
      const header = tar.subarray(offset, offset + block);
      if (zero(header)) {
        return seen.size === 2 && tar.length - offset >= 2 * block
          && tar.length % block === 0 && zero(tar.subarray(offset));
      }
      const nameField = header.subarray(0, 100);
      const end = nameField.indexOf(0);
      const name = nameField.subarray(0, end).toString("utf8");
      if ((name !== "code" && name !== "terminalOutput") || seen.has(name)
        || !zero(nameField.subarray(end)) || ![0, 48].includes(header[156])
        || !zero(header.subarray(157))) return false;

      const sizeField = header.toString("latin1", 124, 136);
      const checksumField = header.toString("latin1", 148, 156);
      if (!/^[0-7]{11}\0$/.test(sizeField) || !/^[0-7]{7}\0$/.test(checksumField)) return false;
      const checksum = header.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
      if (checksum !== Number.parseInt(checksumField, 8)) return false;

      const size = Number.parseInt(sizeField, 8);
      const start = offset + block;
      const endOfFile = start + size;
      offset = start + Math.ceil(size / block) * block;
      if (offset > tar.length || !zero(tar.subarray(endOfFile, offset))) return false;
      const contents = tar.subarray(start, endOfFile);
      if (name === "code" && (size !== 4 || !zero(contents))) return false;
      if (name === "terminalOutput") new TextDecoder("utf-8", { fatal: true }).decode(contents);
      seen.add(name);
    }
  } catch {
    // Invalid gzip, UTF-8 or an archive over the decompressed size limit.
  }
  return false;
}

export function reply(res, status, body = "") {
  const binary = Buffer.isBuffer(body);
  res.writeHead(status, {
    "content-type": binary ? "application/octet-stream" : "text/plain",
    "content-length": Buffer.byteLength(body),
    ...(status >= 400 && { connection: "close" }),
  }).end(body);
}
