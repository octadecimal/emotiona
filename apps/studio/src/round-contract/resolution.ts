import { freeSpinsVersion, readFreeSpins } from "./free-spins";
import { gridEffectsVersion, readGridEffects } from "./grid-effects";
import { readDefinition } from "./consumer";
import {
  independentEvaluatorVersion,
  normalizeIndependentWeights,
  readIndependentWeights,
} from "./independent";
import { readWinRules, winRulesVersion } from "./win-rules";
import { topologyEvaluatorVersion, usesTopology } from "./topology";
import {
  maximumReturnMathTag,
  readMaximumReturnPolicy,
} from "./maximum-return";
import { awardUnits } from "./resolution-exact";
import { readDraftJson, requireValue } from "./resolution-json";

function object(value: unknown, fields: string): Record<string, unknown> {
  requireValue(
    typeof value === "object" && value !== null && !Array.isArray(value),
    "expected resolution object",
  );
  const allowed = new Set(fields.split(" "));
  requireValue(
    Object.keys(value).every((key) => allowed.has(key)),
    "unknown resolution field",
  );
  return value as Record<string, unknown>;
}

function string(value: unknown): string {
  requireValue(typeof value === "string", "expected string");
  return value;
}

function id(value: unknown): string {
  const result = string(value);
  requireValue(/^[A-Za-z0-9_.-]{1,64}$/u.test(result), "invalid math ID");
  return result;
}

function integer(value: unknown): number {
  requireValue(typeof value === "number", "expected unsigned integer");
  return value;
}

function list<T>(value: unknown, read: (item: unknown) => T, size?: number) {
  requireValue(
    Array.isArray(value) && (size === undefined || value.length === size),
    "invalid resolution array size",
  );
  return Array.from(value, read);
}

function optional<T>(value: unknown, read: (value: unknown) => T): T | null {
  return value == null ? null : read(value);
}

function readAward(value: unknown) {
  const wire = object(value, "symbolId count amount quantize");
  const { quantize } = wire;
  requireValue(
    quantize === "exact" || quantize === "floor" || quantize === "half-up",
    "invalid award quantization",
  );
  return {
    symbolId: string(wire.symbolId),
    count: integer(wire.count),
    amount: list(wire.amount, string),
    quantize,
  } as const;
}

function readMode(value: unknown) {
  const wire = object(
    value,
    "id parent symbols strips independentWeights lines awards",
  );
  const strips = optional(wire.strips, (value) =>
    list(value, (strip) => list(strip, string), 5),
  );
  const independentWeights = optional(
    wire.independentWeights,
    readIndependentWeights,
  );
  requireValue(
    strips === null || independentWeights === null,
    "mixed Lines sources",
  );
  return {
    id: id(wire.id),
    parent: optional(wire.parent, string),
    symbols: optional(wire.symbols, (value) => list(value, string)),
    source:
      strips !== null
        ? { strips }
        : independentWeights !== null
          ? { independentWeights }
          : null,
    lines: optional(wire.lines, (value) =>
      list(value, (item) => {
        const line = object(item, "id rows");
        return { id: string(line.id), rows: list(line.rows, integer, 5) };
      }),
    ),
    awards: optional(wire.awards, (value) => list(value, readAward)),
  };
}

type Mode = ReturnType<typeof readMode>;

function inheritance(id: string, modes: ReadonlyMap<string, Mode>): Mode[] {
  const chain: Mode[] = [];
  let next: string | null = id;
  while (next !== null) {
    requireValue(!chain.some((mode) => mode.id === next), "cyclic inheritance");
    requireValue(chain.length < 16, "inheritance exceeds depth limit");
    const mode = modes.get(next);
    requireValue(mode, "unknown mode reference");
    chain.push(mode);
    next = mode.parent;
  }
  return chain;
}

function inherited<T>(chain: Mode[], field: (mode: Mode) => T | null): T {
  for (const mode of chain) {
    const value = field(mode);
    if (value !== null) return value;
  }
  throw new Error("missing inherited math");
}

