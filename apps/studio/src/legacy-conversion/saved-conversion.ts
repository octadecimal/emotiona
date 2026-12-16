import {
  createGamesClient,
  readRecord,
  REEL_MODEL,
  SYMBOL_MODEL,
} from "../games/client";
import { decodeFixedDraft, FIXED_MODEL } from "../games/fixed-draft";
import { decodeSavedReelDraft } from "../games/reel-draft";
import { decodeSavedSymbolDraft } from "../games/symbol-draft";
import { draftRunSpec } from "../reels/draft/draft";
import type { ReelRunSpec } from "../reels/draft/wire";
import { prepareSymbolPlan } from "../symbols/draft";
import type { SymbolRunSpec } from "../symbols/types";
import {
  autoSetting,
  clusteringRange,
  decodeLinesDraft,
  weightRange,
} from "../studio-preview/lines-draft";
import type { LinesDraft } from "../studio-preview/lines-draft";
import { multiplier } from "../studio-preview/paytable-model";
import {
  encodeEditor,
  requireId,
  revisionDefinition,
} from "../studio-preview/revision-client";
import { maxCellWeight } from "../round-contract/independent";
import { starterMix } from "../targets/live-mix-starter";
import { describeLegacyGrid } from "./legacy-conversion";

type GridSpec = SymbolRunSpec | ReelRunSpec;
type LegacySource =
  | { kind: "draft"; gameId: string; revision: number; model: string }
  | { kind: "run"; gameId: string; revision: number; runId: string };

function fixedStudy(): never {
  throw new Error(
    "Fixed Payouts supplies payout targets without symbols or game rules. Reopen the original result here, or start a Lines draft and define its rules and targets.",
  );
}

function invalidDraft(status: "corrupt" | "unsupported"): never {
  throw new Error(
    status === "unsupported"
      ? "This draft uses an unsupported version. Open it with the matching Studio version, or select a saved result to preview that configuration."
      : "This draft could not be read. Recover it in the original editor, or select a saved result to preview that configuration.",
  );
}

function draftSpec(model: string, raw: unknown): GridSpec {
  if (raw === undefined)
    throw new Error("Save a legacy draft or select a saved result to convert.");
  if (model === REEL_MODEL) {
    const decoded = decodeSavedReelDraft(raw);
    if (decoded.status !== "ready") return invalidDraft(decoded.status);
    return draftRunSpec(decoded.draft.applied);
  }
  if (model === SYMBOL_MODEL) {
    const decoded = decodeSavedSymbolDraft(raw);
    if (decoded.status !== "ready") return invalidDraft(decoded.status);
    const result = prepareSymbolPlan(decoded.draft.draft);
    if (!result.valid) throw new Error(result.issue.message);
    return result.value;
  }
  if (model === FIXED_MODEL) {
    const decoded = decodeFixedDraft(raw);
    if (decoded.status !== "ready") return invalidDraft(decoded.status);
    return fixedStudy();
  }
  return invalidDraft("unsupported");
}

function gcd(first: number, second: number): number {
  return second === 0 ? first : gcd(second, first % second);
}

function symbolLabel(name: string) {
  let label = "";
  for (const character of name) {
    if (label.length + character.length > 48) break;
    label += character;
  }
  return label;
}

