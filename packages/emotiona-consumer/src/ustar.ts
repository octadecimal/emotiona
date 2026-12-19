/**
 * Strict POSIX USTAR reader matching `crates/emotiona-export/src/archive.rs` byte-for-byte.
 * Reads fixed 512-byte headers directly so no TAR extension (PAX, GNU, sparse, symlink) can
 * rename an entry, bypass bounds, or hide bytes behind a declared size.
 */

import { sha256Hex } from "./sha256.js";

export const USTAR_BLOCK_SIZE = 512;
export const USTAR_TRAILER_SIZE = 2 * USTAR_BLOCK_SIZE;

const USTAR_MAGIC = [0x75, 0x73, 0x74, 0x61, 0x72, 0x00] as const; // "ustar\0"
const USTAR_VERSION = [0x30, 0x30] as const; // "00"
const TYPEFLAG_REGULAR = 0x30; // '0'

const utf8Encoder = new TextEncoder();

export interface UstarEntry {
  readonly path: string;
  readonly size: number;
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

export class UstarError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UstarError";
  }
}

function isAllZeros(bytes: Uint8Array, start: number, end: number): boolean {
  for (let i = start; i < end; i += 1) {
    if (bytes[i] !== 0) {
      return false;
    }
  }
  return true;
}

function parseChecksumField(block: Uint8Array): number {
  let start = 148;
  const end = 156;
  while (start < end && (block[start] === 0x20 || block[start] === 0x00)) {
    start += 1;
  }
  let value = 0;
  let digits = 0;
  let cursor = start;
  while (cursor < end) {
    const byte = block[cursor]!;
    if (byte >= 0x30 && byte <= 0x37) {
      value = value * 8 + (byte - 0x30);
      digits += 1;
      cursor += 1;
    } else {
      break;
    }
  }
  if (digits === 0) {
    throw new UstarError("invalid TAR checksum");
  }
  while (cursor < end) {
    const byte = block[cursor]!;
    if (byte !== 0x00 && byte !== 0x20) {
      throw new UstarError("invalid TAR checksum");
    }
    cursor += 1;
  }
  return value;
}

function computeUnsignedChecksum(block: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < USTAR_BLOCK_SIZE; i += 1) {
    sum += i >= 148 && i < 156 ? 0x20 : block[i]!;
  }
  return sum;
}

function parseStrictOctalSize(block: Uint8Array): number {
  if (block[135] !== 0x00) {
    throw new UstarError("expected octal USTAR size");
  }
  let size = 0;
  for (let i = 124; i < 135; i += 1) {
    const byte = block[i]!;
    if (byte < 0x30 || byte > 0x37) {
      throw new UstarError("expected octal USTAR size");
    }
    size = size * 8 + (byte - 0x30);
  }
  return size;
}

function validatePathSafety(path: string): void {
  if (
    path.length === 0 ||
    path.length > 100 ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.includes("..")
  ) {
    throw new UstarError(`unsafe archive path: ${path}`);
  }
}

export class UstarReader {
  private readonly archive: Uint8Array;
  private offset = 0;

  constructor(archive: Uint8Array) {
    this.archive = archive;
  }

  get bytesRemaining(): number {
    return this.archive.length - this.offset;
  }

  /**
   * Read and strictly validate the next USTAR entry at `expectedPath`,
   * enforcing `0 < size <= limit`, zero block padding, and optional exact length/SHA-256 checks.
   */
  readEntry(
    expectedPath: string,
    limit: number,
    expected?: { readonly bytes: number; readonly sha256: string },
  ): UstarEntry {
    validatePathSafety(expectedPath);
    if (this.offset + USTAR_BLOCK_SIZE > this.archive.length) {
      throw new UstarError("truncated archive header");
    }
    const block = this.archive.subarray(
      this.offset,
      this.offset + USTAR_BLOCK_SIZE,
    );

    // 1. Check USTAR magic ("ustar\0" at 257..263) and version ("00" at 263..265).
    for (let i = 0; i < USTAR_MAGIC.length; i += 1) {
      if (block[257 + i] !== USTAR_MAGIC[i]) {
        throw new UstarError("expected USTAR header");
      }
    }
    for (let i = 0; i < USTAR_VERSION.length; i += 1) {
      if (block[263 + i] !== USTAR_VERSION[i]) {
        throw new UstarError("expected USTAR header");
      }
    }

    // 2. Verify unsigned header checksum.
    const declaredChecksum = parseChecksumField(block);
    const actualChecksum = computeUnsignedChecksum(block);
    if (declaredChecksum !== actualChecksum) {
      throw new UstarError("invalid TAR checksum");
    }

    // 3. Verify exact path with zero fill in name[0..100] and all-zero prefix[345..500].
    const pathBytes = utf8Encoder.encode(expectedPath);
    if (pathBytes.length > 100) {
      throw new UstarError(`expected unique archive path ${expectedPath}`);
    }
    for (let i = 0; i < pathBytes.length; i += 1) {
      if (block[i] !== pathBytes[i]) {
        throw new UstarError(`expected unique archive path ${expectedPath}`);
      }
    }
    if (
      !isAllZeros(block, pathBytes.length, 100) ||
      !isAllZeros(block, 345, 500)
    ) {
      throw new UstarError(`expected unique archive path ${expectedPath}`);
    }

    // 4. Verify regular file typeflag ('0'), all-zero linkname[157..257], all-zero pad[500..512].
    if (
      block[156] !== TYPEFLAG_REGULAR ||
      !isAllZeros(block, 157, 257) ||
      !isAllZeros(block, 500, 512)
    ) {
      throw new UstarError("expected regular USTAR file");
    }

    // 5. Parse 11-digit octal size + NUL and enforce nonzero size <= limit.
    const size = parseStrictOctalSize(block);
    if (size === 0 || size > limit) {
      throw new UstarError(`${expectedPath} exceeds entry bounds`);
    }
    if (expected !== undefined && size !== expected.bytes) {
      throw new UstarError(`wrong length for ${expectedPath}`);
    }

    const bodyStart = this.offset + USTAR_BLOCK_SIZE;
    const bodyEnd = bodyStart + size;
    const padding =
      (USTAR_BLOCK_SIZE - (size % USTAR_BLOCK_SIZE)) % USTAR_BLOCK_SIZE;
    const nextOffset = bodyEnd + padding;
    if (bodyEnd > this.archive.length) {
      throw new UstarError("truncated archive entry");
    }
    const bytes = this.archive.subarray(bodyStart, bodyEnd);
    const sha256 = sha256Hex(bytes);
    if (expected !== undefined && sha256 !== expected.sha256) {
      throw new UstarError(`entry digest mismatch for ${expectedPath}`);
    }
    if (nextOffset > this.archive.length) {
      throw new UstarError("truncated archive padding");
    }
    if (!isAllZeros(this.archive, bodyEnd, nextOffset)) {
      throw new UstarError("nonzero TAR padding or trailer");
    }

    this.offset = nextOffset;
    return {
      path: expectedPath,
      size,
      bytes,
      sha256,
    };
  }

  /**
   * Verify the exact 1024-byte zero trailer and zero trailing bytes after the final entry.
   */
  finish(): void {
    const trailerEnd = this.offset + USTAR_TRAILER_SIZE;
    if (trailerEnd > this.archive.length) {
      throw new UstarError("truncated archive trailer");
    }
    if (!isAllZeros(this.archive, this.offset, trailerEnd)) {
      throw new UstarError("nonzero TAR padding or trailer");
    }
    if (trailerEnd !== this.archive.length) {
      throw new UstarError("trailing archive bytes");
    }
    this.offset = trailerEnd;
  }
}
