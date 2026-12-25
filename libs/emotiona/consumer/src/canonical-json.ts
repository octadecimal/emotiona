/**
 * Strict UTF-8 canonical JSON and NDJSON decoder/encoder matching
 * `crates/emotiona-export/src/wire.rs`.
 */

export const MAX_RECORD = 256 * 1024;
export const MAX_RECORD_V8 = 2 * 1024 * 1024;
const MAX_JSON_DEPTH = 64;
const MAX_U32 = 0xffff_ffff;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
  readonly [key: string]: JsonValue;
}
export type JsonArray = readonly JsonValue[];

// `ignoreBOM` keeps a leading byte order mark in the text, so it fails the
// canonical checks as it does in Rust instead of being dropped silently.
const utf8Decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const utf8Encoder = new TextEncoder();

export class CanonicalJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CanonicalJsonError";
  }
}

export function decodeUtf8Strict(bytes: Uint8Array): string {
  try {
    return utf8Decoder.decode(bytes);
  } catch {
    throw new CanonicalJsonError("invalid UTF-8");
  }
}

export function encodeUtf8(text: string): Uint8Array {
  return utf8Encoder.encode(text);
}

/**
 * Lexicographical comparison by UTF-8 bytes (matching Rust `str::cmp` / `BTreeMap<String, _>`).
 */
export function compareUtf8Bytes(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  const a = utf8Encoder.encode(left);
  const b = utf8Encoder.encode(right);
  const minLen = Math.min(a.length, b.length);
  for (let i = 0; i < minLen; i += 1) {
    const diff = a[i]! - b[i]!;
    if (diff !== 0) {
      return diff;
    }
  }
  return a.length - b.length;
}

/**
 * Encode a JSON string identically to `serde_json::to_vec`:
 * escapes `\"`, `\\`, `\b`, `\f`, `\n`, `\r`, `\t`, and control bytes `0x00..=0x1f` as lowercase `\u00xx`.
 * Rejects lone UTF-16 surrogates.
 */
export function encodeJsonString(value: string): string {
  let out = '"';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) {
        throw new CanonicalJsonError("lone surrogate in string");
      }
      out += value[i]! + value[i + 1]!;
      i += 1;
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      throw new CanonicalJsonError("lone surrogate in string");
    }
    switch (code) {
      case 0x22:
        out += '\\"';
        break;
      case 0x5c:
        out += "\\\\";
        break;
      case 0x08:
        out += "\\b";
        break;
      case 0x0c:
        out += "\\f";
        break;
      case 0x0a:
        out += "\\n";
        break;
      case 0x0d:
        out += "\\r";
        break;
      case 0x09:
        out += "\\t";
        break;
      default:
        if (code < 0x20) {
          out += "\\u00" + code.toString(16).padStart(2, "0");
        } else {
          out += value[i]!;
        }
        break;
    }
  }
  out += '"';
  return out;
}

/**
 * Encode a JsonValue into canonical compact JSON with all object keys sorted by UTF-8 bytes
 * (matching `serde_json::Value::sort_all_objects` + `serde_json::to_vec`).
 */
export function encodeCanonicalJsonString(value: JsonValue, depth = 0): string {
  if (depth > MAX_JSON_DEPTH) {
    throw new CanonicalJsonError("JSON nesting depth exceeds limit");
  }
  if (value === null) {
    return "null";
  }
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (
        !Number.isInteger(value) ||
        value < 0 ||
        value > MAX_U32 ||
        Object.is(value, -0)
      ) {
        throw new CanonicalJsonError(
          "JSON numbers must be unsigned 32-bit integers",
        );
      }
      return String(value);
    case "string":
      return encodeJsonString(value);
    case "object": {
      if (Array.isArray(value)) {
        const parts: string[] = [];
        for (let i = 0; i < value.length; i += 1) {
          parts.push(
            encodeCanonicalJsonString(value[i] as JsonValue, depth + 1),
          );
        }
        return `[${parts.join(",")}]`;
      }
      const record = value as JsonObject;
      const keys = Object.keys(record).sort(compareUtf8Bytes);
      const parts: string[] = [];
      for (const key of keys) {
        parts.push(
          `${encodeJsonString(key)}:${encodeCanonicalJsonString(record[key]!, depth + 1)}`,
        );
      }
      return `{${parts.join(",")}}`;
    }
    default:
      throw new CanonicalJsonError("unsupported JSON value");
  }
}

export function encodeCanonicalJsonLine(value: JsonValue): Uint8Array {
  return encodeUtf8(`${encodeCanonicalJsonString(value)}\n`);
}