function previewGrid(spec: GridSpec) {
  const { rules, source, symbols, awards, issues } = describeLegacyGrid(
    spec.model,
  );
  if (issues.length || rules.mode !== "lines")
    throw new Error(
      `${issues.map(({ message }) => message).join(" ")} Reopen the original or set up new rules in Studio 1.x.`,
    );

  const gaps = [
    "Starter payout targets and the default Hard stop maximum return policy apply to this copy. Review them and check feasibility before generating. Legacy targets, quotas, seeds and results stay with the original.",
    "Symbol colors, tiers, groups and fit settings start with Studio defaults.",
  ];
  if (symbols.some(({ name, art }) => name.length > 48 || art.length > 12))
    gaps.push(
      "Long symbol labels are shortened and long artwork labels use a placeholder.",
    );

  let cellWeights: readonly (readonly [string, number])[] | undefined;
  if (source.kind === "weighted") {
    const divisor = source.weights.reduce(
      (factor, { weight }) => gcd(factor, weight),
      0,
    );
    cellWeights = source.weights.map(({ symbolId, weight }) => [
      symbolId,
      weight / divisor,
    ]);
    if (cellWeights.some(([, weight]) => weight > maxCellWeight))
      throw new Error(
        "The independent cell weights exceed Studio's range after exact reduction. Keep the original or set new weights manually in Studio 1.x.",
      );
    gaps.push(
      "Independent weights keep their exact ratios. Inactive cyclic reels each start with one stop per symbol.",
    );
  }
  const draft = decodeLinesDraft({
    symbols: symbols.map(({ id, name, art }) => ({
      id,
      name: symbolLabel(name),
      icon: art && art.length <= 12 ? art : "◆",
      color: "#64748b",
      tier: "Medium",
      groups: [],
      enabled: true,
      weight: autoSetting(1, weightRange),
      clustering: autoSetting(0, clusteringRange),
    })),
    source: cellWeights ? "independent" : "cyclic",
    cellWeights,
    targets: starterMix,
    strips:
      source.kind === "cyclic"
        ? source.strips
        : Array.from({ length: 5 }, () => symbols.map(({ id }) => id)),
    lines: rules.paths.map((rows, index) => ({
      id: `line-${index + 1}`,
      rows,
    })),
    awards: awards.map(({ symbolId, count, totalWagerMillionths }) => {
      if (totalWagerMillionths === null)
        throw new Error("This award cannot be copied exactly.");
      return {
        symbolId,
        count,
        multiplier: multiplier(BigInt(totalWagerMillionths)),
      };
    }),
  });

  return {
    draft,
    gaps,
    format: source.kind === "cyclic" ? "Reel Strips v3" : "Symbols v2",
    sourceLabel:
      source.kind === "cyclic"
        ? "Cyclic reels · original stop order and origin"
        : "Independent cells · exact relative weights",
    rtp: spec.rtpMicros / 1_000_000,
    hit: spec.hitMicros / 1_000_000,
    poolSize: spec.poolSize,
  };
}

export function createLegacyConversionClient(owner: string) {
  const games = createGamesClient((path, init) => fetch(path, init), {
    reels: true,
  });
  return {
    async preview(gameId: string, runId: string | null, signal: AbortSignal) {
      const context = await games.connect(owner, signal);
      const game = await games.detail(context, gameId, "detail", signal);
      let source: LegacySource;
      let spec: GridSpec;
      if (runId) {
        const revision =
          game.access === "owner" ? game.contentRevision : game.publicRevision;
        const run = await games.run(context, gameId, runId, revision, signal);
        if (run.availability !== "available")
          throw new Error(
            "This result is unavailable. Select a readable result or reopen the original.",
          );
        if (!run.model) return fixedStudy();
        source = { kind: "run", gameId, revision, runId };
        spec = run.submitted.spec;
      } else {
        if (game.access !== "owner")
          throw new Error(
            "Open a published result to preview a shared configuration.",
          );
        const model = game.working.activeModel;
        source = {
          kind: "draft",
          gameId,
          revision: game.contentRevision,
          model,
        };
        spec = draftSpec(model, game.working.drafts[model]);
      }
      return {
        ...previewGrid(spec),
        title: `${Array.from(game.title).slice(0, 65).join("").trimEnd()} Lines copy`,
        source,
      };
    },
    async copy(
      source: LegacySource,
      title: string,
      draft: LinesDraft,
      operationId: string,
      signal: AbortSignal,
    ) {
      const definition = await revisionDefinition(draft);
      signal.throwIfAborted();
      const context = await games.connect(owner, signal);
      return requireId(
        readRecord(
          await games.versioned(
            context,
            {
              type: "copyLegacyDraft",
              operationId,
              title,
              source,
              definition,
              editor: encodeEditor(draft),
            },
            signal,
          ),
        ).gameId,
      );
    },
  };
}
