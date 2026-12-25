/**
 * Structural PNG and WebP validators matching
 * `crates/emotiona-export/src/visual_kit/{png,webp}.rs`. They check container
 * framing only: browsers still decode the compressed pixels themselves.
 */

import {
  VisualKitError,
  checkAssetSize,
  checkDimensions,
  type AssetDimensions,
} from "./visual-kit-bounds.js";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const MAX_PNG_CHUNK_LENGTH = 0x7fff_ffff;
const PNG_CHUNK_OVERHEAD = 12;

const CRC32_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb8_8320 : crc >>> 1;
    }
    table[i] = crc;
  }
  return table;
})();

/** IEEE 802.3 CRC-32, as used by PNG chunks. */
export function crc32Ieee(bytes: Uint8Array): number {
  let crc = 0xffff_ffff;
  for (const byte of bytes) {
    crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ byte) & 0xff]!;
  }
  return (crc ^ 0xffff_ffff) >>> 0;
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Four-byte chunk tag as text, with unprintable bytes shown as `?`. */
function chunkTag(bytes: Uint8Array, offset: number): string {
  let tag = "";
  for (let i = 0; i < 4; i += 1) {
    const byte = bytes[offset + i]!;
    tag += byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : "?";
  }
  return tag;
}

function invalidPng(reason: string): VisualKitError {
  return new VisualKitError(`invalid PNG image: ${reason}`);
}

function isValidColorBitDepth(colorType: number, bitDepth: number): boolean {
  switch (colorType) {
    case 0:
      return [1, 2, 4, 8, 16].includes(bitDepth);
    case 2:
    case 4:
    case 6:
      return bitDepth === 8 || bitDepth === 16;
    case 3:
      return [1, 2, 4, 8].includes(bitDepth);
    default:
      return false;
  }
}

interface PngHeader extends AssetDimensions {
  readonly bitDepth: number;
  readonly colorType: number;
}

function parsePngHeader(data: Uint8Array): PngHeader {
  if (data.length !== 13) {
    throw invalidPng("IHDR chunk length must be 13 bytes");
  }
  const view = viewOf(data);
  const size = checkDimensions(view.getUint32(0), view.getUint32(4));
  const bitDepth = data[8]!;
  const colorType = data[9]!;
  if (!isValidColorBitDepth(colorType, bitDepth)) {
    throw invalidPng(
      `invalid PNG color_type=${colorType} / bit_depth=${bitDepth} combination`,
    );
  }
  if (data[10] !== 0) {
    throw invalidPng("unsupported PNG compression method");
  }
  if (data[11] !== 0) {
    throw invalidPng("unsupported PNG filter method");
  }
  if (data[12]! > 1) {
    throw invalidPng("unsupported PNG interlace method");
  }
  return { ...size, bitDepth, colorType };
}

function checkPngPalette(length: number, header: PngHeader): void {
  if (header.colorType === 0 || header.colorType === 4) {
    throw invalidPng("PLTE chunk is forbidden for grayscale PNG");
  }
  if (length < 3 || length > 768 || length % 3 !== 0) {
    throw invalidPng("PLTE length must be 3..=768 and divisible by 3");
  }
  if (header.colorType === 3 && length / 3 > 1 << header.bitDepth) {
    throw invalidPng("PLTE entry count exceeds indexed color bit depth");
  }
}

