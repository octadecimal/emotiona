import { describe, expect, it } from "vitest";
import {
  CanonicalJsonError,
  MAX_RECORD,
  MAX_RECORD_V8,
  ONE_SHARE,
  Sha256,
  USTAR_BLOCK_SIZE,
  UstarError,
  UstarReader,
  ZERO_SHARE,
  addShare,
  compareShare,
  compareUtf8Bytes,
  divShare,
  encodeCanonicalJsonLine,
  encodeCanonicalJsonString,
  encodeUtf8,
  forEachCanonicalNdjsonRecord,
  formatSharePercent,
  gcd,
  lcm,
  makeShare,
  mulShare,
  parseCanonicalJsonObject,
  parseCompactJsonArrayLine,
  parseShare,
  sha256Hex,
  shareEquals,
  shareToNumber,
  subShare,
} from "./index.js";

function buildUstar(
  entries: readonly {
    path: string;
    body: Uint8Array;
    mutateHeader?: (header: Uint8Array) => void;
    mutatePadding?: (padding: Uint8Array) => void;
  }[],
  trailer?: Uint8Array,
): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (const entry of entries) {
    const header = new Uint8Array(USTAR_BLOCK_SIZE);
    const pathBytes = encodeUtf8(entry.path);
    header.set(pathBytes.subarray(0, 100), 0);
    // mode, uid, gid
    header.set(encodeUtf8("0000644\0"), 100);
    header.set(encodeUtf8("0000000\0"), 108);
    header.set(encodeUtf8("0000000\0"), 116);
    // 11 octal digits + NUL size
    header.set(
      encodeUtf8(`${entry.body.length.toString(8).padStart(11, "0")}\0`),
      124,
    );
    header.set(encodeUtf8("00000000000\0"), 136);
    header[156] = 0x30; // '0' regular file
    header.set(encodeUtf8("ustar\0"), 257);
    header.set(encodeUtf8("00"), 263);

    // Fill checksum spaces before computing
    header.fill(0x20, 148, 156);
    entry.mutateHeader?.(header);
    // Recompute checksum unless caller explicitly modified checksum bytes 148..156
    let sum = 0;
    for (let i = 0; i < USTAR_BLOCK_SIZE; i += 1) {
      sum += i >= 148 && i < 156 ? 0x20 : header[i]!;
    }
    const cksumUnchanged = header.subarray(148, 156).every((b) => b === 0x20);
    if (cksumUnchanged) {
      header.set(encodeUtf8(`${sum.toString(8).padStart(6, "0")}\0 `), 148);
    }

    chunks.push(header);
    chunks.push(entry.body);
    const padLen =
      (USTAR_BLOCK_SIZE - (entry.body.length % USTAR_BLOCK_SIZE)) %
      USTAR_BLOCK_SIZE;
    if (padLen > 0) {
      const pad = new Uint8Array(padLen);
      entry.mutatePadding?.(pad);
      chunks.push(pad);
    }
  }
  chunks.push(trailer ?? new Uint8Array(2 * USTAR_BLOCK_SIZE));
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

describe("FIPS 180-4 SHA-256", () => {
  it("matches official NIST test vectors", () => {
    expect(sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(
      sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
    ).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    expect(
      sha256Hex(
        "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu",
      ),
    ).toBe("cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1");
  });

  it("matches the NIST 1,000,000 'a' streaming vector and supports idempotent digest()", () => {
    const hasher = new Sha256();
    const chunk = new Uint8Array(1000).fill(0x61); // 'a'
    for (let i = 0; i < 1000; i += 1) {
      hasher.update(chunk);
    }
    const first = hasher.digestHex();
    const second = hasher.digestHex();
    expect(first).toBe(
      "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0",
    );
    expect(second).toBe(first);
  });

  it("handles 55-byte, 56-byte, and 64-byte padding boundary inputs identically to streaming", () => {
    for (const len of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 128]) {
      const data = new Uint8Array(len);
      for (let i = 0; i < len; i += 1) {
        data[i] = (i * 31 + 7) & 0xff;
      }
      const oneShot = sha256Hex(data);
      const stream = new Sha256();
      for (let i = 0; i < len; i += 7) {
        stream.update(data.subarray(i, Math.min(len, i + 7)));
      }
      expect(stream.digestHex()).toBe(oneShot);
    }
  });
});

