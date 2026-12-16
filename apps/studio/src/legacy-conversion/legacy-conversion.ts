import type { ReelModel } from "../reels/draft/wire";
import {
  createReelWorkspaceClient,
  postReelWorkspace,
} from "../reels/workspace/service";
import type { VerifiedReelReplay } from "../reels/workspace/service";
import { sendStudioRequest } from "../service-transport";
import { createSymbolClient } from "../symbols/client";
import { formatFraction, fraction } from "../symbols/exact";
import type { VerifiedSymbolReplay } from "../symbols/files";
import type { SymbolModel, SymbolRules } from "../symbols/types";
import { MAX_SYMBOL_BUNDLE_BYTES } from "../symbols/wire";
import { createServiceClient, PAYOUTS } from "../targets/service";
import type { VerifiedReplay } from "../targets/service";

const UNITS_PER_WAGER = 1_000_000n;

type HistoricalReplay =
  | { readonly format: "fixed-payouts"; readonly replay: VerifiedReplay }
  | { readonly format: "symbols"; readonly replay: VerifiedSymbolReplay }
  | { readonly format: "reel-strips"; readonly replay: VerifiedReelReplay };

type ReplayPath = "/api/v1/replay" | "/api/v2/replay" | "/api/v3/replay";
type ReplayTransport = (
  path: ReplayPath,
  raw: string,
  signal: AbortSignal,
) => Promise<Response>;

type StakeSemantics = "total-wager" | "one-stake-per-line";
interface CopyRequest {
  readonly draftId: string;
  readonly stake: StakeSemantics | null;
}

interface Provenance {
  readonly format: HistoricalReplay["format"];
  readonly gameId: string;
  readonly sha256: string;
}

interface DraftIdentity {
  readonly id: string;
  readonly title: string;
  readonly source: Provenance;
}

interface AwardCopy {
  readonly symbolId: string;
  readonly count: number;
  readonly hundredths: number;
  readonly totalWagerRatio: string;
  readonly totalWagerMillionths: string | null;
}

type GridSource =
  | {
      readonly kind: "weighted";
      readonly weights: readonly { symbolId: string; weight: number }[];
    }
  | {
      readonly kind: "cyclic";
      readonly strips: readonly (readonly string[])[];
      readonly topStopOrigin: 0;
    };

interface Issue {
  readonly code:
    | "invalid-draft-id"
    | "stake-required"
    | "stake-mismatch"
    | "rules-required"
    | "unsupported-source"
    | "unsupported-layout"
    | "unsupported-rule"
    | "award-not-exact";
  readonly path: string;
  readonly message: string;
}

function declaredFormat(raw: string): HistoricalReplay["format"] {
  const envelope: unknown = JSON.parse(raw);
  if (
    typeof envelope === "object" &&
    envelope !== null &&
    !Array.isArray(envelope)
  ) {
    // Dispatch only. The original verifier receives the untouched source text
    // and validates the full envelope, including its exact tokens.
    if ("bundleVersion" in envelope && !("schemaVersion" in envelope)) {
      if (envelope.bundleVersion === 2) return "symbols";
      if (envelope.bundleVersion === 3) return "reel-strips";
    }
    if (
      !("bundleVersion" in envelope) &&
      "schemaVersion" in envelope &&
      envelope.schemaVersion === 1 &&
      "engineVersion" in envelope &&
      envelope.engineVersion === 1
    )
      return "fixed-payouts";
  }
  throw new Error("Unsupported legacy bundle version.");
}

const postReplay: ReplayTransport = (path, body, signal) =>
  path === "/api/v3/replay"
    ? postReelWorkspace("replay", body, signal)
    : sendStudioRequest(path, body, signal);

