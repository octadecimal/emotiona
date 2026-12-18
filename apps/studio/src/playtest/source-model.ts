import type { GenerationReport } from "../generation/report";
import type { SavedGenerationRun } from "../generation/selection";
import type { Stage } from "../studio-preview/registry";
import { multiplier } from "../targets/live-mix-display";
import type { PlaytestSource } from "./client";

const percentFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});

const exactPercentFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 4,
});

const runStages: ReadonlySet<Stage> = new Set([
  "generate",
  "analyze",
  "export",
]);

export interface PlaytestNotice {
  readonly kind: "provisional" | "diverged" | "no-run";
  readonly headline: string;
  readonly body: string;
  readonly actionLabel: string;
  readonly actionStage: "generate";
}

export interface PlaytestSourceContext {
  readonly fromStage: Stage | undefined;
  readonly requestedSource?: PlaytestSource | undefined;
  readonly draftMathHash: string | null;
  readonly selectedRun: SavedGenerationRun | null;
  readonly runReport: GenerationReport | null;
}

export interface PlaytestSourceResolution {
  readonly defaultSource: PlaytestSource;
  readonly diverged: boolean;
  readonly showFrozenNatural: boolean;
  readonly finalAvailable: boolean;
  readonly finalIncomplete: boolean;
  readonly missingPercentText: string | null;
  readonly unfilledSummary: string | null;
  readonly runTag: string | null;
  readonly expectedFinalRtpText: string | null;
  readonly notice: PlaytestNotice | null;
}

export function isPoolComplete(report: GenerationReport | null): boolean {
  if (!report) return false;
  return report.missingKeys === 0 && report.missingProbability === 0;
}

export function formatMissingPercent(report: GenerationReport): string {
  const value = report.missingProbability;
  if (value <= 0) return "0%";
  const formatted =
    value < 0.1
      ? exactPercentFormatter.format(value)
      : percentFormatter.format(value);
  return `${formatted}%`;
}

export function describeUnfilledBuckets(
  report: GenerationReport,
): string | null {
  const missingPayouts = report.groups.flatMap((group) =>
    group.buckets
      .filter((item) => item.diversity.distinctSeeds === 0)
      .map((item) => multiplier(item.payout)),
  );
  if (missingPayouts.length === 0) return null;
  if (missingPayouts.length === 1) {
    return `${missingPayouts[0]} bucket unfilled`;
  }
  const preview = missingPayouts.slice(0, 2).join(", ");
  const extra = missingPayouts.length - 2;
  return extra > 0
    ? `${preview} +${extra} more buckets unfilled`
    : `${preview} buckets unfilled`;
}

export function resolvePlaytestSource(
  context: PlaytestSourceContext,
): PlaytestSourceResolution {
  const { fromStage, requestedSource, draftMathHash, selectedRun, runReport } =
    context;
  const hasRun = Boolean(selectedRun && runReport);
  const runIdShort = selectedRun ? selectedRun.id.slice(0, 8) : null;
  const diverged = Boolean(
    hasRun &&
    runReport &&
    draftMathHash !== null &&
    draftMathHash !== runReport.snapshotHash,
  );
  const finalAvailable = Boolean(
    hasRun && runReport && isPoolComplete(runReport),
  );
  const finalIncomplete = Boolean(
    hasRun && runReport && !isPoolComplete(runReport),
  );
  const missingPercentText =
    finalIncomplete && runReport ? formatMissingPercent(runReport) : null;
  const unfilledSummary =
    finalIncomplete && runReport ? describeUnfilledBuckets(runReport) : null;
  const expectedFinalRtpText =
    hasRun && runReport
      ? `${percentFormatter.format(runReport.assignedRtp)}%`
      : null;

  const launchedFromRunStage =
    fromStage !== undefined && runStages.has(fromStage);

  let defaultSource: PlaytestSource;
  if (requestedSource === "final" && finalAvailable) {
    defaultSource = "final";
  } else if (requestedSource === "natural" && diverged) {
    defaultSource = "natural";
  } else if (requestedSource === "natural-draft") {
    defaultSource = "natural-draft";
  } else if (launchedFromRunStage && finalAvailable) {
    defaultSource = "final";
  } else {
    defaultSource = "natural-draft";
  }

  let notice: PlaytestNotice | null = null;
  if (finalIncomplete && runIdShort && missingPercentText) {
    const bucketNote = unfilledSummary ? ` (${unfilledSummary})` : "";
    notice = {
      kind: "provisional",
      headline: "Final Pool unavailable:",
      body: `Run ${runIdShort} has ${missingPercentText} missing probability coverage${bucketNote}. Natural playtest remains active.`,
      actionLabel: "Extend Generate →",
      actionStage: "generate",
    };
  } else if (diverged && runIdShort) {
    notice = {
      kind: "diverged",
      headline: `Draft changed since Run ${runIdShort}.`,
      body: "Spin your live draft (Natural) or compare the run's Frozen Natural against its Final Pool.",
      actionLabel: "Re-run Generate",
      actionStage: "generate",
    };
  } else if (launchedFromRunStage && !hasRun) {
    notice = {
      kind: "no-run",
      headline: "No completed run selected.",
      body: "Playing your live draft (Natural). Generate a complete pool to playtest Final Pool.",
      actionLabel: "Open Generate",
      actionStage: "generate",
    };
  }

  return {
    defaultSource,
    diverged,
    showFrozenNatural: diverged,
    finalAvailable,
    finalIncomplete,
    missingPercentText,
    unfilledSummary,
    runTag: runIdShort,
    expectedFinalRtpText,
    notice,
  };
}

export function sourceHudLabel(source: PlaytestSource): string {
  switch (source) {
    case "final":
      return "Final Pool";
    case "natural":
      return "Frozen Natural";
    case "natural-draft":
      return "Natural Draft";
  }
}