/** Validate a static PNG and return its pixel dimensions. */
export function validatePng(bytes: Uint8Array): AssetDimensions {
  checkAssetSize(bytes);
  if (PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) {
    throw invalidPng("missing or corrupted 8-byte PNG signature");
  }

  const view = viewOf(bytes);
  let offset: number = PNG_SIGNATURE.length;
  let header: PngHeader | undefined;
  let seenPalette = false;
  let seenData = false;
  let hasNonEmptyData = false;
  let previousTag = "";

  while (offset < bytes.length) {
    if (bytes.length - offset < PNG_CHUNK_OVERHEAD) {
      throw invalidPng("truncated PNG chunk header");
    }
    const length = view.getUint32(offset);
    if (length > MAX_PNG_CHUNK_LENGTH) {
      throw invalidPng("chunk length exceeds 2^31 - 1");
    }
    const tag = chunkTag(bytes, offset + 4);
    if (!/^[A-Za-z]{4}$/.test(tag)) {
      throw invalidPng("chunk type contains non-ASCII-letter bytes");
    }
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const chunkEnd = dataEnd + 4;
    if (chunkEnd > bytes.length) {
      throw invalidPng("truncated PNG chunk payload or CRC");
    }
    // The CRC covers the chunk type and its data.
    if (
      crc32Ieee(bytes.subarray(offset + 4, dataEnd)) !== view.getUint32(dataEnd)
    ) {
      throw invalidPng(`CRC-32 mismatch in chunk ${tag}`);
    }
    const data = bytes.subarray(dataStart, dataEnd);

    if (header === undefined) {
      if (tag !== "IHDR") {
        throw invalidPng("first PNG chunk must be IHDR");
      }
      header = parsePngHeader(data);
    } else {
      switch (tag) {
        case "IHDR":
          throw invalidPng("duplicate IHDR chunk");
        case "PLTE":
          if (seenPalette) {
            throw invalidPng("duplicate PLTE chunk");
          }
          if (seenData) {
            throw invalidPng("PLTE chunk must appear before IDAT");
          }
          checkPngPalette(data.length, header);
          seenPalette = true;
          break;
        case "IDAT":
          if (seenData && previousTag !== "IDAT") {
            throw invalidPng("IDAT chunks must be contiguous");
          }
          seenData = true;
          hasNonEmptyData ||= data.length > 0;
          break;
        case "IEND":
          if (data.length !== 0) {
            throw invalidPng("IEND chunk must have length 0");
          }
          if (chunkEnd !== bytes.length) {
            throw invalidPng("trailing bytes after IEND chunk are forbidden");
          }
          if (!hasNonEmptyData) {
            throw invalidPng(
              "PNG must contain at least one non-empty IDAT chunk",
            );
          }
          if (header.colorType === 3 && !seenPalette) {
            throw invalidPng(
              "indexed-color PNG requires a PLTE chunk before IDAT",
            );
          }
          return { width: header.width, height: header.height };
        case "acTL":
        case "fcTL":
        case "fdAT":
          throw invalidPng(`animated PNG (APNG) chunk '${tag}' is not allowed`);
        default:
          // A lowercase first letter marks an ancillary chunk.
          if (tag[0]! <= "Z") {
            throw invalidPng(`unknown critical chunk '${tag}'`);
          }
      }
    }
    previousTag = tag;
    offset = chunkEnd;
  }
  throw invalidPng("missing IEND chunk");
}

interface WebpChunk {
  readonly tag: string;
  readonly payload: Uint8Array;
}

function invalidWebp(reason: string): VisualKitError {
  return new VisualKitError(`invalid WebP image: ${reason}`);
}

function walkWebpChunks(bytes: Uint8Array): WebpChunk[] {
  const view = viewOf(bytes);
  const chunks: WebpChunk[] = [];
  let offset = 12;
  while (offset < bytes.length) {
    if (bytes.length - offset < 8) {
      throw invalidWebp("truncated WebP chunk header");
    }
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = start + size;
    if (end > bytes.length) {
      throw invalidWebp("truncated WebP chunk payload");
    }
    if (size % 2 === 1) {
      if (end === bytes.length) {
        throw invalidWebp("missing even-alignment padding byte");
      }
      if (bytes[end] !== 0) {
        throw invalidWebp("WebP chunk alignment padding byte must be zero");
      }
    }
    chunks.push({
      tag: chunkTag(bytes, offset),
      payload: bytes.subarray(start, end),
    });
    offset = end + (size % 2);
  }
  return chunks;
}

function parseVp8Dimensions(payload: Uint8Array): AssetDimensions {
  if (payload.length < 10) {
    throw invalidWebp("VP8 bitstream header is truncated");
  }
  // RFC 6386 section 9.1: bit 0 of the 24-bit frame tag is 0 for a keyframe.
  const frameTag = payload[0]! | (payload[1]! << 8) | (payload[2]! << 16);
  if ((frameTag & 1) !== 0) {
    throw invalidWebp("VP8 frame is not a keyframe");
  }
  if (10 + (frameTag >>> 5) > payload.length) {
    throw invalidWebp("VP8 first partition exceeds chunk length");
  }
  if (payload[3] !== 0x9d || payload[4] !== 0x01 || payload[5] !== 0x2a) {
    throw invalidWebp("missing VP8 keyframe start code 0x9d 0x01 0x2a");
  }
  const view = viewOf(payload);
  return checkDimensions(
    view.getUint16(6, true) & 0x3fff,
    view.getUint16(8, true) & 0x3fff,
  );
}