function validateUnsignedU32Tokens(value: unknown, depth: number): void {
  if (depth > MAX_JSON_DEPTH) {
    throw new CanonicalJsonError("JSON nesting depth exceeds limit");
  }
  if (typeof value === "number") {
    if (
      !Number.isInteger(value) ||
      value < 0 ||
      value > MAX_U32 ||
      Object.is(value, -0)
    ) {
      throw new CanonicalJsonError(
        "JSON numbers must be unsigned 32-bit integers",
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      validateUnsignedU32Tokens(value[i], depth + 1);
    }
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const val of Object.values(value as Record<string, unknown>)) {
      validateUnsignedU32Tokens(val, depth + 1);
    }
  }
}

/**
 * Scan raw JSON text to detect non-u32 numeric tokens (e.g. `1.0`, `1e0`, `-0`, `-1`, `4294967296`)
 * before `JSON.parse` coerces `1.0` or `1e0` or `-0` to integer `1` or `0`, and reject
 * any duplicate object keys (including Unicode-escaped duplicates).
 */
function checkRawJsonTokens(text: string, requireSortedKeys: boolean): void {
  let i = 0;
  const len = text.length;

  function parseValue(depth: number): void {
    if (depth > MAX_JSON_DEPTH) {
      throw new CanonicalJsonError("JSON nesting depth exceeds limit");
    }
    if (i >= len) {
      throw new CanonicalJsonError("unexpected end of JSON");
    }
    const ch = text.charCodeAt(i);
    if (ch === 0x7b) {
      // '{'
      parseObject(depth + 1);
    } else if (ch === 0x5b) {
      // '['
      parseArray(depth + 1);
    } else if (ch === 0x22) {
      // '"'
      parseString();
    } else if (ch === 0x74) {
      // true
      if (text.startsWith("true", i)) {
        i += 4;
      } else {
        throw new CanonicalJsonError("invalid JSON token");
      }
    } else if (ch === 0x66) {
      // false
      if (text.startsWith("false", i)) {
        i += 5;
      } else {
        throw new CanonicalJsonError("invalid JSON token");
      }
    } else if (ch === 0x6e) {
      // null
      if (text.startsWith("null", i)) {
        i += 4;
      } else {
        throw new CanonicalJsonError("invalid JSON token");
      }
    } else if (ch === 0x2d || (ch >= 0x30 && ch <= 0x39)) {
      parseNumber();
    } else {
      throw new CanonicalJsonError("noncanonical JSON");
    }
  }

  function parseString(): string {
    const start = i;
    i += 1; // skip opening '"'
    while (i < len) {
      const code = text.charCodeAt(i);
      if (code === 0x22) {
        i += 1;
        const raw = text.slice(start, i);
        let decoded: string;
        try {
          decoded = JSON.parse(raw) as string;
        } catch {
          throw new CanonicalJsonError("invalid JSON string");
        }
        if (encodeJsonString(decoded) !== raw) {
          throw new CanonicalJsonError("noncanonical JSON");
        }
        return decoded;
      }
      if (code === 0x5c) {
        i += 2;
      } else if (code < 0x20) {
        throw new CanonicalJsonError(
          "unescaped control character in JSON string",
        );
      } else {
        i += 1;
      }
    }
    throw new CanonicalJsonError("unterminated JSON string");
  }

  function parseNumber(): void {
    const start = i;
    if (text.charCodeAt(i) === 0x2d) {
      throw new CanonicalJsonError(
        "JSON numbers must be unsigned 32-bit integers",
      );
    }
    if (text.charCodeAt(i) === 0x30) {
      i += 1;
      if (i < len) {
        const next = text.charCodeAt(i);
        if (
          (next >= 0x30 && next <= 0x39) ||
          next === 0x2e ||
          next === 0x65 ||
          next === 0x45
        ) {
          throw new CanonicalJsonError(
            "JSON numbers must be unsigned 32-bit integers",
          );
        }
      }
      return;
    }
    while (i < len) {
      const code = text.charCodeAt(i);
      if (code >= 0x30 && code <= 0x39) {
        i += 1;
      } else if (code === 0x2e || code === 0x65 || code === 0x45) {
        throw new CanonicalJsonError(
          "JSON numbers must be unsigned 32-bit integers",
        );
      } else {
        break;
      }
    }
    const numStr = text.slice(start, i);
    if (numStr.length === 0 || numStr.length > 10) {
      throw new CanonicalJsonError(
        "JSON numbers must be unsigned 32-bit integers",
      );
    }
    const parsed = Number(numStr);
    if (!Number.isInteger(parsed) || parsed > MAX_U32) {
      throw new CanonicalJsonError(
        "JSON numbers must be unsigned 32-bit integers",
      );
    }
  }

  function parseArray(depth: number): void {
    i += 1; // '['
    if (i < len && text.charCodeAt(i) === 0x5d) {
      i += 1;
      return;
    }
    while (true) {
      parseValue(depth);
      if (i >= len) {
        throw new CanonicalJsonError("unterminated JSON array");
      }
      const sep = text.charCodeAt(i);
      if (sep === 0x5d) {
        i += 1;
        return;
      }
      if (sep !== 0x2c) {
        throw new CanonicalJsonError("noncanonical JSON");
      }
      i += 1;
    }
  }

  function parseObject(depth: number): void {
    i += 1; // '{'
    if (i < len && text.charCodeAt(i) === 0x7d) {
      i += 1;
      return;
    }
    const seen = new Set<string>();
    let prevKey: string | undefined;
    while (true) {
      if (i >= len || text.charCodeAt(i) !== 0x22) {
        throw new CanonicalJsonError("noncanonical JSON");
      }
      const key = parseString();
      if (seen.has(key)) {
        throw new CanonicalJsonError("noncanonical JSON");
      }
      seen.add(key);
      if (
        requireSortedKeys &&
        prevKey !== undefined &&
        compareUtf8Bytes(prevKey, key) >= 0
      ) {
        throw new CanonicalJsonError("noncanonical JSON");
      }
      prevKey = key;
      if (i >= len || text.charCodeAt(i) !== 0x3a) {
        throw new CanonicalJsonError("noncanonical JSON");
      }
      i += 1;
      parseValue(depth);
      if (i >= len) {
        throw new CanonicalJsonError("unterminated JSON object");
      }
      const sep = text.charCodeAt(i);
      if (sep === 0x7d) {
        i += 1;
        return;
      }
      if (sep !== 0x2c) {
        throw new CanonicalJsonError("noncanonical JSON");
      }
      i += 1;
    }
  }

  parseValue(0);
  if (i !== len) {
    throw new CanonicalJsonError("noncanonical JSON");
  }
}