describe("Exact BigInt Share rational arithmetic", () => {
  it("reduces fractions and computes exact arithmetic without floating-point drift", () => {
    expect(gcd(48n, 18n)).toBe(6n);
    expect(lcm(12n, 18n)).toBe(36n);
    const half = makeShare(2n, 4n);
    expect(half).toEqual({ numerator: 1n, denominator: 2n });
    const third = makeShare(1n, 3n);
    expect(addShare(half, third)).toEqual({ numerator: 5n, denominator: 6n });
    expect(subShare(half, third)).toEqual({ numerator: 1n, denominator: 6n });
    expect(mulShare(half, third)).toEqual({ numerator: 1n, denominator: 6n });
    expect(divShare(half, third)).toEqual({ numerator: 3n, denominator: 2n });
    expect(shareEquals(addShare(ZERO_SHARE, ONE_SHARE), ONE_SHARE)).toBe(true);
    expect(compareShare(third, half)).toBe(-1);
    expect(formatSharePercent(makeShare(9601n, 10000n), 2)).toBe("96.01%");
    expect(formatSharePercent(makeShare(1n, 8n), 1)).toBe("12.5%");
    expect(formatSharePercent(makeShare(2n, 3n), 2)).toBe("66.67%");
  });

  it("handles huge > 1024-bit BigInt Shares in shareToNumber without overflowing to NaN", () => {
    const hugeDen = 1n << 2048n;
    const hugeNum = (3n * hugeDen) / 4n;
    const huge = makeShare(hugeNum, hugeDen);
    expect(shareToNumber(huge)).toBeCloseTo(0.75, 12);
    const tiny = makeShare(1n, hugeDen);
    expect(Number.isFinite(shareToNumber(tiny))).toBe(true);
  });

  it("enforces strict canonical archive Share parsing", () => {
    expect(parseShare({ numerator: "0", denominator: "1" })).toEqual(
      ZERO_SHARE,
    );
    expect(parseShare({ numerator: "3", denominator: "7" })).toEqual({
      numerator: 3n,
      denominator: 7n,
    });
    // Non-reduced, non-canonical zero, leading zeros, zero denominator, extra fields
    expect(() => parseShare({ numerator: "2", denominator: "4" })).toThrow();
    expect(() => parseShare({ numerator: "0", denominator: "2" })).toThrow();
    expect(() => parseShare({ numerator: "01", denominator: "2" })).toThrow();
    expect(() => parseShare({ numerator: "1", denominator: "0" })).toThrow();
    expect(() => parseShare({ numerator: "-1", denominator: "2" })).toThrow();
    expect(() =>
      parseShare({ numerator: "1", denominator: "2", extra: "1" }),
    ).toThrow();
    // > 5000 digits rejected, 4301 digits accepted (matching Rust archive_ratios test)
    const den4301 = `${"9".repeat(4300)}1`;
    expect(
      parseShare({ numerator: "1", denominator: den4301 }).denominator,
    ).toBe(BigInt(den4301));
    const den5001 = `${"9".repeat(5000)}1`;
    expect(() =>
      parseShare({ numerator: "1", denominator: den5001 }),
    ).toThrow();
  });
});

describe("Strict POSIX USTAR reader", () => {
  it("reads valid USTAR entries and rejects malformed/adversarial headers", () => {
    const body = encodeUtf8('{"a":1}\n');
    const valid = buildUstar([{ path: "manifest.json", body }]);
    const reader = new UstarReader(valid);
    const entry = reader.readEntry("manifest.json", 1024);
    expect(entry.size).toBe(body.length);
    expect(entry.sha256).toBe(sha256Hex(body));
    reader.finish();

    // Bad checksum
    const badCksum = buildUstar([
      {
        path: "manifest.json",
        body,
        mutateHeader: (h) => {
          h.set(encodeUtf8("000000\0 "), 148);
        },
      },
    ]);
    expect(() =>
      new UstarReader(badCksum).readEntry("manifest.json", 1024),
    ).toThrow(UstarError);

    // PAX header typeflag 'x'
    const pax = buildUstar([
      {
        path: "manifest.json",
        body,
        mutateHeader: (h) => {
          h[156] = 0x78; // 'x'
        },
      },
    ]);
    expect(() => new UstarReader(pax).readEntry("manifest.json", 1024)).toThrow(
      /regular USTAR file/,
    );

    // Non-zero prefix
    const withPrefix = buildUstar([
      {
        path: "manifest.json",
        body,
        mutateHeader: (h) => {
          h[345] = 0x61;
        },
      },
    ]);
    expect(() =>
      new UstarReader(withPrefix).readEntry("manifest.json", 1024),
    ).toThrow(/unique archive path/);

    // Path traversal / absolute / backslash
    for (const badPath of ["../manifest.json", "/manifest.json", "a\\b"]) {
      const tar = buildUstar([{ path: badPath, body }]);
      expect(() =>
        new UstarReader(tar).readEntry("manifest.json", 1024),
      ).toThrow(/unique archive path/);
    }

    // Non-zero padding
    const badPad = buildUstar([
      {
        path: "manifest.json",
        body,
        mutatePadding: (pad) => {
          pad[0] = 1;
        },
      },
    ]);
    expect(() =>
      new UstarReader(badPad).readEntry("manifest.json", 1024),
    ).toThrow(/nonzero TAR padding/);

    // Trailing archive bytes
    const trailing = new Uint8Array(valid.length + 1);
    trailing.set(valid);
    const trailReader = new UstarReader(trailing);
    trailReader.readEntry("manifest.json", 1024);
    expect(() => trailReader.finish()).toThrow(/trailing archive bytes/);

    // Non-zero trailer
    const badTrailer = new Uint8Array(1024);
    badTrailer[512] = 1;
    const nonZeroTrailerTar = buildUstar(
      [{ path: "manifest.json", body }],
      badTrailer,
    );
    const nonZeroReader = new UstarReader(nonZeroTrailerTar);
    nonZeroReader.readEntry("manifest.json", 1024);
    expect(() => nonZeroReader.finish()).toThrow(/nonzero TAR padding/);
  });
});