function byId(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

type Immutable<T> = T extends object
  ? { readonly [K in keyof T]: Immutable<T[K]> }
  : T;

function freeze<T>(value: T): Immutable<T> {
  if (typeof value === "object" && value !== null) {
    for (const member of Object.values(value)) freeze(member);
    Object.freeze(value);
  }
  return value as Immutable<T>;
}

function resolveMode(
  chain: Mode[],
  definitionId: string,
  version: number,
  streamVersion: number,
) {
  const modeId = chain[0]?.id;
  requireValue(modeId, "missing resolved mode");
  const symbols = inherited(chain, (mode) => mode.symbols)
    .map(id)
    .sort();
  const source = inherited(chain, (mode) => mode.source);
  const independentWeights =
    source.independentWeights &&
    normalizeIndependentWeights(source.independentWeights, symbols);
  const sourceVersion = independentWeights ? independentEvaluatorVersion : 1;
  const strips = source.strips ?? [[], [], [], [], []];
  const lines = inherited(chain, (mode) => mode.lines)
    .map((line) => ({ id: id(line.id), rows: line.rows }))
    .sort((left, right) => byId(left.id, right.id));
  const awards = inherited(chain, (mode) => mode.awards)
    .map(({ symbolId, count, amount, quantize }) => ({
      symbolId,
      count,
      amount: awardUnits(amount, quantize),
    }))
    .sort(
      (left, right) =>
        byId(left.symbolId, right.symbolId) || left.count - right.count,
    );
  const executable = {
    version,
    id: definitionId,
    modeId,
    symbols,
    strips,
    lines,
    awards,
  };
  readDefinition(executable, Boolean(independentWeights));
  const definition = {
    ...executable,
    ...(independentWeights && { independentWeights }),
  };
  const math = [
    "emotiona-lines-math",
    version,
    definition.version,
    sourceVersion,
    streamVersion,
    modeId,
    symbols,
    independentWeights ? { independentWeights } : strips,
    lines.map(({ id, rows }) => [id, rows]),
    awards.map(({ symbolId, count, amount }) => [symbolId, count, amount]),
  ];
  return { definition, math, sourceVersion };
}

/** Validates bounded v1 Lines authoring JSON and prepares its canonical bytes. */
export function resolveLinesMath(json: string) {
  const draft = object(
    readDraftJson(json),
    "version evaluatorVersion streamVersion id modeId modes presentation targetHash winRules freeSpins gridEffects maximumReturnPolicy",
  );
  const { version, evaluatorVersion, streamVersion } = draft;
  requireValue(
    version === 1 &&
      streamVersion === 1 &&
      (draft.winRules === undefined
        ? evaluatorVersion === 1 ||
          evaluatorVersion === independentEvaluatorVersion
        : evaluatorVersion === winRulesVersion ||
          evaluatorVersion === topologyEvaluatorVersion ||
          evaluatorVersion === freeSpinsVersion ||
          evaluatorVersion === gridEffectsVersion) &&
      (evaluatorVersion === freeSpinsVersion) ===
        (draft.freeSpins !== undefined) &&
      (evaluatorVersion === gridEffectsVersion) ===
        (draft.gridEffects !== undefined),
    "unsupported version",
  );
  const definitionId = id(draft.id);
  const modeId = id(draft.modeId);
  const modes = new Map<string, Mode>();
  for (const mode of list(draft.modes, readMode)) {
    requireValue(!modes.has(mode.id), "duplicate mode ID");
    modes.set(mode.id, mode);
  }
  for (const mode of modes.keys()) inheritance(mode, modes);
  const chain = inheritance(modeId, modes);

  const presentation = optional(draft.presentation, (value) => {
    const wire = object(value, "label layout");
    const label = string(wire.label);
    const layout = string(wire.layout);
    const encoder = new TextEncoder();
    requireValue(
      encoder.encode(label).length <= 1024 &&
        encoder.encode(layout).length <= 1024,
      "presentation exceeds byte limit",
    );
    return { label, layout };
  });
  const targetHash = optional(draft.targetHash, (value) => {
    const hash = string(value);
    requireValue(/^[0-9a-f]{64}$/u.test(hash), "invalid target hash");
    return hash;
  });
  const { definition, math, sourceVersion } = resolveMode(
    chain,
    definitionId,
    version,
    streamVersion,
  );
  requireValue(
    draft.winRules !== undefined || evaluatorVersion === sourceVersion,
    "unsupported version or Lines source",
  );
  const freeSpins =
    draft.freeSpins === undefined ? undefined : readFreeSpins(draft.freeSpins);
  const feature =
    freeSpins &&
    resolveMode(
      inheritance(freeSpins.modeId, modes),
      definitionId,
      version,
      streamVersion,
    );
  if (freeSpins && feature) {
    requireValue(
      modeId !== freeSpins.modeId &&
        definition.symbols.includes(freeSpins.symbolId) &&
        feature.definition.symbols.includes(freeSpins.symbolId),
      "Free Spins require a distinct mode and a trigger symbol in both modes",
    );
  }

  const gridEffects =
    draft.gridEffects === undefined
      ? undefined
      : readGridEffects(draft.gridEffects);
  const topology =
    evaluatorVersion === topologyEvaluatorVersion ||
    (gridEffects !== undefined && usesTopology(draft.winRules));
  const winRules =
    draft.winRules === undefined
      ? undefined
      : readWinRules(draft.winRules, definition, topology);
  if (gridEffects) {
    const layout = winRules?.layout;
    requireValue(
      gridEffects.refill.every(([id]) => definition.symbols.includes(id)),
      "Unknown grid refill symbol.",
    );
    for (const { select } of gridEffects.actions) {
      if (select.kind === "symbol")
        requireValue(
          definition.symbols.includes(select.id),
          "Invalid grid action symbol.",
        );
      if (select.kind === "position" && layout)
        requireValue(
          select.row < (layout.heights[select.column] ?? 0) &&
            !layout.inactive.some(
              ([column, row]) => column === select.column && row === select.row,
            ),
          "Grid action position is inactive.",
        );
    }
  }
  const baseMath = winRules
    ? [
        "emotiona-win-rules-math",
        topology ? topologyEvaluatorVersion : winRulesVersion,
        math,
        winRules,
      ]
    : math;
  if (feature && freeSpins)
    readWinRules(
      draft.winRules,
      feature.definition,
      false,
      freeSpins.initialMultiplier + 4096 * freeSpins.multiplierIncrement,
    );
  const executableMath = feature
    ? [
        "emotiona-free-spins-math",
        freeSpinsVersion,
        baseMath,
        feature.math,
        freeSpins,
      ]
    : gridEffects
      ? [
          "emotiona-grid-effects-math",
          gridEffectsVersion,
          baseMath,
          gridEffects,
        ]
      : baseMath;
  const maximumReturnPolicy = readMaximumReturnPolicy(
    draft.maximumReturnPolicy,
  );
  const canonicalMath = JSON.stringify(
    maximumReturnPolicy
      ? [maximumReturnMathTag, executableMath, maximumReturnPolicy]
      : executableMath,
  );
  requireValue(
    new TextEncoder().encode(canonicalMath).length <= 256 * 1024,
    "canonical math exceeds byte limit",
  );
  return {
    version,
    evaluatorVersion,
    streamVersion,
    definition,
    canonicalMath,
    freeSpins,
    gridEffects,
    winRules,
    maximumReturnPolicy,
    presentation,
    targetHash,
  };
}

/** Resolves bounded v1 Lines authoring JSON into executable math and an immutable identity. */
export async function resolveLines(json: string) {
  const {
    version,
    evaluatorVersion,
    streamVersion,
    definition,
    canonicalMath,
    freeSpins,
    gridEffects,
    winRules,
    maximumReturnPolicy,
    presentation,
    targetHash,
  } = resolveLinesMath(json);
  const bytes = new TextEncoder().encode(canonicalMath);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const mathHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

  return freeze({
    snapshot: { version, id: mathHash, evaluatorVersion, definition },
    streamVersion,
    canonicalMath,
    freeSpins,
    gridEffects,
    winRules,
    ...(maximumReturnPolicy && { maximumReturnPolicy }),
    mathHash,
    presentation,
    targetHash,
  });
}
