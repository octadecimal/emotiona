import { readRecord } from "../games/client";
import { composedEvaluatorVersion } from "../round-contract/composed";
import { resolveLinesMath } from "../round-contract/resolution";
import { isActive, isFullLayout } from "../round-contract/topology";
import {
  activeLines,
  decodeLinesDraft,
  draftDimensions,
  linesAuthoringJson,
  reelHeightFor,
  sameDimensions,
} from "../studio-preview/lines-draft";
import type { LinesDraft } from "../studio-preview/lines-draft";
import { orchardLines } from "../studio-preview/lines-starter";
import { multiplier } from "../studio-preview/paytable-model";
import {
  decodeEditorJson,
  encodeEditor,
} from "../studio-preview/revision-client";
import { readImportJson, readTable, requireBoundedImport } from "./input";
import type { TableKind } from "./input";
import { preserveFeatureTrigger } from "./feature-trigger";

const format = "emotiona-lines-editor";
const version = 1;
const units =
  "total-wager multipliers; payout targets in millionths; reel and row indices from zero";

export function exportDefinition(draft: LinesDraft) {
  const source = encodeEditor({ format, version, units, draft });
  requireBoundedImport(source);
  return source;
}

export function previewDefinition(text: string) {
  const wire = readRecord(readImportJson(text));
  if (wire.format === undefined) {
    return readAuthoringDefinition(text);
  }
  if (
    wire.format !== format ||
    wire.version !== version ||
    wire.units !== units
  )
    throw new Error(
      "Use the supported Lines editor definition and its declared units.",
    );
  if (Object.keys(wire).length !== 4)
    throw new Error("Unexpected fields in the Lines editor definition.");
  const rawInput = readRecord(wire.draft);
  const input = { ...rawInput };
  // Normalize legacy top-level featureWeights before unknown-key validation so
  // older Studio editor definitions import cleanly into modeOverrides.
  const hadLegacyFeatureWeights = input.featureWeights !== undefined;
  const draft = decodeLinesDraft(decodeEditorJson(JSON.stringify(input)));
  const knownKeys = new Set(Object.keys(draft));
  knownKeys.add("dimensions");
  if (hadLegacyFeatureWeights && draft.freeSpins) {
    knownKeys.add("featureWeights");
  }
  if (input.modeOverrides !== undefined) {
    knownKeys.add("modeOverrides");
  }
  const unknown = Object.keys(input).find((key) => !knownKeys.has(key));
  if (unknown) throw new Error(`Unsupported draft setting “${unknown}”.`);
  const targets = input.targets === undefined ? {} : readRecord(input.targets);
  const unknownTarget = Object.entries(targets).find(([key, value]) => {
    if (key === "roundTargets" && Array.isArray(value) && value.length === 0)
      return false;
    return !Object.hasOwn(draft.targets, key);
  });
  if (unknownTarget)
    throw new Error(`Unsupported target setting “${unknownTarget[0]}”.`);
  return draft;
}

function readAuthoringDefinition(text: string) {
  const resolved = resolveLinesMath(text);
  const { definition, winRules, evaluatorVersion, maximumReturnPolicy } =
    resolved;
  // The editable base mode has a fixed ID. Converting feature or independent
  // authoring without editor metadata would discard modes or dormant reels.
  const source = readRecord(readImportJson(text));
  const template = orchardLines.symbols[0];
  if (!template) throw new Error("The symbol starter is unavailable.");
  if (evaluatorVersion === composedEvaluatorVersion) {
    const comp = resolved.composed;
    if (
      !comp ||
      comp.base.modeId !== "base" ||
      !Array.isArray(source.modes) ||
      source.modes.length !== 1 ||
      comp.features.length > 0 ||
      comp.featureModes.length > 0 ||
      comp.base.independentWeights !== undefined ||
      comp.base.strips === undefined ||
      comp.base.gridEffects !== null
    ) {
      throw new Error(
        "Use a Studio editor definition to preserve modes, features or independent reels.",
      );
    }
    const composedWinRules =
      comp.layout !== undefined && !isFullLayout(comp.layout, comp.dimensions)
        ? { ...comp.base.winRules, layout: comp.layout }
        : comp.base.winRules;
    return decodeLinesDraft({
      dimensions: comp.dimensions,
      symbols: comp.base.symbols.map((id) => ({
        ...template,
        id,
        name: id.slice(0, 48),
        icon: "◆",
        groups: [],
      })),
      strips: comp.base.strips,
      lines: comp.base.lines,
      awards: comp.base.awards.map(({ symbolId, count, amount }) => ({
        symbolId,
        count,
        multiplier: multiplier(BigInt(amount)),
      })),
      winRules: composedWinRules,
      maximumReturnPolicy,
    });
  }
  if (
    definition.modeId !== "base" ||
    !Array.isArray(source.modes) ||
    source.modes.length !== 1 ||
    ![1, 4, 6].some((version) => version === evaluatorVersion) ||
    definition.independentWeights
  )
    throw new Error(
      "Use a Studio editor definition to preserve modes, features or independent reels.",
    );
  return decodeLinesDraft({
    symbols: definition.symbols.map((id) => ({
      ...template,
      id,
      name: id.slice(0, 48),
      icon: "◆",
      groups: [],
    })),
    strips: definition.strips,
    lines: definition.lines,
    awards: definition.awards.map(({ symbolId, count, amount }) => ({
      symbolId,
      count,
      multiplier: multiplier(BigInt(amount)),
    })),
    winRules,
    maximumReturnPolicy,
  });
}