function parseVp8lDimensions(payload: Uint8Array): AssetDimensions {
  if (payload.length < 5) {
    throw invalidWebp("VP8L bitstream header is truncated");
  }
  if (payload[0] !== 0x2f) {
    throw invalidWebp("missing VP8L signature byte 0x2f");
  }
  const bits = viewOf(payload).getUint32(1, true);
  const version = bits >>> 29;
  if (version !== 0) {
    throw invalidWebp(`unsupported VP8L version ${version}`);
  }
  return checkDimensions((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
}

/** RFC 9649 section 2.7 extended container, without animation. */
function validateVp8x(
  header: Uint8Array,
  chunks: readonly WebpChunk[],
): AssetDimensions {
  if (header.length !== 10) {
    throw invalidWebp("VP8X chunk payload must be exactly 10 bytes");
  }
  const flags = header[0]!;
  if ((flags & 0xc1) !== 0) {
    throw invalidWebp("VP8X reserved flag bits must be zero");
  }
  if ((flags & 0x02) !== 0) {
    throw invalidWebp("animated WebP (VP8X animation flag) is not allowed");
  }
  if (header[1] !== 0 || header[2] !== 0 || header[3] !== 0) {
    throw invalidWebp("VP8X reserved header bytes must be zero");
  }
  const uint24 = (at: number) =>
    header[at]! | (header[at + 1]! << 8) | (header[at + 2]! << 16);
  const canvas = checkDimensions(uint24(4) + 1, uint24(7) + 1);
  const hasAlphaFlag = (flags & 0x10) !== 0;

  let seenAlpha = false;
  let previousTag = "VP8X";
  let bitstream: "VP8 " | "VP8L" | undefined;
  for (const { tag, payload } of chunks) {
    switch (tag) {
      case "VP8X":
        throw invalidWebp("duplicate VP8X chunk");
      case "ANIM":
      case "ANMF":
        throw invalidWebp(`animated WebP chunk '${tag}' is not allowed`);
      case "ALPH":
        if (seenAlpha) {
          throw invalidWebp("duplicate ALPH chunk");
        }
        if (bitstream !== undefined) {
          throw invalidWebp("ALPH chunk must precede VP8 bitstream");
        }
        if (payload.length === 0) {
          throw invalidWebp("ALPH chunk payload cannot be empty");
        }
        seenAlpha = true;
        break;
      case "VP8 ":
      case "VP8L": {
        if (bitstream !== undefined) {
          throw invalidWebp("multiple image bitstream chunks in VP8X WebP");
        }
        if (tag === "VP8L" && seenAlpha) {
          throw invalidWebp(
            "ALPH chunk is forbidden when VP8X bitstream is lossless VP8L",
          );
        }
        if (seenAlpha && previousTag !== "ALPH") {
          throw invalidWebp("ALPH chunk must immediately precede VP8 chunk");
        }
        const image =
          tag === "VP8 "
            ? parseVp8Dimensions(payload)
            : parseVp8lDimensions(payload);
        if (image.width !== canvas.width || image.height !== canvas.height) {
          throw invalidWebp(
            `${tag.trim()} dimensions ${image.width}x${image.height} do not match VP8X canvas ${canvas.width}x${canvas.height}`,
          );
        }
        bitstream = tag;
        break;
      }
    }
    previousTag = tag;
  }
  if (bitstream === undefined) {
    throw invalidWebp("VP8X container is missing VP8 or VP8L bitstream");
  }
  // VP8L encodes alpha itself, so only lossy VP8 ties the flag to an ALPH chunk.
  if (bitstream === "VP8 " && hasAlphaFlag !== seenAlpha) {
    throw invalidWebp(
      hasAlphaFlag
        ? "VP8X alpha flag is set for lossy VP8 image but ALPH chunk is missing"
        : "ALPH chunk is present but VP8X alpha flag is not set",
    );
  }
  return canvas;
}

/** Validate a static RFC 9649 WebP image and return its pixel dimensions. */
export function validateWebp(bytes: Uint8Array): AssetDimensions {
  checkAssetSize(bytes);
  if (
    bytes.length < 12 ||
    chunkTag(bytes, 0) !== "RIFF" ||
    chunkTag(bytes, 8) !== "WEBP"
  ) {
    throw invalidWebp("missing or invalid RIFF WEBP header");
  }
  if (viewOf(bytes).getUint32(4, true) + 8 !== bytes.length) {
    throw invalidWebp(
      "RIFF size does not match exact file length (truncated or trailing bytes)",
    );
  }
  const [first, ...rest] = walkWebpChunks(bytes);
  if (first === undefined) {
    throw invalidWebp("WebP container contains no chunks");
  }
  switch (first.tag) {
    case "VP8 ":
    case "VP8L":
      if (rest.length !== 0) {
        throw invalidWebp(
          `simple ${first.tag.trim()} WebP must contain only one chunk`,
        );
      }
      return first.tag === "VP8 "
        ? parseVp8Dimensions(first.payload)
        : parseVp8lDimensions(first.payload);
    case "VP8X":
      return validateVp8x(first.payload, rest);
    default:
      throw invalidWebp(`unexpected first WebP chunk '${first.tag}'`);
  }
}
