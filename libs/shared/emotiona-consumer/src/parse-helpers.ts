/**
 * Strict field validation helpers matching Rust `emotiona-contract` and `emotiona-export`
 * deserialization boundaries (`deny_unknown_fields`, `Amount`, `RoundAward`, `valid_id`, digests).
 */

import type { JsonArray, JsonObject, JsonValue } from "./canonical-json.js";
import { isCanonicalDecimal } from "./rational.js";

export const MAX_U64 = (1n << 64n) - 1n;
export const MAX_U128 = (1n << 128n) - 1n;
export const MAX_U32 = 0xffff_ffff;
export const MAX_U16 = 0xffff;
export const MAX_U8 = 0xff;

const LOWER_HEX_64_RE = /^[0-9a-f]{64}$/;
const ARCHIVE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const RESOLUTION_ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;

export function isValidArchiveId(id: string): boolean {
  return ARCHIVE_ID_RE.test(id);
}

export function isValidResolutionId(id: string): boolean {
  return RESOLUTION_ID_RE.test(id);
}

export function isValidSha256Hex(digest: string): boolean {
  return LOWER_HEX_64_RE.test(digest);
}

export function asJsonObject(
  value: JsonValue | undefined,
  label: string,
): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`expected object for ${label}`);
  }
  return value as JsonObject;
}

export function asJsonArray(
  value: JsonValue | undefined,
  label: string,
): JsonArray {
  if (!Array.isArray(value)) {
    throw new Error(`expected array for ${label}`);
  }
  return value as JsonArray;
}

export function assertExactKeys(
  obj: JsonObject,
  required: readonly string[],
  optional: readonly string[] = [],
  label = "object",
): void {
  const allowed = new Set<string>([...required, ...optional]);
  for (const key of required) {
    if (!Object.hasOwn(obj, key)) {
      throw new Error(`missing field ${key} in ${label}`);
    }
  }
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new Error(`unknown field ${key} in ${label}`);
    }
  }
}

export function asString(value: JsonValue | undefined, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`expected string for ${label}`);
  }
  return value;
}

export function asBoolean(
  value: JsonValue | undefined,
  label: string,
): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`expected boolean for ${label}`);
  }
  return value;
}

export function asU32(value: JsonValue | undefined, label: string): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > MAX_U32
  ) {
    throw new Error(`expected u32 for ${label}`);
  }
  return value;
}

export function asU16(value: JsonValue | undefined, label: string): number {
  const n = asU32(value, label);
  if (n > MAX_U16) {
    throw new Error(`expected u16 for ${label}`);
  }
  return n;
}

export function asU8(value: JsonValue | undefined, label: string): number {
  const n = asU32(value, label);
  if (n > MAX_U8) {
    throw new Error(`expected u8 for ${label}`);
  }
  return n;
}

export function parseAmountU64(
  value: JsonValue | undefined,
  label: string,
): bigint {
  if (typeof value !== "string" || !isCanonicalDecimal(value, 20)) {
    throw new Error(`invalid amount for ${label}`);
  }
  const parsed = BigInt(value);
  if (parsed > MAX_U64) {
    throw new Error(`amount overflow for ${label}`);
  }
  return parsed;
}

export function parseRoundAwardU128(
  value: JsonValue | undefined,
  label: string,
): bigint {
  if (typeof value !== "string" || !isCanonicalDecimal(value, 39)) {
    throw new Error(`invalid round award for ${label}`);
  }
  const parsed = BigInt(value);
  if (parsed > MAX_U128) {
    throw new Error(`round award overflow for ${label}`);
  }
  return parsed;
}

export function parseSeed32(
  value: JsonValue | undefined,
  label: string,
): readonly number[] {
  const arr = asJsonArray(value, label);
  if (arr.length !== 32) {
    throw new Error(`expected 32-byte seed for ${label}`);
  }
  const bytes: number[] = [];
  for (let i = 0; i < 32; i += 1) {
    bytes.push(asU8(arr[i], `${label}[${i}]`));
  }
  return bytes;
}

export function parseSeedPrefix24(
  value: JsonValue | undefined,
  label: string,
): readonly number[] {
  const arr = asJsonArray(value, label);
  if (arr.length !== 24) {
    throw new Error(`expected 24-byte seedPrefix for ${label}`);
  }
  const bytes: number[] = [];
  for (let i = 0; i < 24; i += 1) {
    bytes.push(asU8(arr[i], `${label}[${i}]`));
  }
  return bytes;
}

export function deriveSeedForOrdinal(
  prefix: readonly number[],
  ordinal: number,
): readonly number[] {
  const seed = new Array<number>(32);
  for (let i = 0; i < 24; i += 1) {
    seed[i] = prefix[i]!;
  }
  // Big-endian u64 ordinal in bytes 24..32 (top 4 bytes are 0 for u32 ordinal).
  seed[24] = 0;
  seed[25] = 0;
  seed[26] = 0;
  seed[27] = 0;
  seed[28] = (ordinal >>> 24) & 0xff;
  seed[29] = (ordinal >>> 16) & 0xff;
  seed[30] = (ordinal >>> 8) & 0xff;
  seed[31] = ordinal & 0xff;
  return seed;
}

export function bytesArraysEqual(
  left: readonly number[],
  right: readonly number[],
): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) {
      return false;
    }
  }
  return true;
}
