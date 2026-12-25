/**
 * Full offline verifier for `v1` (`illustrative`) consumer archives,
 * matching `crates/emotiona-export/src/{lib,wire,playback}.rs`.
 */

import {
  MAX_RECORD,
  forEachCanonicalNdjsonRecord,
  parseCanonicalJsonObject,
  type JsonObject,
} from "./canonical-json.js";
import {
  MAX_U64,
  asJsonArray,
  asJsonObject,
  asString,
  asU32,
  assertExactKeys,
  isValidArchiveId,
  isValidSha256Hex,
  parseAmountU64,
  parseRoundAwardU128,
} from "./parse-helpers.js";
import { WAGER_UNITS, makeShare } from "./rational.js";
import type {
  ArchiveFileEntry,
  V1DefinitionAward,
  V1DefinitionLine,
  V1PoolRound,
  V1Provenance,
  V1Snapshot,
  VerificationChecks,
  VerificationStageName,
  VerificationStageResult,
  VerifiedV1Archive,
} from "./types.js";
import { UstarReader, type UstarEntry } from "./ustar.js";

export const V1_MANIFEST_LIMIT = 16 * 1024;
const MAX_ROUNDS = 100_000;
const MAX_SYMBOLS = 256;
const MAX_STOPS = 8192;
const MAX_LINES = 243;

const V1_CORE_FILES = [
  { path: "definition.json", limit: 1024 * 1024 },
  { path: "targets.json", limit: 1024 * 1024 },
  { path: "pool.ndjson", limit: 16 * 1024 * 1024 },
  { path: "events.ndjson", limit: 128 * 1024 * 1024 },
] as const;

interface V1ManifestParsed {
  readonly files: readonly {
    readonly path: string;
    readonly bytes: number;
    readonly sha256: string;
  }[];
  readonly provenance: V1Provenance;
  readonly evidence: {
    readonly roundCount: number;
    readonly eventCount: number;
    readonly totalWeight: bigint;
    readonly hitWeight: bigint;
    readonly weightedReturn: bigint;
  };
}

export class StageFailure extends Error {
  readonly stage: VerificationStageName;
  readonly checks: VerificationChecks | undefined;

  constructor(
    stage: VerificationStageName,
    message: string,
    checks?: VerificationChecks,
  ) {
    super(message);
    this.name = "StageFailure";
    this.stage = stage;
    this.checks = checks;
  }
}

