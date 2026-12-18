import { formatAmount } from "../round-player/frame";
import type { PlaybackEvent } from "../round-player/source";
import { pluralizeSymbol } from "../studio-preview/feature-test";
import { activeLines } from "../studio-preview/lines-draft";
import type { LinesDraft, LinesSymbol } from "../studio-preview/lines-draft";
import { cellWeightRows } from "../studio-preview/reel-source";
import type { PlaytestRound } from "./client";

export type CabinetGrid = readonly (readonly (string | null)[])[];

export interface CabinetPayline {
  readonly id: string;
  readonly points: readonly (readonly [number, number])[];
  readonly symbolId: string;
  readonly count: number;
  readonly amount: bigint;
}

export interface OutcomeChip {
  readonly text: string;
  readonly tone: "win" | "feature" | "nearmiss" | "muted";
}

export type AmountTone = "none" | "hit" | "big" | "feature";

export interface ChoreographyStep {
  readonly kind: "free-spin" | "grid-effect";
  readonly inFeature: boolean;
  readonly isReveal: boolean;
  readonly grid: CabinetGrid;
  readonly winCells: ReadonlySet<string>;
  readonly winLines: readonly CabinetPayline[];
  readonly heldCells: ReadonlySet<string>;
  readonly featureHeldCells: ReadonlySet<string>;
  readonly changedCells: ReadonlySet<string>;
  readonly hudBadge: string;
  readonly hudText: string;
  readonly hudMetaLabel: string;
  readonly hudMetaValue: string;
  readonly amountText: string;
  readonly amountTone: AmountTone;
  readonly outcomeSub: string;
  readonly chips: readonly OutcomeChip[];
  readonly isRetrigger?: boolean;
  readonly isHardCap?: boolean;
  readonly isWin: boolean;
}

export interface PlaytestChoreography {
  readonly baseGrid: CabinetGrid;
  readonly baseWinCells: ReadonlySet<string>;
  readonly baseWinLines: readonly CabinetPayline[];
  readonly baseIsTrigger: boolean;
  readonly nearMiss: boolean;
  readonly nearMissCols: readonly number[];
  readonly nearMissCount: number;
  readonly hasFreeSpins: boolean;
  readonly hasGridEffects: boolean;
  readonly freeSpinCount: number;
  readonly gridEffectStepCount: number;
  readonly featureEntryTitle: string;
  readonly featureEntryChip: string;
  readonly steps: readonly ChoreographyStep[];
  readonly settledGrid: CabinetGrid;
  readonly settledWinCells: ReadonlySet<string>;
  readonly settledWinLines: readonly CabinetPayline[];
  readonly settledHeldCells: ReadonlySet<string>;
  readonly settledFeatureHeldCells: ReadonlySet<string>;
  readonly settledChangedCells: ReadonlySet<string>;
  readonly settledIsTrigger: boolean;
  readonly hardCapReached: boolean;
  readonly settledSub: string;
  readonly settledChips: readonly OutcomeChip[];
}

export const wagerMicros = 1_000_000n;
export const bigWinMicros = 2_000_000n;

export function formatMicrosX(
  micros: bigint,
  options?: { readonly signed?: boolean },
): string {
  const negative = micros < 0n;
  const abs = negative ? -micros : micros;
  const base = formatAmount(abs);
  if (negative) return `−${base}`;
  if (options?.signed && micros > 0n) return `+${base}`;
  return base;
}

function emptyGrid(): CabinetGrid {
  return Array.from({ length: 5 }, () => [null, null, null]);
}

export function initialPreviewGrid(draft: LinesDraft): CabinetGrid {
  const enabled = draft.symbols.filter((symbol) => symbol.enabled);
  const fallbackId = enabled[0]?.id ?? draft.symbols[0]?.id ?? null;
  if (draft.source === "independent") {
    const weighted = cellWeightRows(draft)
      .filter(([, weight]) => weight > 0)
      .map(([id]) => id);
    const pool =
      weighted.length > 0 ? weighted : enabled.map((symbol) => symbol.id);
    if (pool.length === 0) return emptyGrid();
    return Array.from({ length: 5 }, (_, col) =>
      Array.from({ length: 3 }, (_, row) => {
        const pick = (col * 2 + row * 3 + 1) % pool.length;
        return pool[pick] ?? fallbackId;
      }),
    );
  }
  return Array.from({ length: 5 }, (_, col) => {
    const strip = draft.strips[col];
    if (!strip || strip.length === 0)
      return [fallbackId, fallbackId, fallbackId];
    return [0, 1, 2].map(
      (row) => strip[(col + row) % strip.length] ?? fallbackId,
    );
  });
}

function symbolNameMap(draft: LinesDraft): ReadonlyMap<string, LinesSymbol> {
  return new Map(draft.symbols.map((symbol) => [symbol.id, symbol]));
}

function displaySymbolName(
  symbolId: string,
  symbols: ReadonlyMap<string, LinesSymbol>,
): string {
  return symbols.get(symbolId)?.name ?? symbolId;
}

