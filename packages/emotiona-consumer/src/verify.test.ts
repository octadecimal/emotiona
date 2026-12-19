import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ONE_SHARE,
  USTAR_BLOCK_SIZE,
  encodeCanonicalJsonLine,
  encodeUtf8,
  makeShare,
  parseCanonicalJsonObject,
  sha256Hex,
  shareEquals,
  verifyArchive,
  type JsonObject,
} from "./index.js";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const V1_FIXTURE = resolve(
  REPO_ROOT,
  "crates/emotiona-export/examples/fixtures/lines-v1.tar",
);
const RUN_FIXTURES_DIR = resolve(
  REPO_ROOT,
  "crates/emotiona-export/tests/fixtures",
);

function loadFixture(path: string): Uint8Array {
  return new Uint8Array(readFileSync(path));
}

function loadRunFixture(filename: string): Uint8Array {
  return loadFixture(resolve(RUN_FIXTURES_DIR, filename));
}

interface TarPart {
  path: string;
  body: Uint8Array;
}

function unpackTar(archive: Uint8Array): TarPart[] {
  const parts: TarPart[] = [];
  let offset = 0;
  const decoder = new TextDecoder("utf-8");
  while (offset + USTAR_BLOCK_SIZE <= archive.length) {
    const header = archive.subarray(offset, offset + USTAR_BLOCK_SIZE);
    if (header.every((b) => b === 0)) {
      break;
    }
    const nulIdx = header.indexOf(0);
    const path = decoder.decode(
      header.subarray(0, nulIdx === -1 ? 100 : nulIdx),
    );
    const sizeText = decoder.decode(header.subarray(124, 135));
    const size = Number.parseInt(sizeText, 8);
    const bodyStart = offset + USTAR_BLOCK_SIZE;
    const body = new Uint8Array(archive.subarray(bodyStart, bodyStart + size));
    parts.push({ path, body });
    const padded = Math.ceil(size / USTAR_BLOCK_SIZE) * USTAR_BLOCK_SIZE;
    offset = bodyStart + padded;
  }
  return parts;
}

function packTar(
  parts: readonly TarPart[],
  mutateHeader?: (index: number, header: Uint8Array) => void,
): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (let idx = 0; idx < parts.length; idx += 1) {
    const part = parts[idx]!;
    const header = new Uint8Array(USTAR_BLOCK_SIZE);
    header.set(encodeUtf8(part.path).subarray(0, 100), 0);
    header.set(encodeUtf8("0000644\0"), 100);
    header.set(encodeUtf8("0000000\0"), 108);
    header.set(encodeUtf8("0000000\0"), 116);
    header.set(
      encodeUtf8(`${part.body.length.toString(8).padStart(11, "0")}\0`),
      124,
    );
    header.set(encodeUtf8("00000000000\0"), 136);
    header[156] = 0x30;
    header.set(encodeUtf8("ustar\0"), 257);
    header.set(encodeUtf8("00"), 263);
    header.fill(0x20, 148, 156);
    mutateHeader?.(idx, header);
    let sum = 0;
    for (let i = 0; i < USTAR_BLOCK_SIZE; i += 1) {
      sum += i >= 148 && i < 156 ? 0x20 : header[i]!;
    }
    if (header.subarray(148, 156).every((b) => b === 0x20)) {
      header.set(encodeUtf8(`${sum.toString(8).padStart(6, "0")}\0 `), 148);
    }
    chunks.push(header, part.body);
    const padLen =
      (USTAR_BLOCK_SIZE - (part.body.length % USTAR_BLOCK_SIZE)) %
      USTAR_BLOCK_SIZE;
    if (padLen > 0) {
      chunks.push(new Uint8Array(padLen));
    }
  }
  chunks.push(new Uint8Array(2 * USTAR_BLOCK_SIZE));
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function repackWithRecomputedDigests(
  archive: Uint8Array,
  mutate: (manifest: Record<string, unknown>, parts: TarPart[]) => void,
): Uint8Array {
  const parts = unpackTar(archive);
  const manifest = JSON.parse(
    new TextDecoder("utf-8").decode(parts[0]!.body),
  ) as Record<string, unknown>;
  mutate(manifest, parts);
  const files = manifest["files"] as Array<Record<string, unknown>>;
  for (let i = 1; i < parts.length; i += 1) {
    const fileEntry = files[i - 1];
    if (fileEntry !== undefined) {
      fileEntry["bytes"] = String(parts[i]!.body.length);
      fileEntry["sha256"] = sha256Hex(parts[i]!.body);
    }
  }
  parts[0]!.body = encodeCanonicalJsonLine(manifest as JsonObject);
  return packTar(parts);
}