function parseV1Manifest(obj: JsonObject): V1ManifestParsed {
  assertExactKeys(
    obj,
    ["version", "kind", "files", "provenance", "evidence"],
    [],
    "v1 manifest",
  );
  const version = asU32(obj["version"], "manifest.version");
  const kind = asString(obj["kind"], "manifest.kind");
  if (version !== 1) {
    throw new Error("unsupported package or provenance version");
  }
  if (kind !== "illustrative") {
    throw new Error("unknown variant for package kind");
  }

  const provObj = asJsonObject(obj["provenance"], "manifest.provenance");
  assertExactKeys(
    provObj,
    [
      "runId",
      "revisionId",
      "definitionId",
      "snapshotId",
      "definitionVersion",
      "snapshotVersion",
      "evaluatorVersion",
      "streamId",
      "streamVersion",
      "roundVersion",
    ],
    [],
    "manifest.provenance",
  );
  const provenance: V1Provenance = {
    runId: asString(provObj["runId"], "provenance.runId"),
    revisionId: asString(provObj["revisionId"], "provenance.revisionId"),
    definitionId: asString(provObj["definitionId"], "provenance.definitionId"),
    snapshotId: asString(provObj["snapshotId"], "provenance.snapshotId"),
    definitionVersion: asU32(
      provObj["definitionVersion"],
      "provenance.definitionVersion",
    ),
    snapshotVersion: asU32(
      provObj["snapshotVersion"],
      "provenance.snapshotVersion",
    ),
    evaluatorVersion: asU32(
      provObj["evaluatorVersion"],
      "provenance.evaluatorVersion",
    ),
    streamId: asString(provObj["streamId"], "provenance.streamId"),
    streamVersion: asU32(provObj["streamVersion"], "provenance.streamVersion"),
    roundVersion: asU32(provObj["roundVersion"], "provenance.roundVersion"),
  };
  if (
    provenance.definitionVersion !== 1 ||
    provenance.snapshotVersion !== 1 ||
    provenance.evaluatorVersion !== 1 ||
    provenance.streamVersion !== 1 ||
    provenance.roundVersion !== 1 ||
    provenance.streamId !== "fixture"
  ) {
    throw new Error("unsupported package or provenance version");
  }
  if (
    !isValidArchiveId(provenance.runId) ||
    !isValidArchiveId(provenance.revisionId) ||
    !isValidArchiveId(provenance.definitionId) ||
    !isValidArchiveId(provenance.snapshotId)
  ) {
    throw new Error("invalid run provenance");
  }

  const evObj = asJsonObject(obj["evidence"], "manifest.evidence");
  assertExactKeys(
    evObj,
    ["roundCount", "eventCount", "totalWeight", "hitWeight", "weightedReturn"],
    [],
    "manifest.evidence",
  );
  const roundCountBig = parseAmountU64(
    evObj["roundCount"],
    "evidence.roundCount",
  );
  const eventCountBig = parseAmountU64(
    evObj["eventCount"],
    "evidence.eventCount",
  );
  const totalWeight = parseAmountU64(
    evObj["totalWeight"],
    "evidence.totalWeight",
  );
  const hitWeight = parseAmountU64(evObj["hitWeight"], "evidence.hitWeight");
  const weightedReturn = parseRoundAwardU128(
    evObj["weightedReturn"],
    "evidence.weightedReturn",
  );
  if (
    roundCountBig < 1n ||
    roundCountBig > BigInt(MAX_ROUNDS) ||
    totalWeight <= 0n ||
    eventCountBig > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw new Error("invalid declared pool bounds");
  }

  const filesArr = asJsonArray(obj["files"], "manifest.files");
  if (filesArr.length !== V1_CORE_FILES.length) {
    throw new Error("invalid manifest files count");
  }
  const files: { path: string; bytes: number; sha256: string }[] = [];
  for (let i = 0; i < V1_CORE_FILES.length; i += 1) {
    const expected = V1_CORE_FILES[i]!;
    const item = asJsonObject(filesArr[i], `manifest.files[${i}]`);
    assertExactKeys(
      item,
      ["path", "bytes", "sha256"],
      [],
      `manifest.files[${i}]`,
    );
    const path = asString(item["path"], `files[${i}].path`);
    const bytesBig = parseAmountU64(item["bytes"], `files[${i}].bytes`);
    const sha256 = asString(item["sha256"], `files[${i}].sha256`);
    if (
      path !== expected.path ||
      bytesBig < 1n ||
      bytesBig > BigInt(expected.limit) ||
      !isValidSha256Hex(sha256)
    ) {
      throw new Error(`invalid manifest entry for ${expected.path}`);
    }
    files.push({ path, bytes: Number(bytesBig), sha256 });
  }

  return {
    files,
    provenance,
    evidence: {
      roundCount: Number(roundCountBig),
      eventCount: Number(eventCountBig),
      totalWeight,
      hitWeight,
      weightedReturn,
    },
  };
}