async function replayOriginal(
  raw: string,
  signal: AbortSignal,
  post: ReplayTransport,
): Promise<HistoricalReplay> {
  const format = declaredFormat(raw);
  switch (format) {
    case "fixed-payouts":
      return {
        format,
        replay: await createServiceClient((_path, body, signal) =>
          post("/api/v1/replay", body, signal),
        ).replayJson(raw, signal),
      };
    case "symbols":
      return {
        format,
        replay: await createSymbolClient((_path, body, signal) =>
          post("/api/v2/replay", body, signal),
        ).replayJson(raw, signal),
      };
    case "reel-strips":
      return {
        format,
        replay: await createReelWorkspaceClient((_operation, body, signal) =>
          post("/api/v3/replay", body, signal),
        ).replay(raw, undefined, signal),
      };
  }
}

/** Open caller-authorized bundle bytes. Conversion never writes to legacy storage. */
export async function readLegacy(
  input: Uint8Array,
  signal: AbortSignal,
  post: ReplayTransport = postReplay,
) {
  signal.throwIfAborted();
  if (input.byteLength > MAX_SYMBOL_BUNDLE_BYTES)
    throw new Error("Open an Emotiona JSON file of at most 16 MiB.");
  const bytes = Uint8Array.from(input);
  const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    bytes,
  );
  const historical = await replayOriginal(raw, signal, post);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  signal.throwIfAborted();
  const sha256 = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return {
    get originalBytes() {
      return bytes.slice();
    },
    get historical(): HistoricalReplay {
      return structuredClone(historical);
    },
    convert(request: CopyRequest) {
      return convert(historical, sha256, request);
    },
  };
}

function blocked(issue: Issue) {
  return {
    draft: null,
    report: { status: "blocked", issues: [issue] },
  } as const;
}

function convert(
  historical: HistoricalReplay,
  sha256: string,
  { draftId, stake }: CopyRequest,
) {
  const { format, replay } = historical;
  const { gameId, title } = format === "reel-strips" ? replay.bundle : replay;
  if (!/^[A-Za-z0-9_.-]{1,64}$/u.test(draftId) || draftId === gameId) {
    return blocked({
      code: "invalid-draft-id",
      path: "/draftId",
      message:
        "Supply a new draft ID with 1 to 64 letters, digits, dots, underscores or hyphens.",
    });
  }
  if (stake !== "total-wager" && stake !== "one-stake-per-line") {
    return blocked({
      code: "stake-required",
      path: "/stake",
      message:
        "Confirm whether legacy amounts use the total wager or one stake per payline.",
    });
  }
  const rules =
    format === "fixed-payouts" ? null : replay.submitted.spec.model.rules;
  const expected =
    rules?.mode === "lines" ? "one-stake-per-line" : "total-wager";
  if (stake !== expected) {
    return blocked({
      code: "stake-mismatch",
      path: "/stake",
      message:
        expected === "one-stake-per-line"
          ? "This legacy Lines model charges one stake per payline."
          : "This legacy format uses one stake for the total wager.",
    });
  }
  const identity = { id: draftId, title, source: { format, gameId, sha256 } };
  if (format === "fixed-payouts") {
    const { rtpPercent, hitPercent, volatility, poolSize, quotas } =
      replay.spec;
    const issue: Issue = {
      code: "rules-required",
      path: "/targets",
      message:
        "Define game rules and check feasibility for this legacy payout study.",
    };
    return {
      report: { status: "needs-authoring", issues: [issue] },
      draft: {
        ...identity,
        kind: "targets",
        targets: {
          rtpPercent,
          hitPercent,
          volatility,
          poolSize,
          payouts: PAYOUTS.map((payout) =>
            (BigInt(payout * 2) * (UNITS_PER_WAGER / 2n)).toString(),
          ),
          quotas: structuredClone(quotas),
        },
      },
    } as const;
  }
  const { model, rtpMicros, hitMicros, volatility, poolSize, quotas } =
    replay.submitted.spec;
  return gridCopy(identity, model, {
    rtpMicros,
    hitMicros,
    volatility,
    poolSize,
    quotas: structuredClone(quotas),
  });
}