function countTriggerPositions(
  grid: CabinetGrid,
  triggerSymbolId: string,
): {
  readonly positions: readonly (readonly [number, number])[];
  readonly cols: readonly number[];
} {
  const positions: [number, number][] = [];
  const cols: number[] = [];
  for (let col = 0; col < grid.length; col++) {
    const column = grid[col];
    if (!column) continue;
    for (let row = 0; row < column.length; row++) {
      if (column[row] === triggerSymbolId) {
        positions.push([col, row]);
        if (!cols.includes(col)) cols.push(col);
      }
    }
  }
  return { positions, cols };
}

function splitHeldFromReveal(
  payload: Extract<
    PlaybackEvent["payload"],
    { kind: "grid-revealed" | "cells-revealed" }
  >,
): {
  readonly heldCells: Set<string>;
  readonly featureHeldCells: Set<string>;
} {
  const heldCells = new Set<string>();
  const featureHeldCells = new Set<string>();
  if ("heldCells" in payload && payload.heldCells !== undefined) {
    for (const cell of payload.heldCells) {
      const key = `${cell.position[0]},${cell.position[1]}`;
      heldCells.add(key);
      if (cell.scope === "feature") featureHeldCells.add(key);
    }
  }
  return { heldCells, featureHeldCells };
}

function splitHeldFromTransform(
  payload: Extract<PlaybackEvent["payload"], { kind: "grid-transformed" }>,
): {
  readonly heldCells: Set<string>;
  readonly featureHeldCells: Set<string>;
} {
  const heldCells = new Set<string>();
  const featureHeldCells = new Set<string>();
  if (payload.heldCells !== undefined) {
    for (const cell of payload.heldCells) {
      const key = `${cell.position[0]},${cell.position[1]}`;
      heldCells.add(key);
      if (cell.scope === "feature") featureHeldCells.add(key);
    }
  } else {
    for (const [col, row] of payload.held) {
      heldCells.add(`${col},${row}`);
    }
  }
  return { heldCells, featureHeldCells };
}

interface ExtractedWins {
  readonly winCells: ReadonlySet<string>;
  readonly winLines: readonly CabinetPayline[];
  readonly chips: readonly OutcomeChip[];
  readonly totalAward: bigint;
}

function extractWinsFromEvents(
  events: readonly PlaybackEvent[],
  grid: CabinetGrid,
  draft: LinesDraft,
  symbols: ReadonlyMap<string, LinesSymbol>,
  multiplierValue = 1,
): ExtractedWins {
  const winCells = new Set<string>();
  const winLines: CabinetPayline[] = [];
  const chips: OutcomeChip[] = [];
  let totalAward = 0n;

  const creditedById = new Map<string, bigint>();
  const consumedIds = new Set<string>();
  for (const event of events) {
    if (event.payload.kind === "award-applied") {
      totalAward += event.delta;
      const key =
        "id" in event.payload ? event.payload.id : event.payload.lineId;
      creditedById.set(key, event.delta);
    }
  }

  let usedCandidates = false;
  for (const event of events) {
    if (event.payload.kind !== "win-rules-evaluated") continue;
    usedCandidates = true;
    for (const candidate of event.payload.candidates) {
      if (candidate.disposition !== "accepted") continue;
      consumedIds.add(candidate.id);
      const credited =
        creditedById.get(candidate.id) ??
        candidate.amount * BigInt(multiplierValue);
      for (const [reel, row] of candidate.positions) {
        winCells.add(`${reel},${row}`);
      }
      if (candidate.lineId) {
        const sorted = [...candidate.positions].sort(([a], [b]) => a - b);
        if (sorted.length >= 2) {
          winLines.push({
            id: candidate.lineId,
            points: sorted,
            symbolId: candidate.symbolId,
            count: sorted.length,
            amount: credited,
          });
        }
      }
      const symName = displaySymbolName(candidate.symbolId, symbols);
      const label = candidate.lineId ?? candidate.ruleId;
      const countText =
        "ways" in candidate && candidate.ways && candidate.ways > 1
          ? `${candidate.ways} ways ${symName}`
          : `${candidate.positions.length}× ${symName}`;
      chips.push({
        text: `${label} · ${countText} · +${formatMicrosX(credited)}`,
        tone: "win",
      });
    }
  }

  if (!usedCandidates) {
    const enabledLines = activeLines(draft.lines);
    const lineById = new Map(enabledLines.map((line) => [line.id, line]));
    for (const event of events) {
      if (event.payload.kind !== "award-applied") continue;
      const lineId =
        "id" in event.payload ? event.payload.id : event.payload.lineId;
      if (lineId.endsWith(".collection")) continue;
      const line = lineById.get(lineId);
      if (!line) {
        chips.push({
          text: `${lineId} · +${formatMicrosX(event.delta)}`,
          tone: "win",
        });
        continue;
      }
      const firstRow = line.rows[0];
      const firstSym =
        firstRow !== undefined ? (grid[0]?.[firstRow] ?? null) : null;
      const points: [number, number][] = [];
      if (firstSym !== null) {
        for (let col = 0; col < line.rows.length; col++) {
          const row = line.rows[col];
          if (row === undefined || grid[col]?.[row] !== firstSym) break;
          points.push([col, row]);
          winCells.add(`${col},${row}`);
        }
      }
      if (points.length >= 2 && firstSym !== null) {
        winLines.push({
          id: line.id,
          points,
          symbolId: firstSym,
          count: points.length,
          amount: event.delta,
        });
      }
      const symName = firstSym
        ? displaySymbolName(firstSym, symbols)
        : "Symbol";
      chips.push({
        text: `${line.id} · ${points.length || 3}× ${symName} · +${formatMicrosX(event.delta)}`,
        tone: "win",
      });
    }
  }

  return { winCells, winLines, chips, totalAward };
}