function parseV1Snapshot(
  obj: JsonObject,
  provenance: V1Provenance,
): V1Snapshot {
  assertExactKeys(
    obj,
    ["version", "id", "evaluatorVersion", "definition"],
    [],
    "v1 snapshot",
  );
  const version = asU32(obj["version"], "snapshot.version");
  const id = asString(obj["id"], "snapshot.id");
  const evaluatorVersion = asU32(
    obj["evaluatorVersion"],
    "snapshot.evaluatorVersion",
  );
  const defObj = asJsonObject(obj["definition"], "snapshot.definition");
  assertExactKeys(
    defObj,
    ["version", "id", "modeId", "symbols", "strips", "lines", "awards"],
    ["independentWeights"],
    "snapshot.definition",
  );
  if (
    Object.hasOwn(defObj, "independentWeights") &&
    defObj["independentWeights"] !== null
  ) {
    throw new Error("unsupported version or Lines source");
  }

  const defVersion = asU32(defObj["version"], "definition.version");
  const defId = asString(defObj["id"], "definition.id");
  const modeId = asString(defObj["modeId"], "definition.modeId");
  if (
    version !== provenance.snapshotVersion ||
    evaluatorVersion !== provenance.evaluatorVersion ||
    defVersion !== provenance.definitionVersion ||
    defId !== provenance.definitionId ||
    id !== provenance.snapshotId
  ) {
    throw new Error("definition disagrees with provenance");
  }

  const symbolsArr = asJsonArray(defObj["symbols"], "definition.symbols");
  if (
    !isValidArchiveId(modeId) ||
    symbolsArr.length < 1 ||
    symbolsArr.length > MAX_SYMBOLS
  ) {
    throw new Error("definition exceeds v1 bounds or contains invalid IDs");
  }
  const symbolSet = new Set<string>();
  const symbols: string[] = [];
  for (let i = 0; i < symbolsArr.length; i += 1) {
    const sym = asString(symbolsArr[i], `definition.symbols[${i}]`);
    if (!isValidArchiveId(sym) || symbolSet.has(sym)) {
      throw new Error("invalid symbol IDs");
    }
    symbolSet.add(sym);
    symbols.push(sym);
  }

  const stripsArr = asJsonArray(defObj["strips"], "definition.strips");
  if (stripsArr.length !== 5) {
    throw new Error("invalid strip count");
  }
  const strips: string[][] = [];
  for (let r = 0; r < 5; r += 1) {
    const stripArr = asJsonArray(stripsArr[r], `definition.strips[${r}]`);
    if (stripArr.length === 0 || stripArr.length > MAX_STOPS) {
      throw new Error("invalid strip");
    }
    const strip: string[] = [];
    for (let s = 0; s < stripArr.length; s += 1) {
      const sym = asString(stripArr[s], `definition.strips[${r}][${s}]`);
      if (!symbolSet.has(sym)) {
        throw new Error("invalid strip");
      }
      strip.push(sym);
    }
    strips.push(strip);
  }

  const linesArr = asJsonArray(defObj["lines"], "definition.lines");
  if (linesArr.length > MAX_LINES) {
    throw new Error("definition exceeds v1 bounds or contains invalid IDs");
  }
  const lineIds = new Set<string>();
  const lineGeoms = new Set<string>();
  const lines: V1DefinitionLine[] = [];
  for (let i = 0; i < linesArr.length; i += 1) {
    const lineObj = asJsonObject(linesArr[i], `definition.lines[${i}]`);
    assertExactKeys(lineObj, ["id", "rows"], [], `definition.lines[${i}]`);
    const lineId = asString(lineObj["id"], `lines[${i}].id`);
    const rowsArr = asJsonArray(lineObj["rows"], `lines[${i}].rows`);
    if (
      !isValidArchiveId(lineId) ||
      lineIds.has(lineId) ||
      rowsArr.length !== 5
    ) {
      throw new Error("invalid lines");
    }
    lineIds.add(lineId);
    const rows: [number, number, number, number, number] = [
      asU32(rowsArr[0], "row0"),
      asU32(rowsArr[1], "row1"),
      asU32(rowsArr[2], "row2"),
      asU32(rowsArr[3], "row3"),
      asU32(rowsArr[4], "row4"),
    ];
    if (rows.some((r) => r >= 3)) {
      throw new Error("invalid lines");
    }
    const geomKey = rows.join(",");
    if (lineGeoms.has(geomKey)) {
      throw new Error("invalid lines");
    }
    lineGeoms.add(geomKey);
    lines.push({ id: lineId, rows });
  }

  const awardsArr = asJsonArray(defObj["awards"], "definition.awards");
  if (awardsArr.length > 5 * MAX_SYMBOLS) {
    throw new Error("definition exceeds v1 bounds or contains invalid IDs");
  }
  const awardKeys = new Set<string>();
  const awards: V1DefinitionAward[] = [];
  for (let i = 0; i < awardsArr.length; i += 1) {
    const awardObj = asJsonObject(awardsArr[i], `definition.awards[${i}]`);
    assertExactKeys(
      awardObj,
      ["symbolId", "count", "amount"],
      [],
      `definition.awards[${i}]`,
    );
    const symbolId = asString(awardObj["symbolId"], `awards[${i}].symbolId`);
    const count = asU32(awardObj["count"], `awards[${i}].count`);
    const amount = parseAmountU64(awardObj["amount"], `awards[${i}].amount`);
    const key = `${symbolId}\0${count}`;
    if (
      !symbolSet.has(symbolId) ||
      count < 1 ||
      count > 5 ||
      amount <= 0n ||
      awardKeys.has(key)
    ) {
      throw new Error("invalid awards");
    }
    awardKeys.add(key);
    awards.push({ symbolId, count, amount });
  }

  return {
    version,
    id,
    evaluatorVersion,
    definition: {
      version: defVersion,
      id: defId,
      modeId,
      symbols,
      strips,
      lines,
      awards,
    },
  };
}