export function describeLegacyGrid(model: SymbolModel | ReelModel) {
  const { columns, rows } = model;
  const symbols = model.symbols.map(({ id, name, art }) => ({ id, name, art }));
  const rules: SymbolRules = structuredClone(model.rules);
  let source: GridSource;
  const issues: Issue[] = [];
  if ("strips" in model) {
    source = {
      kind: "cyclic",
      topStopOrigin: 0,
      strips: model.strips.map((strip) =>
        strip.map((stop) => {
          const symbol = symbols[stop];
          if (!symbol) throw new Error("Verified reel stop has no symbol.");
          return symbol.id;
        }),
      ),
    };
  } else {
    source = {
      kind: "weighted",
      weights: model.symbols.map(({ id, weight }) => ({
        symbolId: id,
        weight,
      })),
    };
  }
  if (columns !== 5 || rows !== 3) {
    issues.push({
      code: "unsupported-layout",
      path: "/spec/model",
      message: "The v1 Lines evaluator requires five columns and three rows.",
    });
  }
  if (rules.mode !== "lines" || rules.direction !== "left") {
    issues.push({
      code: "unsupported-rule",
      path: "/spec/model/rules",
      message:
        "The v1 Lines evaluator only pays contiguous matches from the left edge.",
    });
  }

  const stakes = rules.mode === "lines" ? rules.paths.length : 1;
  const awards: AwardCopy[] = [];
  for (const [symbolIndex, symbol] of model.symbols.entries()) {
    for (const [tierIndex, tier] of symbol.tiers.entries()) {
      const ratio = fraction(BigInt(tier.award), 100n * BigInt(stakes));
      const scaled = ratio.numerator * UNITS_PER_WAGER;
      const exact = scaled % ratio.denominator === 0n;
      if (!exact) {
        issues.push({
          code: "award-not-exact",
          path:
            "/spec/model/symbols/" +
            symbolIndex +
            "/tiers/" +
            tierIndex +
            "/award",
          message:
            "This award cannot be expressed as whole millionths of the total wager.",
        });
      }
      awards.push({
        symbolId: symbol.id,
        count: tier.count,
        hundredths: tier.award,
        totalWagerRatio: formatFraction(ratio),
        totalWagerMillionths: exact
          ? (scaled / ratio.denominator).toString()
          : null,
      });
    }
  }
  return { columns, rows, symbols, rules, source, awards, issues };
}

function gridCopy(
  identity: DraftIdentity,
  model: SymbolModel | ReelModel,
  targets: Pick<
    VerifiedSymbolReplay["submitted"]["spec"],
    "rtpMicros" | "hitMicros" | "volatility" | "poolSize" | "quotas"
  >,
) {
  const { columns, rows, symbols, rules, source, awards, issues } =
    describeLegacyGrid(model);
  if (source.kind === "weighted") {
    issues.unshift({
      code: "unsupported-source",
      path: "/spec/model/symbols",
      message:
        "Independent weighted cell draws need an evaluator that supports that source.",
    });
  }
  const modeId = "base";
  const linesDefinition =
    issues.length === 0 && source.kind === "cyclic" && rules.mode === "lines"
      ? JSON.stringify({
          version: 1,
          evaluatorVersion: 1,
          streamVersion: 1,
          id: identity.id,
          modeId,
          modes: [
            {
              id: modeId,
              symbols: symbols.map(({ id }) => id),
              strips: source.strips,
              lines: rules.paths.map((rows, index) => ({
                id: "line-" + (index + 1).toString().padStart(2, "0"),
                rows,
              })),
              awards: awards.map(({ symbolId, count, totalWagerRatio }) => ({
                symbolId,
                count,
                amount: [totalWagerRatio],
                quantize: "exact",
              })),
            },
          ],
        })
      : null;
  return {
    report: {
      status: linesDefinition ? "ready-for-resolution" : "needs-authoring",
      issues,
    },
    draft: {
      ...identity,
      kind: "grid",
      grid: { columns, rows, source },
      rules,
      symbols,
      awards,
      targets,
      linesDefinition,
    },
  } as const;
}