function operationLabel(operation: string, stepIndex: number): string {
  switch (operation) {
    case "cascade":
      return `⚡ Grid Effects · Cascade ${stepIndex}`;
    case "respin":
      return `⚡ Grid Effects · Respin ${stepIndex}`;
    case "mystery":
      return "⚡ Grid Effects · Mystery Reveal";
    case "expand":
      return "⚡ Grid Effects · Expand";
    case "hold":
      return "⚡ Grid Effects · Hold";
    case "collect":
      return "⚡ Grid Effects · Collect";
    case "remove":
      return "⚡ Grid Effects · Remove";
    case "refill":
      return "⚡ Grid Effects · Refill";
    default:
      return `⚡ Grid Effects · Step ${stepIndex}`;
  }
}

function featureOperationShort(
  operation: string,
  cascadeIndex: number,
): string {
  switch (operation) {
    case "cascade":
      return `Cascade ${cascadeIndex}`;
    case "respin":
      return `Respin ${cascadeIndex}`;
    case "mystery":
      return "Mystery";
    case "expand":
      return "Expand";
    case "hold":
      return "Sticky Hold";
    case "collect":
      return "Collect";
    case "remove":
      return "Remove";
    case "refill":
      return "Refill";
    default:
      return operation;
  }
}

function buildGridTransformStep(options: {
  readonly transformEvent: PlaybackEvent;
  readonly transform: Extract<
    PlaybackEvent["payload"],
    { kind: "grid-transformed" }
  >;
  readonly stepEvents: readonly PlaybackEvent[];
  readonly draft: LinesDraft;
  readonly symbols: ReadonlyMap<string, LinesSymbol>;
  readonly inFeature: boolean;
  readonly stepIndex: number;
  readonly totalBaseSteps?: number;
  readonly subSpinNumber?: number;
  readonly totalAwardedSpins?: number;
  readonly remainingAfterConsume?: number;
  readonly spinCascadeIndex?: number;
  readonly activeMultiplier: number;
  readonly multiplierBeforeStep: number;
  readonly retriggeredSpins?: number;
}): ChoreographyStep {
  const {
    transformEvent,
    transform,
    stepEvents,
    draft,
    symbols,
    inFeature,
    stepIndex,
    totalBaseSteps,
    subSpinNumber = 0,
    totalAwardedSpins = 0,
    remainingAfterConsume = 0,
    spinCascadeIndex = 1,
    activeMultiplier,
    multiplierBeforeStep,
    retriggeredSpins = 0,
  } = options;

  const stepGrid = transform.after;
  const { heldCells: heldSet, featureHeldCells: featureHeldSet } =
    splitHeldFromTransform(transform);
  const changedSet = new Set(
    transform.positions.map(([col, row]) => `${col},${row}`),
  );
  const stepWins = extractWinsFromEvents(
    stepEvents,
    stepGrid,
    draft,
    symbols,
    activeMultiplier,
  );
  const stepEndEvent = stepEvents.at(-1) ?? transformEvent;
  const stepRunningTotal = stepEndEvent.runningTotal;
  const stepHardCap =
    stepEndEvent.payload.kind === "round-completed" &&
    "reason" in stepEndEvent.payload &&
    stepEndEvent.payload.reason === "hard-cap";

  const collectionCreditEvent = stepEvents.find(
    (e) =>
      e.payload.kind === "award-applied" &&
      "id" in e.payload &&
      e.payload.id.endsWith(".collection"),
  );
  const collectedDisplay = collectionCreditEvent
    ? collectionCreditEvent.delta
    : transform.collected;

  const stepChips: OutcomeChip[] = [...stepWins.chips];
  if (collectedDisplay > 0n) {
    stepChips.push({
      text: `Collect · +${formatMicrosX(collectedDisplay)}`,
      tone: "win",
    });
  }
  if (inFeature && activeMultiplier > multiplierBeforeStep) {
    stepChips.push({
      text: `Multiplier → ${activeMultiplier}×`,
      tone: "feature",
    });
  }
  if (retriggeredSpins > 0) {
    stepChips.push({
      text: `Retrigger · +${retriggeredSpins} ${retriggeredSpins === 1 ? "spin" : "spins"}`,
      tone: "feature",
    });
  }
  if (featureHeldSet.size > 0 || heldSet.size > 0 || changedSet.size > 0) {
    const counts: string[] = [];
    if (featureHeldSet.size > 0) {
      counts.push(`${featureHeldSet.size} sticky`);
    }
    const spinOnlyHeld = heldSet.size - featureHeldSet.size;
    if (spinOnlyHeld > 0) {
      counts.push(`${spinOnlyHeld} held`);
    }
    if (changedSet.size > 0) {
      counts.push(`${changedSet.size} dropped`);
    }
    stepChips.push({
      text: counts.join(" · "),
      tone: featureHeldSet.size > 0 && inFeature ? "feature" : "muted",
    });
  }
  if (stepHardCap) {
    stepChips.push({
      text: `Hard cap · ${formatMicrosX(stepRunningTotal)}`,
      tone: "win",
    });
  }

  if (inFeature) {
    const totalKnown = Math.max(totalAwardedSpins, subSpinNumber);
    const opShort = featureOperationShort(
      transform.operation,
      spinCascadeIndex,
    );
    const notes: string[] = [];
    if (stepWins.totalAward > 0n) {
      notes.push(`${opShort} +${formatMicrosX(stepWins.totalAward)}`);
    } else if (featureHeldSet.size > 0 && transform.operation === "hold") {
      notes.push(
        `${featureHeldSet.size} sticky ${featureHeldSet.size === 1 ? "cell locked" : "cells locked"} for Free Spins`,
      );
    } else {
      notes.push(opShort);
    }
    if (activeMultiplier > multiplierBeforeStep) {
      notes.push(`Multiplier escalated to ${activeMultiplier}×`);
    }
    if (retriggeredSpins > 0) {
      notes.push(
        `Retrigger +${retriggeredSpins} ${retriggeredSpins === 1 ? "spin" : "spins"}!`,
      );
    }
    if (stepHardCap) {
      notes.push(`Hard cap reached at ${formatMicrosX(stepRunningTotal)}`);
    }

    return {
      kind: "grid-effect",
      inFeature: true,
      isReveal: false,
      grid: stepGrid,
      winCells: stepWins.winCells,
      winLines: stepWins.winLines,
      heldCells: heldSet,
      featureHeldCells: featureHeldSet,
      changedCells: changedSet,
      hudBadge: `★ Free Spins · ${opShort}`,
      hudText: `Free Spin ${subSpinNumber} of ${totalKnown} · ${activeMultiplier}× mult · ${remainingAfterConsume} left`,
      hudMetaLabel: "Running",
      hudMetaValue: `+${formatMicrosX(stepRunningTotal)}`,
      amountText:
        stepRunningTotal > 0n ? `+${formatMicrosX(stepRunningTotal)}` : "0×",
      amountTone: "feature",
      outcomeSub: notes.join(" · "),
      chips:
        stepChips.length > 0
          ? stepChips
          : [{ text: "No accepted wins", tone: "muted" }],
      ...(retriggeredSpins > 0 ? { isRetrigger: true } : {}),
      ...(stepHardCap ? { isHardCap: true } : {}),
      isWin:
        stepWins.totalAward > 0n ||
        collectedDisplay > 0n ||
        retriggeredSpins > 0,
    };
  }

  const detailParts: string[] = [];
  if (heldSet.size > 0) {
    detailParts.push(
      `${heldSet.size} held ${heldSet.size === 1 ? "cell stays" : "cells stay"} fixed`,
    );
  }
  if (changedSet.size > 0) {
    detailParts.push(
      `${changedSet.size} ${transform.operation === "mystery" ? "revealed" : "refilled"}`,
    );
  }
  if (collectedDisplay > 0n) {
    detailParts.push(`+${formatMicrosX(collectedDisplay)} collected`);
  }
  const hudText =
    detailParts.join(" · ") || `Action ${transform.action} applied`;

  const stepOf = totalBaseSteps ? ` of ${totalBaseSteps}` : "";
  const stepLabel =
    transform.operation === "cascade"
      ? `Cascade step ${stepIndex}${stepOf}`
      : transform.operation === "respin"
        ? `Respin step ${stepIndex}${stepOf}`
        : `${transform.operation[0]?.toUpperCase() ?? ""}${transform.operation.slice(1)} step ${stepIndex}${stepOf}`;

  return {
    kind: "grid-effect",
    inFeature: false,
    isReveal: false,
    grid: stepGrid,
    winCells: stepWins.winCells,
    winLines: stepWins.winLines,
    heldCells: heldSet,
    featureHeldCells: featureHeldSet,
    changedCells: changedSet,
    hudBadge: operationLabel(transform.operation, stepIndex),
    hudText,
    hudMetaLabel: "Round total",
    hudMetaValue:
      stepRunningTotal > 0n ? `+${formatMicrosX(stepRunningTotal)}` : "0×",
    amountText:
      stepRunningTotal > 0n ? `+${formatMicrosX(stepRunningTotal)}` : "0×",
    amountTone:
      stepRunningTotal >= bigWinMicros
        ? "big"
        : stepRunningTotal > 0n
          ? "hit"
          : "none",
    outcomeSub:
      heldSet.size > 0 ? `${stepLabel} · Sticky cells preserved` : stepLabel,
    chips: stepChips,
    ...(stepHardCap ? { isHardCap: true } : {}),
    isWin: stepWins.totalAward > 0n || collectedDisplay > 0n,
  };
}