function validateV1Round(
  roundObj: JsonObject,
  poolRow: V1PoolRound,
  snapshot: V1Snapshot,
): number {
  assertExactKeys(
    roundObj,
    ["version", "id", "snapshotId", "wager", "events"],
    [],
    "v1 round",
  );
  const version = asU32(roundObj["version"], "round.version");
  const id = asString(roundObj["id"], "round.id");
  const snapshotId = asString(roundObj["snapshotId"], "round.snapshotId");
  const wager = parseAmountU64(roundObj["wager"], "round.wager");
  if (
    version !== 1 ||
    id !== poolRow.roundId ||
    snapshotId !== snapshot.id ||
    wager !== WAGER_UNITS
  ) {
    throw new Error("invalid round version, reference or wager");
  }

  const eventsArr = asJsonArray(roundObj["events"], "round.events");
  if (eventsArr.length < 4) {
    throw new Error("invalid round event order");
  }

  const def = snapshot.definition;
  const parsedEvents = eventsArr.map((raw, idx) => {
    const ev = asJsonObject(raw, `events[${idx}]`);
    assertExactKeys(
      ev,
      ["id", "sequence", "modePath", "delta", "runningTotal", "payload"],
      [],
      `events[${idx}]`,
    );
    const payload = asJsonObject(ev["payload"], `events[${idx}].payload`);
    const kind = asString(payload["kind"], `events[${idx}].payload.kind`);
    const modePathArr = asJsonArray(ev["modePath"], `events[${idx}].modePath`);
    const modePath = modePathArr.map((m, mi) =>
      asString(m, `events[${idx}].modePath[${mi}]`),
    );
    return {
      id: asString(ev["id"], `events[${idx}].id`),
      sequence: asU32(ev["sequence"], `events[${idx}].sequence`),
      modePath,
      delta: parseAmountU64(ev["delta"], `events[${idx}].delta`),
      runningTotal: parseAmountU64(
        ev["runningTotal"],
        `events[${idx}].runningTotal`,
      ),
      payload,
      kind,
    };
  });

  const startEv = parsedEvents[0]!;
  const gridEv = parsedEvents[1]!;
  const winsEv = parsedEvents[2]!;
  const endEv = parsedEvents[parsedEvents.length - 1]!;
  const credits = parsedEvents.slice(3, parsedEvents.length - 1);

  if (
    startEv.kind !== "round-started" ||
    gridEv.kind !== "grid-revealed" ||
    winsEv.kind !== "wins-evaluated" ||
    endEv.kind !== "round-completed"
  ) {
    throw new Error("invalid round event order");
  }
  assertExactKeys(startEv.payload, ["kind"], [], "round-started");
  assertExactKeys(
    gridEv.payload,
    ["kind", "stops", "columns"],
    [],
    "grid-revealed",
  );
  assertExactKeys(winsEv.payload, ["kind", "wins"], [], "wins-evaluated");
  assertExactKeys(endEv.payload, ["kind"], [], "round-completed");

  const stopsArr = asJsonArray(gridEv.payload["stops"], "grid-revealed.stops");
  const colsArr = asJsonArray(
    gridEv.payload["columns"],
    "grid-revealed.columns",
  );
  if (stopsArr.length !== 5 || colsArr.length !== 5) {
    throw new Error("grid disagrees with recorded stop references");
  }
  const columns: string[][] = [];
  for (let reel = 0; reel < 5; reel += 1) {
    const stop = asU32(stopsArr[reel], `stops[${reel}]`);
    const strip = def.strips[reel]!;
    const colArr = asJsonArray(colsArr[reel], `columns[${reel}]`);
    if (stop >= strip.length || colArr.length !== 3) {
      throw new Error("grid disagrees with recorded stop references");
    }
    const col: string[] = [];
    for (let row = 0; row < 3; row += 1) {
      const sym = asString(colArr[row], `columns[${reel}][${row}]`);
      if (sym !== strip[(stop + row) % strip.length]) {
        throw new Error("grid disagrees with recorded stop references");
      }
      col.push(sym);
    }
    columns.push(col);
  }

  const winsArr = asJsonArray(winsEv.payload["wins"], "wins-evaluated.wins");
  if (winsArr.length !== credits.length || winsArr.length > def.lines.length) {
    throw new Error("invalid credit count");
  }

  const lineMap = new Map(def.lines.map((l) => [l.id, l]));
  const seenWinLines = new Set<string>();
  for (let i = 0; i < winsArr.length; i += 1) {
    const winObj = asJsonObject(winsArr[i], `wins[${i}]`);
    assertExactKeys(
      winObj,
      ["lineId", "symbolId", "positions", "amount"],
      [],
      `wins[${i}]`,
    );
    const lineId = asString(winObj["lineId"], `wins[${i}].lineId`);
    const symbolId = asString(winObj["symbolId"], `wins[${i}].symbolId`);
    const positionsArr = asJsonArray(
      winObj["positions"],
      `wins[${i}].positions`,
    );
    const amount = parseAmountU64(winObj["amount"], `wins[${i}].amount`);
    const line = lineMap.get(lineId);
    if (line === undefined) {
      throw new Error("unknown winning line");
    }
    if (
      seenWinLines.has(lineId) ||
      positionsArr.length < 1 ||
      positionsArr.length > 5
    ) {
      throw new Error("invalid win reference");
    }
    seenWinLines.add(lineId);
    for (let p = 0; p < positionsArr.length; p += 1) {
      const pair = asJsonArray(positionsArr[p], `wins[${i}].positions[${p}]`);
      if (pair.length !== 2) {
        throw new Error("invalid win reference");
      }
      const reel = asU32(pair[0], "win.reel");
      const row = asU32(pair[1], "win.row");
      if (
        reel !== p ||
        row !== line.rows[p] ||
        columns[reel]?.[row] !== symbolId
      ) {
        throw new Error("invalid win reference");
      }
    }
    const hasAward = def.awards.some(
      (a) =>
        a.symbolId === symbolId &&
        a.count === positionsArr.length &&
        a.amount === amount,
    );
    if (!hasAward) {
      throw new Error("invalid win reference");
    }

    const credit = credits[i]!;
    if (credit.kind !== "award-applied") {
      throw new Error("invalid award credit");
    }
    assertExactKeys(credit.payload, ["kind", "lineId"], [], "award-applied");
    if (credit.payload["lineId"] !== lineId || credit.delta !== amount) {
      throw new Error("invalid award credit");
    }
  }

  const seenEventIds = new Set<string>();
  let total = 0n;
  for (let seq = 0; seq < parsedEvents.length; seq += 1) {
    const ev = parsedEvents[seq]!;
    total += ev.delta;
    if (total > MAX_U64) {
      throw new Error("award sum overflow");
    }
    if (
      ev.sequence !== seq ||
      !isValidArchiveId(ev.id) ||
      seenEventIds.has(ev.id) ||
      ev.modePath.length !== 1 ||
      ev.modePath[0] !== def.modeId ||
      ev.runningTotal !== total ||
      (ev.delta !== 0n && ev.kind !== "award-applied")
    ) {
      throw new Error("invalid event ledger");
    }
    seenEventIds.add(ev.id);
  }
  if (total !== poolRow.grossReturn) {
    throw new Error("round return disagrees with pool");
  }

  return parsedEvents.length;
}