describe("Canonical JSON & NDJSON decoder", () => {
  it("enforces sorted UTF-8 keys, u32 bare integers, no duplicates, and exact escapes", () => {
    const valid = encodeCanonicalJsonLine({ b: 2, a: 1, c: "hello" });
    expect(parseCanonicalJsonObject(valid)).toEqual({ a: 1, b: 2, c: "hello" });

    // UTF-8 byte order vs UTF-16 code unit order: U+E000 (0xEE 0x80 0x80) < U+10000 (0xF0 0x90 0x80 0x80)
    expect(compareUtf8Bytes("\uE000", "\u{10000}")).toBeLessThan(0);
    expect(encodeCanonicalJsonString({ "\u{10000}": 1, "\uE000": 2 })).toBe(
      '{"\uE000":2,"\u{10000}":1}',
    );

    const invalidCases = [
      '{"a":1}', // missing trailing \n
      '{"b":2,"a":1}\n', // unsorted keys
      '{"a": 1}\n', // whitespace
      '{"a":1,"a":1}\n', // duplicate key
      '{"version":1,"vers\\u0069on":1}\n', // unicode-escaped duplicate
      '{"a":"\\u0061"}\n', // noncanonical escape
      '{"a":"\\/"}\n', // escaped slash
      '{"a":1.0}\n', // float
      '{"a":1e0}\n', // scientific
      '{"a":-0}\n', // negative zero
      '{"a":-1}\n', // negative integer
      '{"a":4294967296}\n', // > u32::MAX
      "[1,2,3]\n", // top-level array instead of object
    ];
    for (const raw of invalidCases) {
      expect(
        () => parseCanonicalJsonObject(encodeUtf8(raw)),
        `expected rejection for ${raw}`,
      ).toThrow(CanonicalJsonError);
    }
  });

  it("enforces Evaluator 8 vs non-Evaluator-8 NDJSON record caps", () => {
    const bigLine = encodeUtf8(`{"pad":"${"x".repeat(300 * 1024)}"}\n`);
    expect(() =>
      forEachCanonicalNdjsonRecord(bigLine, MAX_RECORD, () => {}),
    ).toThrow(/NDJSON record exceeds bounds/);

    let count = 0;
    forEachCanonicalNdjsonRecord(bigLine, MAX_RECORD_V8, () => {
      count += 1;
    });
    expect(count).toBe(1);
  });

  it("parses compact Rust-field-order math arrays without forcing sorted keys", () => {
    const raw = encodeUtf8(
      '["emotiona-maximum-return-math",["emotiona-lines-math",1],{"version":1,"kind":"capped-continuation"}]\n',
    );
    const parsed = parseCompactJsonArrayLine(raw);
    expect(parsed.value[0]).toBe("emotiona-maximum-return-math");
    // Still rejects duplicate keys and whitespace
    expect(() =>
      parseCompactJsonArrayLine(encodeUtf8('[{"version":1,"version":1}]\n')),
    ).toThrow(CanonicalJsonError);
    expect(() => parseCompactJsonArrayLine(encodeUtf8('[ {"a":1}]\n'))).toThrow(
      CanonicalJsonError,
    );
  });
});