function parseNdjson(bytes: Uint8Array): Record<string, unknown>[] {
  const text = new TextDecoder("utf-8").decode(bytes);
  return text
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function encodeNdjson(records: readonly Record<string, unknown>[]): Uint8Array {
  const lines = records.map((r) => encodeCanonicalJsonLine(r as JsonObject));
  const total = lines.reduce((acc, l) => acc + l.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const line of lines) {
    out.set(line, offset);
    offset += line.length;
  }
  return out;
}

describe("Golden Rust-generated archive verification", () => {
  it("verifies v1 illustrative lines-v1.tar", () => {
    const result = verifyArchive(loadFixture(V1_FIXTURE));
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    expect(result.archive.kind).toBe("v1-illustrative");
    if (result.archive.kind !== "v1-illustrative") {
      throw new Error("expected v1");
    }
    expect(result.archive.version).toBe(1);
    expect(result.archive.totalWeight).toBe(4n);
    expect(result.archive.hitWeight).toBe(1n);
    expect(result.archive.weightedReturn).toBe(2_750_000n);
    expect(result.archive.eventCount).toBe(10);
    expect(result.archive.pool).toHaveLength(2);
    expect(result.archive.rounds).toHaveLength(2);
    expect(result.archive.files).toHaveLength(5);
    expect(result.report.checks.container.status).toBe("pass");
    expect(result.report.checks.digests.status).toBe("pass");
    expect(result.report.checks.canonicalJson.status).toBe("pass");
    expect(result.report.checks.identities.status).toBe("pass");
    expect(result.report.checks.distributionMath.status).toBe("pass");
    expect(result.report.checks.eventLedger.status).toBe("pass");
    expect(result.report.offlineBoundary.rustReleaseGateOnly).toContain(
      "read_run_package",
    );
  });

  const runGoldenExpectations = [
    {
      file: "run-v2-core.tar",
      version: 2,
      evaluatorVersion: 1,
      capabilities: [],
      hasDistributionHash: false,
      hasSupplements: false,
      hasMaxReturn: false,
    },
    {
      file: "run-v3-supplemented.tar",
      version: 3,
      evaluatorVersion: 1,
      capabilities: [],
      hasDistributionHash: false,
      hasSupplements: true,
      hasMaxReturn: false,
    },
    {
      file: "run-v4-max-return.tar",
      version: 4,
      evaluatorVersion: 1,
      capabilities: [],
      hasDistributionHash: false,
      hasSupplements: true,
      hasMaxReturn: true,
    },
    {
      file: "run-v5-pinned.tar",
      version: 5,
      evaluatorVersion: 1,
      capabilities: [],
      hasDistributionHash: true,
      hasSupplements: false,
      hasMaxReturn: false,
    },
    {
      file: "run-v6-fitted.tar",
      version: 6,
      evaluatorVersion: 1,
      capabilities: [],
      hasDistributionHash: true,
      hasSupplements: true,
      hasMaxReturn: false,
    },
    {
      file: "run-v7-free-spins.tar",
      version: 7,
      evaluatorVersion: 5,
      capabilities: ["feature-transitions", "scoped-variables"],
      hasDistributionHash: false,
      hasSupplements: true,
      hasMaxReturn: false,
    },
    {
      file: "run-v8-composed-per-bucket.tar",
      version: 8,
      evaluatorVersion: 8,
      capabilities: [
        "feature-transitions",
        "scoped-variables",
        "grid-transformations",
        "locked-coins",
      ],
      hasDistributionHash: false,
      hasSupplements: true,
      hasMaxReturn: false,
    },
  ] as const;

  for (const spec of runGoldenExpectations) {
    it(`verifies real Rust golden fixture ${spec.file} (v${spec.version})`, () => {
      const bytes = loadRunFixture(spec.file);
      expect(bytes.length).toBeLessThan(32 * 1024);
      const result = verifyArchive(bytes);
      expect(
        result.ok,
        result.ok ? "" : `${result.error.stage}: ${result.error.message}`,
      ).toBe(true);
      if (!result.ok || result.archive.kind !== "run-package") {
        throw new Error("expected verified run-package");
      }
      const archive = result.archive;
      expect(archive.version).toBe(spec.version);
      expect(archive.packageKind).toBe("verified");
      expect(archive.math.evaluatorVersion).toBe(spec.evaluatorVersion);
      expect(archive.requiredEventCapabilities).toEqual(spec.capabilities);
      expect(shareEquals(archive.odds.totalMass, ONE_SHARE)).toBe(true);
      expect(archive.seedShortfalls).toEqual([]);
      expect(archive.distributionHash !== undefined).toBe(
        spec.hasDistributionHash,
      );
      expect(archive.maximumReturn !== undefined).toBe(spec.hasMaxReturn);
      expect(result.report.checks.container.status).toBe("pass");
      expect(result.report.checks.digests.status).toBe("pass");
      expect(result.report.checks.canonicalJson.status).toBe("pass");
      expect(result.report.checks.identities.status).toBe("pass");
      expect(result.report.checks.distributionMath.status).toBe("pass");
      expect(result.report.checks.supplements.status).toBe(
        spec.hasSupplements ? "pass" : "skipped",
      );
      expect(result.report.checks.eventLedger.status).toBe("pass");
    });
  }
});

describe("Adversarial mutation rejection across v1 and v2-v8", () => {
  it("rejects container, digest, and size-guard tampering", () => {
    const v2 = loadRunFixture("run-v2-core.tar");

    // maxArchiveBytes guard
    const tooBig = verifyArchive(v2, { maxArchiveBytes: v2.length - 1 });
    expect(tooBig.ok).toBe(false);
    if (!tooBig.ok) {
      expect(tooBig.error.stage).toBe("container");
    }

    // Corrupt TAR checksum
    const badCksum = new Uint8Array(v2);
    badCksum[148] = badCksum[148] === 0x30 ? 0x31 : 0x30;
    const resCksum = verifyArchive(badCksum);
    expect(resCksum.ok).toBe(false);
    if (!resCksum.ok) {
      expect(resCksum.error.stage).toBe("container");
    }

    // Trailing byte
    const trailing = new Uint8Array(v2.length + 1);
    trailing.set(v2);
    const resTrail = verifyArchive(trailing);
    expect(resTrail.ok).toBe(false);
    if (!resTrail.ok) {
      expect(resTrail.error.stage).toBe("container");
    }

    // Digest mismatch (mutate definition without updating manifest digest)
    const parts = unpackTar(v2);
    const mutatedDef = new Uint8Array(parts[1]!.body);
    mutatedDef[0] = mutatedDef[0]! ^ 1;
    parts[1]!.body = mutatedDef;
    const badDigest = packTar(parts);
    const resDigest = verifyArchive(badDigest);
    expect(resDigest.ok).toBe(false);
    if (!resDigest.ok) {
      expect(resDigest.error.stage).toBe("digests");
    }
  });

  it("rejects identity hash mismatches (mathHash, planHash, runHash, distributionHash, checkpointSha256)", () => {
    const v2 = loadRunFixture("run-v2-core.tar");
    const v5 = loadRunFixture("run-v5-pinned.tar");
    const v6 = loadRunFixture("run-v6-fitted.tar");
    const v3 = loadRunFixture("run-v3-supplemented.tar");

    // mathHash mismatch
    const badMath = repackWithRecomputedDigests(v2, (m) => {
      m["mathHash"] = "0".repeat(64);
    });
    const rMath = verifyArchive(badMath);
    expect(rMath.ok).toBe(false);
    if (!rMath.ok) expect(rMath.error.stage).toBe("identities");

    // planHash mismatch
    const badPlan = repackWithRecomputedDigests(v2, (m) => {
      m["planHash"] = "0".repeat(64);
    });
    const rPlan = verifyArchive(badPlan);
    expect(rPlan.ok).toBe(false);
    if (!rPlan.ok) expect(rPlan.error.stage).toBe("identities");

    // runHash mismatch
    const badRun = repackWithRecomputedDigests(v2, (m) => {
      m["runHash"] = "0".repeat(64);
    });
    const rRun = verifyArchive(badRun);
    expect(rRun.ok).toBe(false);
    if (!rRun.ok) expect(rRun.error.stage).toBe("identities");

    // v5 distributionHash mismatch
    const badDistV5 = repackWithRecomputedDigests(v5, (m) => {
      m["distributionHash"] = "0".repeat(64);
    });
    const rDistV5 = verifyArchive(badDistV5);
    expect(rDistV5.ok).toBe(false);
    if (!rDistV5.ok) expect(rDistV5.error.stage).toBe("identities");

    // v6 distributionHash mismatch when priority edited in targets.json
    const badDistV6 = repackWithRecomputedDigests(v6, (_m, parts) => {
      const targets = parseCanonicalJsonObject(parts[2]!.body);
      const clone = JSON.parse(JSON.stringify(targets)) as {
        diversityFits: Record<
          string,
          { preferences: { priorities: Record<string, number> } }
        >;
      };
      clone.diversityFits["2000000"]!.preferences.priorities["symbols"] = 5;
      parts[2]!.body = encodeCanonicalJsonLine(clone);
    });
    const rDistV6 = verifyArchive(badDistV6);
    expect(rDistV6.ok).toBe(false);
    if (!rDistV6.ok) expect(rDistV6.error.stage).toBe("identities");

    // replay-evidence.json checkpointSha256 tampering
    const badReplay = repackWithRecomputedDigests(v3, (_m, parts) => {
      const replayPart = parts.find((p) => p.path === "replay-evidence.json")!;
      const obj = JSON.parse(
        new TextDecoder("utf-8").decode(replayPart.body),
      ) as Record<string, unknown>;
      obj["checkpointSha256"] = "0".repeat(64);
      replayPart.body = encodeCanonicalJsonLine(obj as JsonObject);
    });
    const rReplay = verifyArchive(badReplay);
    expect(rReplay.ok).toBe(false);
    if (!rReplay.ok) expect(rReplay.error.stage).toBe("supplements");

    // math-report.json tampering
    const badMathReport = repackWithRecomputedDigests(v3, (_m, parts) => {
      const reportPart = parts.find((p) => p.path === "math-report.json")!;
      const obj = JSON.parse(
        new TextDecoder("utf-8").decode(reportPart.body),
      ) as { odds: Record<string, unknown> };
      obj.odds["roundCount"] = 999;
      reportPart.body = encodeCanonicalJsonLine(obj as unknown as JsonObject);
    });
    const rMathReport = verifyArchive(badMathReport);
    expect(rMathReport.ok).toBe(false);
    if (!rMathReport.ok) expect(rMathReport.error.stage).toBe("supplements");
  });

  it("rejects version, capability, rational distribution, and event ledger tampering", () => {
    const v2 = loadRunFixture("run-v2-core.tar");
    const v4 = loadRunFixture("run-v4-max-return.tar");
    const v6 = loadRunFixture("run-v6-fitted.tar");
    const v8 = loadRunFixture("run-v8-composed-per-bucket.tar");

    // Wrong archiveVersion (v2 relabeled as v3)
    const wrongVer = repackWithRecomputedDigests(v2, (m) => {
      m["version"] = 3;
    });
    expect(verifyArchive(wrongVer).ok).toBe(false);

    // Stripped capability on v8
    const missingCap = repackWithRecomputedDigests(v8, (m) => {
      m["requiredEventCapabilities"] = [
        "feature-transitions",
        "scoped-variables",
        "grid-transformations",
      ];
    });
    const rCap = verifyArchive(missingCap);
    expect(rCap.ok).toBe(false);
    if (!rCap.ok) expect(rCap.error.stage).toBe("identities");

    // Tampered maximumReturn policy
    const badPolicy = repackWithRecomputedDigests(v4, (m) => {
      const mr = m["maximumReturn"] as { policy: { kind: string } };
      mr.policy.kind = "natural-limit";
    });
    const rPol = verifyArchive(badPolicy);
    expect(rPol.ok).toBe(false);
    if (!rPol.ok) expect(rPol.error.stage).toBe("identities");

    // Tampered pool weight breaking exact rational sum
    const badWeight = repackWithRecomputedDigests(v2, (_m, parts) => {
      const rows = parseNdjson(parts[3]!.body);
      rows[0]!["weight"] = { numerator: "1", denominator: "999" };
      parts[3]!.body = encodeNdjson(rows);
    });
    const rWeight = verifyArchive(badWeight);
    expect(rWeight.ok).toBe(false);
    if (!rWeight.ok) expect(rWeight.error.stage).toBe("distributionMath");

    // Tampered fitted weight in v6 preserving bucket sum would still fail unit check
    const badFitWeight = repackWithRecomputedDigests(v6, (_m, parts) => {
      const rows = parseNdjson(parts[3]!.body);
      const w0 = rows[0]!["weight"] as {
        numerator: string;
        denominator: string;
      };
      const modified = makeShare(
        BigInt(w0.numerator) + 1n,
        BigInt(w0.denominator),
      );
      rows[0]!["weight"] = {
        numerator: modified.numerator.toString(),
        denominator: modified.denominator.toString(),
      };
      parts[3]!.body = encodeNdjson(rows);
    });
    const rFit = verifyArchive(badFitWeight);
    expect(rFit.ok).toBe(false);
    if (!rFit.ok) expect(rFit.error.stage).toBe("distributionMath");

    // Tampered round total in events.ndjson on v8: first caught by replay-evidence.json eventsSha256...
    const badTotalStaleReplay = repackWithRecomputedDigests(v8, (_m, parts) => {
      const rounds = parseNdjson(parts[4]!.body);
      rounds[0]!["total"] = "999999999";
      parts[4]!.body = encodeNdjson(rounds);
    });
    const rTotalStale = verifyArchive(badTotalStaleReplay);
    expect(rTotalStale.ok).toBe(false);
    if (!rTotalStale.ok) expect(rTotalStale.error.stage).toBe("supplements");

    // ...and even if replay-evidence.json is forged to match, eventLedger still rejects it.
    const badTotalForgedReplay = repackWithRecomputedDigests(
      v8,
      (_m, parts) => {
        const rounds = parseNdjson(parts[4]!.body);
        rounds[0]!["total"] = "999999999";
        parts[4]!.body = encodeNdjson(rounds);
        const replayPart = parts.find(
          (p) => p.path === "replay-evidence.json",
        )!;
        const replayObj = JSON.parse(
          new TextDecoder("utf-8").decode(replayPart.body),
        ) as Record<string, unknown>;
        replayObj["eventsSha256"] = sha256Hex(parts[4]!.body);
        replayPart.body = encodeCanonicalJsonLine(replayObj as JsonObject);
      },
    );
    const rTotalForged = verifyArchive(badTotalForgedReplay);
    expect(rTotalForged.ok).toBe(false);
    if (!rTotalForged.ok) expect(rTotalForged.error.stage).toBe("eventLedger");

    // Missing round in events.ndjson
    const missingRound = repackWithRecomputedDigests(v2, (_m, parts) => {
      const rounds = parseNdjson(parts[4]!.body);
      rounds.pop();
      parts[4]!.body = encodeNdjson(rounds);
    });
    const rMissing = verifyArchive(missingRound);
    expect(rMissing.ok).toBe(false);
    if (!rMissing.ok) expect(rMissing.error.stage).toBe("eventLedger");

    // Tampered runningTotal in events.ndjson
    const badRunningTotal = repackWithRecomputedDigests(v2, (_m, parts) => {
      const rounds = parseNdjson(parts[4]!.body);
      const events = rounds[0]!["events"] as Array<Record<string, unknown>>;
      events[0]!["runningTotal"] = "1";
      parts[4]!.body = encodeNdjson(rounds);
    });
    const rRunTotal = verifyArchive(badRunningTotal);
    expect(rRunTotal.ok).toBe(false);
    if (!rRunTotal.ok) expect(rRunTotal.error.stage).toBe("eventLedger");

    // Verified archive disclosing a seed shortfall must be rejected
    const badShortfall = repackWithRecomputedDigests(v2, (m) => {
      m["seedShortfalls"] = [
        {
          scope: "exact",
          lower: "0",
          upper: "0",
          required: "5",
          actual: "1",
        },
      ];
    });
    const rShortfall = verifyArchive(badShortfall);
    expect(rShortfall.ok).toBe(false);
    if (!rShortfall.ok) expect(rShortfall.error.stage).toBe("distributionMath");

    // Undeclared capability event injected into v2
    const badEventCap = repackWithRecomputedDigests(v2, (_m, parts) => {
      const rounds = parseNdjson(parts[4]!.body);
      const events = rounds[0]!["events"] as Array<Record<string, unknown>>;
      events.splice(1, 0, {
        sequence: 1,
        modePath: ["base", "bonus"],
        delta: "0",
        runningTotal: "0",
        payload: { kind: "feature-entered" },
      });
      for (let i = 0; i < events.length; i += 1) {
        events[i]!["sequence"] = i;
      }
      parts[4]!.body = encodeNdjson(rounds);
    });
    const rEventCap = verifyArchive(badEventCap);
    expect(rEventCap.ok).toBe(false);
    if (!rEventCap.ok) expect(rEventCap.error.stage).toBe("eventLedger");

    // Noncanonical JSON inside archive (whitespace / duplicate unicode-escaped key / float)
    for (const [oldText, newText] of [
      ['"version":2', '"version":2.0'],
      ['"version":2', '"version":2,"vers\\u0069on":2'],
      ['"version":2', '"version": 2'],
    ] as const) {
      const parts = unpackTar(v2);
      const text = new TextDecoder("utf-8").decode(parts[0]!.body);
      expect(text).toContain(oldText);
      parts[0]!.body = encodeUtf8(text.replace(oldText, newText));
      const res = verifyArchive(packTar(parts));
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.stage).toBe("canonicalJson");
    }
  });

  it("rejects v1 event ledger and stop/grid tampering", () => {
    const v1 = loadFixture(V1_FIXTURE);
    const badStop = repackWithRecomputedDigests(v1, (_m, parts) => {
      const rounds = parseNdjson(parts[4]!.body);
      const events = rounds[0]!["events"] as Array<{
        payload: { stops?: number[] };
      }>;
      events[1]!.payload.stops![0] = 1;
      parts[4]!.body = encodeNdjson(rounds);
    });
    const res = verifyArchive(badStop);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.stage).toBe("eventLedger");
    }
  });
});