export function verifyV1Archive(
  reader: UstarReader,
  manifestEntry: UstarEntry,
  manifestObj: JsonObject,
): {
  readonly archive: VerifiedV1Archive;
  readonly checks: VerificationChecks;
} {
  const checks: Record<VerificationStageName, VerificationStageResult> = {
    container: { status: "skipped", message: "pending" },
    digests: { status: "skipped", message: "pending" },
    canonicalJson: { status: "skipped", message: "pending" },
    identities: { status: "skipped", message: "pending" },
    distributionMath: { status: "skipped", message: "pending" },
    supplements: {
      status: "skipped",
      message: "v1 illustrative archives do not include supplements",
    },
    eventLedger: { status: "skipped", message: "pending" },
  };

  if (manifestEntry.size > V1_MANIFEST_LIMIT) {
    throw new StageFailure(
      "container",
      "manifest.json exceeds v1 entry bounds",
    );
  }

  let manifest: V1ManifestParsed;
  try {
    manifest = parseV1Manifest(manifestObj);
  } catch (err) {
    throw new StageFailure(
      "canonicalJson",
      err instanceof Error ? err.message : "invalid v1 manifest",
    );
  }

  const files: ArchiveFileEntry[] = [
    {
      path: manifestEntry.path,
      bytes: manifestEntry.size,
      sha256: manifestEntry.sha256,
      rawBytes: manifestEntry.bytes,
    },
  ];

  // Read the 4 listed entries and check exact USTAR framing, length, and SHA-256 digests.
  const entries: UstarEntry[] = [];
  for (let i = 0; i < V1_CORE_FILES.length; i += 1) {
    const spec = V1_CORE_FILES[i]!;
    const listed = manifest.files[i]!;
    try {
      const entry = reader.readEntry(spec.path, spec.limit, {
        bytes: listed.bytes,
        sha256: listed.sha256,
      });
      entries.push(entry);
      files.push({
        path: entry.path,
        bytes: entry.size,
        sha256: entry.sha256,
        rawBytes: entry.bytes,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "USTAR entry error";
      const stage: VerificationStageName = msg.includes("digest mismatch")
        ? "digests"
        : "container";
      throw new StageFailure(stage, msg);
    }
  }

  try {
    reader.finish();
  } catch (err) {
    throw new StageFailure(
      "container",
      err instanceof Error ? err.message : "invalid USTAR trailer",
    );
  }
  checks.container = {
    status: "pass",
    message:
      "Valid strict POSIX USTAR framing, bounds, padding, and 1024-byte zero trailer",
  };
  checks.digests = {
    status: "pass",
    message: `All ${entries.length} listed files match declared byte lengths and SHA-256 digests`,
  };

  // Parse canonical JSON entries: definition.json, targets.json, pool.ndjson
  let snapshot: V1Snapshot;
  let targetsPayouts: { grossReturn: bigint; weight: bigint }[];
  const pool: V1PoolRound[] = [];
  const rounds: JsonObject[] = [];

  try {
    const snapshotObj = parseCanonicalJsonObject(entries[0]!.bytes);
    snapshot = parseV1Snapshot(snapshotObj, manifest.provenance);

    const targetsObj = parseCanonicalJsonObject(entries[1]!.bytes);
    assertExactKeys(
      targetsObj,
      ["version", "kind", "payouts"],
      [],
      "v1 targets",
    );
    const tVersion = asU32(targetsObj["version"], "targets.version");
    const tKind = asString(targetsObj["kind"], "targets.kind");
    if (tVersion !== 1 || tKind !== "illustrative") {
      throw new Error("unsupported target section");
    }
    const payoutsArr = asJsonArray(targetsObj["payouts"], "targets.payouts");
    targetsPayouts = payoutsArr.map((item, idx) => {
      const obj = asJsonObject(item, `targets.payouts[${idx}]`);
      assertExactKeys(obj, ["return", "weight"], [], `targets.payouts[${idx}]`);
      return {
        grossReturn: parseAmountU64(
          obj["return"],
          `targets.payouts[${idx}].return`,
        ),
        weight: parseAmountU64(obj["weight"], `targets.payouts[${idx}].weight`),
      };
    });

    const poolIds = new Set<string>();
    const poolSeeds = new Set<bigint>();
    forEachCanonicalNdjsonRecord(entries[2]!.bytes, MAX_RECORD, (record) => {
      if (
        pool.length >= manifest.evidence.roundCount ||
        pool.length >= MAX_ROUNDS
      ) {
        throw new Error("too many pool records");
      }
      assertExactKeys(
        record,
        ["roundId", "seed", "weight", "return"],
        [],
        "v1 pool record",
      );
      const roundId = asString(record["roundId"], "pool.roundId");
      const seed = parseAmountU64(record["seed"], "pool.seed");
      const weight = parseAmountU64(record["weight"], "pool.weight");
      const grossReturn = parseAmountU64(record["return"], "pool.return");
      if (!isValidArchiveId(roundId) || weight <= 0n) {
        throw new Error("invalid pool record");
      }
      if (poolIds.has(roundId) || poolSeeds.has(seed)) {
        throw new Error("duplicate pool ID or seed");
      }
      poolIds.add(roundId);
      poolSeeds.add(seed);
      pool.push({ roundId, seed, weight, grossReturn });
    });
    if (pool.length !== manifest.evidence.roundCount) {
      throw new Error("wrong pool record count");
    }

    forEachCanonicalNdjsonRecord(entries[3]!.bytes, MAX_RECORD, (record) => {
      if (rounds.length >= pool.length) {
        throw new Error("extra round record");
      }
      rounds.push(record);
    });
    if (rounds.length < pool.length) {
      throw new Error("missing round record");
    }
  } catch (err) {
    throw new StageFailure(
      "canonicalJson",
      err instanceof Error ? err.message : "invalid canonical JSON",
    );
  }
  checks.canonicalJson = {
    status: "pass",
    message:
      "Valid canonical UTF-8 JSON and NDJSON across all v1 archive entries",
  };
  checks.identities = {
    status: "pass",
    message: `Provenance bound to snapshot ${snapshot.id} (v1 illustrative)`,
  };

  // Distribution math checks
  let totalWeight = 0n;
  const payoutWeights = new Map<bigint, bigint>();
  try {
    for (const row of pool) {
      totalWeight += row.weight;
      if (totalWeight > MAX_U64) {
        throw new Error("pool weight sum overflow");
      }
      payoutWeights.set(
        row.grossReturn,
        (payoutWeights.get(row.grossReturn) ?? 0n) + row.weight,
      );
    }
    const sortedPayouts = [...payoutWeights.entries()].sort((a, b) =>
      a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
    );
    const hitWeight = totalWeight - (payoutWeights.get(0n) ?? 0n);
    let weightedReturn = 0n;
    for (const [payout, weight] of sortedPayouts) {
      weightedReturn += payout * weight;
    }

    if (
      manifest.evidence.totalWeight !== totalWeight ||
      manifest.evidence.hitWeight !== hitWeight ||
      manifest.evidence.weightedReturn !== weightedReturn
    ) {
      throw new Error("manifest evidence disagrees with delivered records");
    }
    if (
      targetsPayouts.length !== sortedPayouts.length ||
      targetsPayouts.some((t, idx) => {
        const pair = sortedPayouts[idx]!;
        return t.grossReturn !== pair[0] || t.weight !== pair[1];
      })
    ) {
      throw new Error(
        "illustrative target payouts disagree with delivered records",
      );
    }

    checks.distributionMath = {
      status: "pass",
      message: `Exact integer weights verified (totalWeight=${totalWeight.toString()}, ${sortedPayouts.length} payout buckets)`,
    };

    // Event ledger validation
    let eventCount = 0;
    try {
      for (let i = 0; i < pool.length; i += 1) {
        eventCount += validateV1Round(rounds[i]!, pool[i]!, snapshot);
      }
      if (manifest.evidence.eventCount !== eventCount) {
        throw new Error("manifest evidence disagrees with delivered records");
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "invalid event ledger";
      throw new StageFailure("eventLedger", message, {
        ...checks,
        eventLedger: { status: "fail", message },
      });
    }

    const sortedMap = new Map<bigint, bigint>(sortedPayouts);
    const hitRate = makeShare(hitWeight, totalWeight);
    const rtp = makeShare(weightedReturn, totalWeight * WAGER_UNITS);

    checks.eventLedger = {
      status: "pass",
      message: `All ${rounds.length} rounds (${eventCount} events) verified against cyclic stops, lines, awards, and running totals`,
    };

    return {
      archive: {
        kind: "v1-illustrative",
        version: 1,
        provenance: manifest.provenance,
        snapshot,
        pool,
        rounds,
        payoutWeights: sortedMap,
        totalWeight,
        hitWeight,
        weightedReturn,
        hitRate,
        rtp,
        eventCount,
        files,
      },
      checks,
    };
  } catch (err) {
    if (err instanceof StageFailure) {
      throw err;
    }
    throw new StageFailure(
      "distributionMath",
      err instanceof Error ? err.message : "distribution math mismatch",
    );
  }
}