export function buildPlaytestChoreography(
  round: PlaytestRound,
  draft: LinesDraft,
): PlaytestChoreography {
  const symbols = symbolNameMap(draft);
  const events = round.playback.events;
  const lastEvent = events.at(-1);
  const hardCapReached =
    lastEvent?.payload.kind === "round-completed" &&
    "reason" in lastEvent.payload &&
    lastEvent.payload.reason === "hard-cap";

  const firstRevealIndex = events.findIndex(
    (event) =>
      event.payload.kind === "grid-revealed" ||
      event.payload.kind === "cells-revealed",
  );
  const firstRevealPayload =
    firstRevealIndex >= 0 ? events[firstRevealIndex]?.payload : undefined;
  const baseGrid: CabinetGrid =
    firstRevealPayload &&
    (firstRevealPayload.kind === "grid-revealed" ||
      firstRevealPayload.kind === "cells-revealed")
      ? firstRevealPayload.columns
      : initialPreviewGrid(draft);

  const featureEnteredIndex = events.findIndex(
    (event) => event.payload.kind === "feature-entered",
  );
  const hasFreeSpins = featureEnteredIndex >= 0;
  const hasGridEffects = events.some(
    (event) => event.payload.kind === "grid-transformed",
  );

  // 1. Base reveal events (before first grid-transformed or feature-entered)
  const baseLimitIndex = hasFreeSpins ? featureEnteredIndex : events.length;
  const baseTransformIndices: number[] = [];
  for (let i = Math.max(0, firstRevealIndex + 1); i < baseLimitIndex; i++) {
    if (events[i]?.payload.kind === "grid-transformed") {
      baseTransformIndices.push(i);
    }
  }
  const firstBaseTransform = baseTransformIndices[0];
  const baseSliceEnd =
    firstBaseTransform !== undefined ? firstBaseTransform : baseLimitIndex;
  const baseSlice =
    firstRevealIndex >= 0
      ? events.slice(firstRevealIndex + 1, baseSliceEnd)
      : [];
  const baseWins = extractWinsFromEvents(baseSlice, baseGrid, draft, symbols);

  // Determine the final base grid for trigger count display (initial or settled)
  const lastBaseTransformIdx = baseTransformIndices.at(-1);
  const lastBaseTransformEvent =
    lastBaseTransformIdx !== undefined
      ? events[lastBaseTransformIdx]
      : undefined;
  const baseTriggerGrid =
    lastBaseTransformEvent?.payload.kind === "grid-transformed" &&
    draft.freeSpins?.timing === "settled"
      ? lastBaseTransformEvent.payload.after
      : baseGrid;

  const baseWinCells = new Set<string>(baseWins.winCells);
  let baseIsTrigger = false;
  let nearMiss = false;
  let nearMissCols: number[] = [];
  let nearMissCount = 0;
  let featureEntryTitle = "Free Spins triggered";
  let featureEntryChip = "Entering bonus · Playing sub-spins…";

  if (draft.freeSpins) {
    const triggerId = draft.freeSpins.symbolId;
    const triggerName = displaySymbolName(triggerId, symbols);
    const { positions, cols } = countTriggerPositions(
      baseTriggerGrid,
      triggerId,
    );
    if (hasFreeSpins) {
      baseIsTrigger = true;
      for (const [col, row] of positions) {
        baseWinCells.add(`${col},${row}`);
      }
      const triggerCount = positions.length || draft.freeSpins.entryThreshold;
      featureEntryTitle = `${triggerCount} ${pluralizeSymbol(triggerName, triggerCount)} · Entering bonus`;
      featureEntryChip = `${triggerCount}× ${triggerName} trigger · Playing sub-spins…`;
    } else if (
      draft.freeSpins.entryThreshold >= 3 &&
      positions.length === draft.freeSpins.entryThreshold - 1
    ) {
      nearMiss = true;
      nearMissCount = positions.length;
      const secondCol = cols[1] ?? cols[0] ?? 1;
      nearMissCols = [];
      for (let c = secondCol + 1; c < 5; c++) {
        nearMissCols.push(c);
      }
    }
  }

  // 2. Build unified Base Grid Effects + Free Spins (+ inner Grid Effects) choreography
  const steps: ChoreographyStep[] = [];
  let settledGrid: CabinetGrid = baseGrid;
  let settledWinCells: ReadonlySet<string> = baseWinCells;
  let settledWinLines: readonly CabinetPayline[] = baseWins.winLines;
  let settledHeldCells: ReadonlySet<string> = new Set();
  let settledFeatureHeldCells: ReadonlySet<string> = new Set();
  let settledChangedCells: ReadonlySet<string> = new Set();
  let settledIsTrigger = baseIsTrigger;
  let freeSpinCount = 0;
  let gridEffectStepCount = 0;

  // 2a. Base Grid Effects steps (before Free Spins entry or standalone)
  const totalBaseTransforms = baseTransformIndices.length;
  for (let idx = 0; idx < baseTransformIndices.length; idx++) {
    const eventIndex = baseTransformIndices[idx];
    if (eventIndex === undefined) continue;
    const transformEvent = events[eventIndex];
    if (!transformEvent || transformEvent.payload.kind !== "grid-transformed") {
      continue;
    }
    const nextEnd = baseTransformIndices[idx + 1] ?? baseLimitIndex;
    const stepEvents = events.slice(eventIndex + 1, nextEnd);
    const step = buildGridTransformStep({
      transformEvent,
      transform: transformEvent.payload,
      stepEvents,
      draft,
      symbols,
      inFeature: false,
      stepIndex: idx + 1,
      totalBaseSteps: totalBaseTransforms,
      activeMultiplier: 1,
      multiplierBeforeStep: 1,
    });
    steps.push(step);
    gridEffectStepCount += 1;
    settledGrid = step.grid;
    settledWinCells = step.winCells;
    settledWinLines = step.winLines;
    settledHeldCells = step.heldCells;
    settledFeatureHeldCells = step.featureHeldCells;
    settledChangedCells = step.changedCells;
    settledIsTrigger = false;
  }

  // 2b. Free Spins sub-spins (including inner cascades, respins, sticky holds, and cascade multipliers)
  if (hasFreeSpins) {
    let initialSpins = 0;
    let totalAwardedSpins = 0;
    let remainingAfterConsume = 0;
    let nextMultiplier = 1;
    let subSpinNumber = 0;
    let featureExited = false;

    let cursor = featureEnteredIndex + 1;
    while (cursor < events.length) {
      const event = events[cursor];
      if (!event) break;
      const { payload } = event;
      if (payload.kind === "feature-exited") {
        featureExited = true;
        break;
      }
      if (payload.kind === "round-completed") {
        break;
      }
      if (payload.kind === "variable-set" && payload.scope === "feature") {
        if (
          payload.id === "spins-remaining" &&
          payload.value.type === "counter"
        ) {
          if (initialSpins === 0) {
            initialSpins = payload.value.value;
            totalAwardedSpins = payload.value.value;
          }
          remainingAfterConsume = payload.value.value;
        } else if (
          payload.id === "next-multiplier" &&
          payload.value.type === "counter"
        ) {
          nextMultiplier = payload.value.value;
        }
        cursor++;
        continue;
      }
      if (payload.kind === "spin-started") {
        subSpinNumber += 1;
        freeSpinCount += 1;
        let activeMultiplier = nextMultiplier;
        const spinEvents: PlaybackEvent[] = [];
        let subGrid: CabinetGrid = settledGrid;
        let revealHeld: Set<string> = new Set();
        let revealFeatureHeld: Set<string> = new Set();
        let spinRunningTotal = event.runningTotal;
        let retriggeredSpins = 0;
        let updatedNextMult = activeMultiplier;
        let subHardCap = false;

        cursor++;
        while (cursor < events.length) {
          const inner = events[cursor];
          if (!inner) break;
          const innerPayload = inner.payload;
          if (
            innerPayload.kind === "spin-started" ||
            innerPayload.kind === "feature-exited"
          ) {
            break;
          }
          if (innerPayload.kind === "round-completed") {
            subHardCap =
              "reason" in innerPayload && innerPayload.reason === "hard-cap";
            spinRunningTotal = inner.runningTotal;
            spinEvents.push(inner);
            break;
          }
          if (
            innerPayload.kind === "variable-set" &&
            innerPayload.scope === "feature" &&
            innerPayload.id === "spins-remaining" &&
            innerPayload.value.type === "counter"
          ) {
            if (innerPayload.value.value > remainingAfterConsume) {
              retriggeredSpins =
                innerPayload.value.value - remainingAfterConsume;
              totalAwardedSpins += retriggeredSpins;
              remainingAfterConsume = innerPayload.value.value;
              cursor++;
              continue;
            }
            // Decreasing spins-remaining belongs to the NEXT sub-spin consumption.
            break;
          }
          if (
            innerPayload.kind === "variable-set" &&
            (innerPayload.scope === "spin" ||
              innerPayload.scope === "feature") &&
            innerPayload.id === "current-multiplier" &&
            innerPayload.value.type === "counter"
          ) {
            // Capture spin-start current-multiplier (before any transform).
            if (
              !spinEvents.some((e) => e.payload.kind === "grid-transformed")
            ) {
              activeMultiplier = innerPayload.value.value;
            }
          } else if (
            innerPayload.kind === "variable-set" &&
            innerPayload.scope === "feature" &&
            innerPayload.id === "next-multiplier" &&
            innerPayload.value.type === "counter"
          ) {
            updatedNextMult = innerPayload.value.value;
            nextMultiplier = updatedNextMult;
          } else if (
            innerPayload.kind === "grid-revealed" ||
            innerPayload.kind === "cells-revealed"
          ) {
            subGrid = innerPayload.columns;
            const split = splitHeldFromReveal(innerPayload);
            revealHeld = split.heldCells;
            revealFeatureHeld = split.featureHeldCells;
          }
          spinEvents.push(inner);
          spinRunningTotal = inner.runningTotal;
          cursor++;
        }

        // Partition spinEvents into initial reveal segment + zero or more inner grid-transformed steps.
        const innerTransformIndices: number[] = [];
        for (let i = 0; i < spinEvents.length; i++) {
          if (spinEvents[i]?.payload.kind === "grid-transformed") {
            innerTransformIndices.push(i);
          }
        }
        const firstInnerTransform = innerTransformIndices[0];
        const revealSlice =
          firstInnerTransform !== undefined
            ? spinEvents.slice(0, firstInnerTransform)
            : spinEvents;
        const revealEndEvent = revealSlice.at(-1) ?? event;
        const revealRunningTotal = revealEndEvent.runningTotal;
        const hasInnerTransforms = innerTransformIndices.length > 0;
        const revealWins = extractWinsFromEvents(
          revealSlice,
          subGrid,
          draft,
          symbols,
          activeMultiplier,
        );
        const totalKnown = Math.max(totalAwardedSpins, subSpinNumber);
        const notes: string[] = [];
        if (revealWins.totalAward > 0n) {
          notes.push(`Spin win +${formatMicrosX(revealWins.totalAward)}`);
        } else if (revealFeatureHeld.size > 0) {
          notes.push(
            `${revealFeatureHeld.size} sticky ${revealFeatureHeld.size === 1 ? "cell" : "cells"} carried`,
          );
        } else {
          notes.push("No win on this free spin");
        }
        if (!hasInnerTransforms && retriggeredSpins > 0) {
          notes.push(
            `Retrigger +${retriggeredSpins} ${retriggeredSpins === 1 ? "spin" : "spins"}!`,
          );
        }
        if (!hasInnerTransforms && subHardCap) {
          notes.push(`Hard cap reached at ${formatMicrosX(spinRunningTotal)}`);
        } else if (
          !hasInnerTransforms &&
          updatedNextMult > activeMultiplier &&
          remainingAfterConsume > 0
        ) {
          notes.push(`Next mult ${updatedNextMult}×`);
        }

        const revealChips: OutcomeChip[] = [...revealWins.chips];
        if (revealFeatureHeld.size > 0) {
          revealChips.push({
            text: `${revealFeatureHeld.size} sticky`,
            tone: "feature",
          });
        }
        if (!hasInnerTransforms && retriggeredSpins > 0) {
          revealChips.push({
            text: `Retrigger · +${retriggeredSpins} ${retriggeredSpins === 1 ? "spin" : "spins"}`,
            tone: "feature",
          });
        }
        if (!hasInnerTransforms && subHardCap) {
          revealChips.push({
            text: `Hard cap · ${formatMicrosX(spinRunningTotal)}`,
            tone: "win",
          });
        }
        if (revealChips.length === 0) {
          revealChips.push({ text: "No accepted wins", tone: "muted" });
        }

        const revealStep: ChoreographyStep = {
          kind: "free-spin",
          inFeature: true,
          isReveal: true,
          grid: subGrid,
          winCells: revealWins.winCells,
          winLines: revealWins.winLines,
          heldCells: revealHeld,
          featureHeldCells: revealFeatureHeld,
          changedCells: new Set(),
          hudBadge: "★ Free Spins",
          hudText: `Free Spin ${subSpinNumber} of ${totalKnown} · ${activeMultiplier}× mult`,
          hudMetaLabel: "Running",
          hudMetaValue: `+${formatMicrosX(revealRunningTotal)}`,
          amountText:
            revealRunningTotal > 0n
              ? `+${formatMicrosX(revealRunningTotal)}`
              : "0×",
          amountTone: "feature",
          outcomeSub: notes.join(" · "),
          chips: revealChips,
          ...(!hasInnerTransforms && retriggeredSpins > 0
            ? { isRetrigger: true }
            : {}),
          ...(!hasInnerTransforms && subHardCap ? { isHardCap: true } : {}),
          isWin:
            revealWins.totalAward > 0n ||
            (!hasInnerTransforms && retriggeredSpins > 0),
        };
        steps.push(revealStep);
        settledGrid = revealStep.grid;
        settledWinCells = revealStep.winCells;
        settledWinLines = revealStep.winLines;
        settledHeldCells = revealStep.heldCells;
        settledFeatureHeldCells = revealStep.featureHeldCells;
        settledChangedCells = revealStep.changedCells;
        settledIsTrigger = false;

        // Emit inner Grid Effects steps inside this Free Spin (cascades, sticky holds, collects, etc.)
        let stepMult = activeMultiplier;
        let cascadeCounter = 0;
        for (let t = 0; t < innerTransformIndices.length; t++) {
          const tIdx = innerTransformIndices[t];
          if (tIdx === undefined) continue;
          const tEvent = spinEvents[tIdx];
          if (!tEvent || tEvent.payload.kind !== "grid-transformed") continue;
          const nextIdx = innerTransformIndices[t + 1] ?? spinEvents.length;
          const tStepEvents = spinEvents.slice(tIdx + 1, nextIdx);
          const multBefore = stepMult;
          for (const se of tStepEvents) {
            if (
              se.payload.kind === "variable-set" &&
              (se.payload.scope === "feature" || se.payload.scope === "spin") &&
              se.payload.id === "current-multiplier" &&
              se.payload.value.type === "counter"
            ) {
              stepMult = se.payload.value.value;
            }
          }
          if (
            tEvent.payload.operation === "cascade" ||
            tEvent.payload.operation === "respin"
          ) {
            cascadeCounter += 1;
          }
          const isLastInner = t === innerTransformIndices.length - 1;
          const innerStep = buildGridTransformStep({
            transformEvent: tEvent,
            transform: tEvent.payload,
            stepEvents: tStepEvents,
            draft,
            symbols,
            inFeature: true,
            stepIndex: t + 1,
            subSpinNumber,
            totalAwardedSpins: totalKnown,
            remainingAfterConsume,
            spinCascadeIndex: Math.max(1, cascadeCounter),
            activeMultiplier: stepMult,
            multiplierBeforeStep: multBefore,
            retriggeredSpins: isLastInner ? retriggeredSpins : 0,
          });
          steps.push(innerStep);
          gridEffectStepCount += 1;
          settledGrid = innerStep.grid;
          settledWinCells = innerStep.winCells;
          settledWinLines = innerStep.winLines;
          settledHeldCells = innerStep.heldCells;
          settledFeatureHeldCells = innerStep.featureHeldCells;
          settledChangedCells = innerStep.changedCells;
        }
        continue;
      }
      cursor++;
    }

    // Feature-scoped sticky holds clear on feature-exited.
    if (featureExited) {
      settledHeldCells = new Set();
      settledFeatureHeldCells = new Set();
      settledChangedCells = new Set();
    }
  }

  // 3. Settled summary & chips
  const settledChips: OutcomeChip[] = [];
  if (hasFreeSpins) {
    const triggerName = draft.freeSpins
      ? displaySymbolName(draft.freeSpins.symbolId, symbols)
      : "Scatter";
    const triggerCount = draft.freeSpins
      ? countTriggerPositions(baseTriggerGrid, draft.freeSpins.symbolId)
          .positions.length || draft.freeSpins.entryThreshold
      : 3;
    settledChips.push({
      text: `Scatter · ${triggerCount}× ${triggerName} · Free Spins (${freeSpinCount} ${freeSpinCount === 1 ? "spin" : "spins"})`,
      tone: "feature",
    });
    if (gridEffectStepCount > 0) {
      settledChips.push({
        text: `${gridEffectStepCount} grid ${gridEffectStepCount === 1 ? "effect" : "effects"}`,
        tone: "feature",
      });
    }
    const retriggerSteps = steps.filter((s) => s.isRetrigger).length;
    if (retriggerSteps > 0) {
      settledChips.push({
        text: `${retriggerSteps} ${retriggerSteps === 1 ? "retrigger" : "retriggers"}`,
        tone: "feature",
      });
    }
  } else if (hasGridEffects) {
    const lastStep = steps.at(-1);
    if (lastStep) {
      settledChips.push(...lastStep.chips.slice(0, 3));
    }
  } else {
    settledChips.push(...baseWins.chips.slice(0, 3));
  }

  if (hardCapReached) {
    settledChips.push({
      text: `Hard cap · ${formatMicrosX(round.payout)}`,
      tone: "win",
    });
  } else if (round.playback.maximumReturn) {
    const { policy, rawAward, creditedAward } = round.playback.maximumReturn;
    if (creditedAward < rawAward) {
      settledChips.push({
        text: `Capped (${policy.kind}) · ${formatMicrosX(creditedAward)}`,
        tone: "win",
      });
    }
  }

  if (settledChips.length === 0) {
    if (nearMiss && draft.freeSpins) {
      const triggerName = displaySymbolName(draft.freeSpins.symbolId, symbols);
      settledChips.push({
        text: `${nearMissCount} ${pluralizeSymbol(triggerName, nearMissCount)} · 1 short of Free Spins`,
        tone: "nearmiss",
      });
    } else {
      settledChips.push({ text: "No accepted wins", tone: "muted" });
    }
  }

  const settledSub = hasFreeSpins
    ? hardCapReached
      ? "Free Spins complete · Hard cap"
      : gridEffectStepCount > 0
        ? "Free Spins + Grid Effects complete"
        : "Free Spins complete"
    : hasGridEffects
      ? hardCapReached
        ? "Grid Effects complete · Hard cap"
        : `Grid Effects complete (${steps.length} ${steps.length === 1 ? "step" : "steps"})`
      : round.payout > wagerMicros
        ? "Profitable round"
        : round.payout === wagerMicros
          ? "Break-even"
          : round.payout > 0n
            ? "Partial return"
            : "No win";

  return {
    baseGrid,
    baseWinCells,
    baseWinLines: baseWins.winLines,
    baseIsTrigger,
    nearMiss,
    nearMissCols,
    nearMissCount,
    hasFreeSpins,
    hasGridEffects,
    freeSpinCount,
    gridEffectStepCount,
    featureEntryTitle,
    featureEntryChip,
    steps,
    settledGrid,
    settledWinCells,
    settledWinLines,
    settledHeldCells,
    settledFeatureHeldCells,
    settledChangedCells,
    settledIsTrigger,
    hardCapReached,
    settledSub,
    settledChips,
  };
}