/**
 * Decode a single canonical JSON record ending with a single `\n`:
 * strict UTF-8, sorted UTF-8 object keys, zero whitespace outside strings,
 * u32-only bare numbers, no duplicate keys, top-level JSON object.
 */
export function parseCanonicalJsonObject(bytes: Uint8Array): JsonObject {
  if (bytes.length === 0 || bytes[bytes.length - 1] !== 0x0a) {
    throw new CanonicalJsonError("missing JSON line terminator");
  }
  const recordBytes = bytes.subarray(0, bytes.length - 1);
  const text = decodeUtf8Strict(recordBytes);
  checkRawJsonTokens(text, true);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CanonicalJsonError("invalid JSON");
  }
  validateUnsignedU32Tokens(parsed, 0);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new CanonicalJsonError("expected JSON objects for named records");
  }
  const canonical = encodeCanonicalJsonString(parsed as JsonValue);
  if (canonical !== text) {
    throw new CanonicalJsonError("noncanonical JSON");
  }
  return parsed as JsonObject;
}

/**
 * Decode a compact UTF-8 JSON array + `\n` (used for v2–v9 `definition.json`),
 * preserving Rust struct-field key order (NOT sorting keys alphabetically), while
 * still enforcing strict UTF-8, single trailing `\n`, zero whitespace outside strings,
 * no duplicate keys, canonical string escapes, and u32-only bare numbers.
 */
export function parseCompactJsonArrayLine(bytes: Uint8Array): {
  readonly rawBody: Uint8Array;
  readonly text: string;
  readonly value: JsonArray;
} {
  if (bytes.length === 0 || bytes[bytes.length - 1] !== 0x0a) {
    throw new CanonicalJsonError("missing definition terminator");
  }
  const rawBody = bytes.subarray(0, bytes.length - 1);
  const text = decodeUtf8Strict(rawBody);
  checkRawJsonTokens(text, false);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CanonicalJsonError("invalid JSON");
  }
  validateUnsignedU32Tokens(parsed, 0);
  if (!Array.isArray(parsed)) {
    throw new CanonicalJsonError("expected canonical math array");
  }
  return { rawBody, text, value: parsed as JsonArray };
}

/**
 * Stream canonical NDJSON records incrementally over byte slices (`Uint8Array.subarray`)
 * enforcing `maxRecordBytes` per line (including the trailing `\n`).
 */
export function forEachCanonicalNdjsonRecord(
  bytes: Uint8Array,
  maxRecordBytes: number,
  visitor: (record: JsonObject, rawLine: Uint8Array, index: number) => void,
): number {
  let offset = 0;
  let index = 0;
  while (offset < bytes.length) {
    const nl = bytes.indexOf(0x0a, offset);
    if (nl === -1) {
      if (bytes.length - offset > maxRecordBytes) {
        throw new CanonicalJsonError("NDJSON record exceeds bounds");
      }
      throw new CanonicalJsonError("missing JSON line terminator");
    }
    const lineEnd = nl + 1;
    if (lineEnd - offset > maxRecordBytes) {
      throw new CanonicalJsonError("NDJSON record exceeds bounds");
    }
    const rawLine = bytes.subarray(offset, lineEnd);
    const record = parseCanonicalJsonObject(rawLine);
    visitor(record, rawLine, index);
    offset = lineEnd;
    index += 1;
  }
  return index;
}