export function previewTable(text: string, draft: LinesDraft, kind: TableKind) {
  const rows = readTable(text, kind);
  const { reels } = draftDimensions(draft);
  const enabled = new Set(
    draft.symbols.filter(({ enabled }) => enabled).map(({ id }) => id),
  );
  function symbol(id: string) {
    if (!enabled.has(id))
      throw new Error(
        `Unknown symbol ID “${id}”. Enable or map that symbol first.`,
      );
    return id;
  }

  if (kind === "paytable") {
    const awards = rows.map(([id = "", count = "", multiplier = ""]) => ({
      symbolId: symbol(id),
      count: tableInteger(count, reels),
      multiplier,
    }));
    return decodeLinesDraft({ ...draft, awards, paytable: undefined });
  }

  const strips = Array.from({ length: reels }, () => new Map<number, string>());
  for (const [reel = "", stop = "", id = ""] of rows) {
    const strip = strips[tableInteger(reel, reels) - 1];
    if (!strip) throw new Error("Choose an existing reel.");
    const position = tableInteger(stop, 4096);
    if (strip.has(position))
      throw new Error(`Duplicate stop ${stop} on reel ${reel}.`);
    strip.set(position, symbol(id));
  }
  const ordered = strips.map((strip, reel) =>
    Array.from({ length: strip.size }, (_, index) => {
      const id = strip.get(index + 1);
      if (!id)
        throw new Error(
          `Reel ${reel + 1} needs consecutive stops beginning at 1.`,
        );
      return id;
    }),
  );
  for (const { reel, stop } of draft.lockedStops ?? []) {
    if (ordered[reel]?.[stop] !== draft.strips[reel]?.[stop])
      throw new Error(
        `Unlock stop ${stop + 1} on reel ${reel + 1} to change it.`,
      );
  }
  return preserveFeatureTrigger(
    draft,
    decodeLinesDraft({ ...draft, strips: ordered }),
  );
}

function tableInteger(value: string, max: number) {
  const number = Number(value);
  if (!/^[1-9][0-9]*$/u.test(value) || number > max)
    throw new Error(`Enter a whole number from 1 to ${max}.`);
  return number;
}

export const libraryParts = [
  { id: "symbols", label: "Symbol settings" },
  { id: "lines", label: "Paths" },
  { id: "reels", label: "Reel sources, weights and constraints" },
  { id: "pays", label: "Paytable" },
  { id: "mix", label: "Target mix" },
] as const;

export type LibraryPart = (typeof libraryParts)[number]["id"];

export function librarySymbolMappings(
  current: LinesDraft,
  source: LinesDraft,
  parts: readonly LibraryPart[],
) {
  const requirements = new Map<string, boolean>();
  const enabled = current.symbols.filter((symbol) => symbol.enabled);
  if (parts.includes("symbols"))
    for (const { id } of source.symbols) requirements.set(id, false);
  if (parts.includes("pays")) {
    for (const { symbolId, policy } of source.paytable?.rules ?? [])
      requirements.set(
        symbolId,
        requirements.get(symbolId) === true || policy !== "Disabled",
      );
    for (const { symbolId } of source.awards) requirements.set(symbolId, true);
  }
  if (parts.includes("reels")) {
    for (const strip of source.strips)
      for (const id of strip) requirements.set(id, true);
    for (const [id] of source.cellWeights ?? []) requirements.set(id, true);
    for (const { counts } of source.reelConstraints ?? [])
      for (const { symbolId } of counts) requirements.set(symbolId, true);
    for (const { rows } of source.reelWeights ?? [])
      for (const { symbolId } of rows) requirements.set(symbolId, true);
  }
  return [...requirements.keys()].sort().map((id) => {
    const requiresEnabled = requirements.get(id) === true;
    return {
      id,
      requiresEnabled,
      destinations: requiresEnabled ? enabled : current.symbols,
    };
  });
}

