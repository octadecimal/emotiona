import type { GenerationReport } from "../src/runs/report";

export interface PreviewGenerationContext {
  readonly starterName: string;
  readonly jobId: string;
  readonly evaluatorVersion?: number | undefined;
  readonly featureModes?: readonly string[] | undefined;
  readonly seedPrefix?: readonly number[] | undefined;
  readonly seedBudget?: number | undefined;
  readonly maxRetained?: number | undefined;
  readonly retentionPolicy?: string | undefined;
}

export function formatSeedPrefixHex(
  seedPrefix: readonly number[] | undefined,
): string {
  if (!seedPrefix || seedPrefix.length === 0) return "<missing>";
  return seedPrefix.map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function formatPreviewGenerationEvidence(
  context: PreviewGenerationContext,
  report: Pick<
    GenerationReport,
    | "seedBudget"
    | "searched"
    | "missingProbability"
    | "assignedRtp"
    | "shortfalls"
    | "groups"
  >,
): string {
  const shortfalls =
    report.shortfalls.length === 0
      ? "none"
      : report.shortfalls
          .map(
            (item) =>
              `${item.scope}[${item.lower.toString()}..${item.upper.toString()}] ` +
              `distinctSeeds=${item.actual.distinctSeeds}/${item.required.distinctSeeds}`,
          )
          .join("; ");

  const groups = report.groups
    .map((group) => {
      const buckets = group.buckets
        .map(
          (bucket) =>
            `${bucket.payout.toString()}:${bucket.diversity.distinctSeeds}`,
        )
        .join(",");
      return (
        `${group.name}` +
        `(min=${group.minimum},retained=${group.retained},covered=${group.covered}/${group.buckets.length},buckets=[${buckets}])`
      );
    })
    .join("; ");

  return [
    `starter=${context.starterName}`,
    `jobId=${context.jobId}`,
    `evaluator=${context.evaluatorVersion ?? "unknown"}`,
    `features=${context.featureModes?.join(",") || "none"}`,
    `seedPrefix=${formatSeedPrefixHex(context.seedPrefix)}`,
    `settings=${context.seedBudget ?? report.seedBudget}/${context.maxRetained ?? "?"}/${context.retentionPolicy ?? "?"}`,
    `searched=${report.searched}/${report.seedBudget}`,
    `missingProbability=${report.missingProbability}`,
    `assignedRtp=${report.assignedRtp}`,
    `shortfalls=${shortfalls}`,
    `groups=${groups}`,
  ].join(" | ");
}