export function adoptLibraryParts(
  current: LinesDraft,
  source: LinesDraft,
  parts: readonly LibraryPart[],
  mapping: Readonly<Record<string, string>>,
) {
  if (!parts.length) throw new Error("Choose at least one component.");
  const resolvedSource = resolveLinesMath(linesAuthoringJson(source));
  const { evaluatorVersion } = resolvedSource;
  const isSingleModeV8 =
    evaluatorVersion === composedEvaluatorVersion &&
    !source.freeSpins &&
    !source.holdSpin &&
    !source.gridEffects &&
    resolvedSource.composed !== undefined &&
    resolvedSource.composed.features.length === 0 &&
    resolvedSource.composed.featureModes.length === 0 &&
    resolvedSource.composed.base.gridEffects === null;
  if (
    !isSingleModeV8 &&
    ![1, 3, 4, 6].some((version) => version === evaluatorVersion)
  )
    throw new Error("Fork the full template to preserve its feature settings.");
  if (parts.includes("pays") && source.winRules)
    throw new Error(
      "Fork the full template to carry its Win Rules with the paytable.",
    );
  const currentDims = draftDimensions(current);
  const sourceDims = draftDimensions(source);
  const needsDimensionMatch =
    parts.includes("lines") ||
    parts.includes("reels") ||
    parts.includes("pays");
  if (needsDimensionMatch && !sameDimensions(currentDims, sourceDims)) {
    throw new Error(
      `This template uses a ${sourceDims.reels}×${sourceDims.rows} grid, while the current draft is ${currentDims.reels}×${currentDims.rows}. Resize this draft to ${sourceDims.reels}×${sourceDims.rows} first or fork the full template.`,
    );
  }
  if (parts.includes("lines") && current.winRules?.layout) {
    const currentLayout = current.winRules.layout;
    if (
      activeLines(source.lines).some(({ rows }) =>
        rows.some((row, reel) => !isActive(currentLayout, [reel, row])),
      )
    ) {
      throw new Error(
        "Template paths use cells that are inactive in this draft’s layout. Adjust this draft’s layout first or fork the full template.",
      );
    }
  }
  if (parts.includes("reels") && source.reelWeights?.length) {
    if (
      source.reelWeights.some(({ reel, rows }) => {
        const currentHeight = reelHeightFor(current, reel);
        return rows.some((row) => row.maxVisible > currentHeight);
      })
    ) {
      throw new Error(
        "Template reel arrangement limits do not match this draft’s per-reel layout heights. Adjust this draft’s layout first or fork the full template.",
      );
    }
  }
  const pairs = librarySymbolMappings(current, source, parts).map(
    ({ id, requiresEnabled, destinations }) => {
      const selected = Object.hasOwn(mapping, id) ? mapping[id] : id;
      const destination = destinations.find((symbol) => symbol.id === selected);
      if (!destination)
        throw new Error(
          `Map symbol “${id}” to ${requiresEnabled ? "an enabled" : "a"} symbol in this draft.`,
        );
      return [id, destination.id] as const;
    },
  );
  if (new Set(pairs.map(([, id]) => id)).size !== pairs.length)
    throw new Error("Map each source symbol to a distinct destination symbol.");
  const symbols = new Map(pairs);
  function map(id: string) {
    const destination = symbols.get(id);
    if (!destination) throw new Error(`Missing mapping for symbol “${id}”.`);
    return destination;
  }
  const mappedRules =
    parts.includes("pays") && source.paytable
      ? {
          ...source.paytable,
          rules: source.paytable.rules.map((rule) => ({
            ...rule,
            symbolId: map(rule.symbolId),
          })),
        }
      : undefined;
  const adopted = decodeLinesDraft({
    ...current,
    ...(parts.includes("symbols") && {
      symbols: current.symbols.map((symbol) => {
        const settings = source.symbols.find(
          ({ id }) => symbols.get(id) === symbol.id,
        );
        return settings
          ? { ...settings, id: symbol.id, enabled: symbol.enabled }
          : symbol;
      }),
    }),
    ...(parts.includes("lines") && { lines: source.lines }),
    ...(parts.includes("mix") && { targets: source.targets }),
    ...(parts.includes("pays") && {
      awards: source.awards.map((award) => ({
        ...award,
        symbolId: map(award.symbolId),
      })),
      paytable: mappedRules,
    }),
    ...(parts.includes("reels") && {
      source: source.source,
      strips: source.strips.map((strip) => strip.map(map)),
      lockedStops: source.lockedStops,
      cellWeights: source.cellWeights?.map(([id, weight]) => [map(id), weight]),
      reelConstraints: source.reelConstraints?.map((rule) => ({
        ...rule,
        counts: rule.counts.map((lock) => ({
          ...lock,
          symbolId: map(lock.symbolId),
        })),
      })),
      reelWeights: source.reelWeights?.map((weights) => ({
        ...weights,
        rows: weights.rows.map((row) => ({
          ...row,
          symbolId: map(row.symbolId),
        })),
      })),
    }),
  });
  return parts.includes("reels")
    ? preserveFeatureTrigger(current, adopted)
    : adopted;
}
