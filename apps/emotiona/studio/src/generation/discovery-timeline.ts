import { multiplier } from "../model/live-mix-display";
import type {
  GenerationReport,
  SeedDecision,
  SeedDecisionReason,
} from "../runs/report";

export type SeedActivityKind = "kept" | "sat" | "other";

export type SeedActivityEntry = {
  draw: number;
  ordinal: number;
  seedLabel: string;
  seedTag: string | null;
  payout: bigint | null;
  payoutLabel: string;
  kept: boolean;
  kind: SeedActivityKind;
  reason: SeedDecisionReason | "unavailable";
  reasonLabel: string;
};

export type FillMilestone = {
  draw: number;
  groupIds: readonly string[];
};

export type GroupMilestone = {
  quotaDraw: number | null;
  satDraw: number | null;
};

export type DiscoveryCurveMetric = "retained" | "missingKeys" | "keepRate";

export type DiscoveryCurvePoint = {
  draw: number;
  retained: number;
  missingKeys: number;
  keepRate: number;
};

export type SeedTimeline = {
  searched: number;
  retainedMap: ReadonlyMap<number, { seedTag: string; payout: bigint }>;
  recentMap: ReadonlyMap<number, SeedDecision>;
  quotaMilestones: readonly FillMilestone[];
  satMilestones: readonly FillMilestone[];
  fillMilestones: readonly FillMilestone[];
  groupMilestones: ReadonlyMap<string, GroupMilestone>;
  lastFillDraw: number | null;
  groups: readonly {
    id: string;
    minimum: number;
    buckets: readonly {
      payout: bigint;
      ordinals: readonly number[];
      retentionCap: number | undefined;
    }[];
  }[];
};

function countThrough(sorted: readonly number[], maxOrdinal: number): number {
  if (maxOrdinal < 0 || sorted.length === 0) return 0;
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid]! <= maxOrdinal) low = mid + 1;
    else high = mid;
  }
  return low;
}

function groupMilestonesByDraw(
  raw: { draw: number; groupId: string }[],
): readonly FillMilestone[] {
  const sorted = [...raw].sort((left, right) => left.draw - right.draw);
  const grouped: { draw: number; groupIds: string[] }[] = [];
  for (const item of sorted) {
    const tail = grouped.at(-1);
    if (tail && item.draw === tail.draw) {
      tail.groupIds.push(item.groupId);
    } else {
      grouped.push({ draw: item.draw, groupIds: [item.groupId] });
    }
  }
  return grouped;
}

function decisionKind(reason: SeedDecisionReason): SeedActivityKind {
  switch (reason) {
    case "kept":
      return "kept";
    case "saturated":
      return "sat";
    case "unweighted":
    case "unclassified":
      return "other";
  }
}

export function formatSeedPayout(payout: bigint | null): string {
  if (payout === null) return "Unclassified";
  if (payout === 0n) return "No win";
  return multiplier(payout);
}

export function formatDecisionReason(reason: SeedDecisionReason): string {
  switch (reason) {
    case "kept":
      return "Selected (Kept)";
    case "saturated":
      return "Discarded · bucket saturated";
    case "unweighted":
      return "Discarded · outside quota";
    case "unclassified":
      return "Discarded · unclassified";
  }
}

export function hasOutcomeTimeline(report: GenerationReport): boolean {
  return report.groups.some((group) => group.retainedOutcomes !== undefined);
}

export function buildSeedTimeline(
  report: GenerationReport,
): SeedTimeline | null {
  if (!hasOutcomeTimeline(report)) return null;
  const retainedMap = new Map<number, { seedTag: string; payout: bigint }>();
  const recentMap = new Map<number, SeedDecision>();
  for (const decision of report.recentSeeds ?? []) {
    recentMap.set(decision.ordinal, decision);
  }
  const rawQuotaMilestones: { draw: number; groupId: string }[] = [];
  const rawSatMilestones: { draw: number; groupId: string }[] = [];
  const groupMilestones = new Map<string, GroupMilestone>();
  const hasRetentionCaps = report.groups.some(
    (group) => group.retentionCap !== undefined && group.retentionCap > 0,
  );
  const groups = report.groups.map((group) => {
    const buckets = group.buckets.map((bucket) => {
      const ordinals = (bucket.outcomes ?? [])
        .map((item) => {
          retainedMap.set(item.ordinal, {
            seedTag: item.seedTag,
            payout: bucket.payout,
          });
          return item.ordinal;
        })
        .sort((left, right) => left - right);
      return {
        payout: bucket.payout,
        ordinals,
        retentionCap: bucket.retentionCap,
      };
    });

    let quotaDraw: number | null = null;
    let fillOrdinal: number | null = null;
    if (group.minimum > 0) {
      const merged = buckets
        .flatMap((bucket) => bucket.ordinals)
        .sort((left, right) => left - right);
      const nth = merged[group.minimum - 1];
      if (nth !== undefined) fillOrdinal = nth;
    } else if (
      buckets.length > 0 &&
      buckets.every((bucket) => bucket.ordinals.length > 0)
    ) {
      fillOrdinal = Math.max(
        ...buckets.map((bucket) => bucket.ordinals[0] ?? 0),
      );
    }
    if (fillOrdinal !== null) {
      quotaDraw = Math.min(report.searched, fillOrdinal + 1);
      rawQuotaMilestones.push({
        draw: quotaDraw,
        groupId: group.id,
      });
    }

    let satDraw: number | null = null;
    if (
      group.retentionCap !== undefined &&
      group.retentionCap > 0 &&
      buckets.length > 0 &&
      buckets.every(
        (bucket) =>
          bucket.retentionCap !== undefined &&
          bucket.retentionCap > 0 &&
          bucket.ordinals.length >= bucket.retentionCap,
      )
    ) {
      const satOrdinal = Math.max(
        ...buckets.map(
          (bucket) => bucket.ordinals[(bucket.retentionCap ?? 1) - 1] ?? 0,
        ),
      );
      satDraw = Math.min(report.searched, satOrdinal + 1);
      rawSatMilestones.push({
        draw: satDraw,
        groupId: group.id,
      });
    }

    groupMilestones.set(group.id, { quotaDraw, satDraw });
    return { id: group.id, minimum: group.minimum, buckets };
  });

  const quotaMilestones = groupMilestonesByDraw(rawQuotaMilestones);
  const satMilestones = groupMilestonesByDraw(rawSatMilestones);
  // Pause & chime as buckets hit their retention cap (falling back to
  // quota milestones if no buckets saturate).
  const fillMilestones =
    hasRetentionCaps && satMilestones.length > 0
      ? satMilestones
      : quotaMilestones;
  const lastFillDraw = fillMilestones.at(-1)?.draw ?? null;

  return {
    searched: report.searched,
    retainedMap,
    recentMap,
    quotaMilestones,
    satMilestones,
    fillMilestones,
    groupMilestones,
    lastFillDraw,
    groups,
  };
}

export function reportAtDraw(
  baseReport: GenerationReport,
  timeline: SeedTimeline,
  draw: number,
): GenerationReport {
  const searched = Math.max(0, Math.min(timeline.searched, Math.floor(draw)));
  if (searched >= timeline.searched) return baseReport;
  const maxOrdinal = searched - 1;
  let totalRetained = 0;
  let missingKeys = 0;
  const groups = baseReport.groups.map((group, groupIndex) => {
    const tGroup = timeline.groups[groupIndex];
    if (!tGroup) return group;
    let groupRetained = 0;
    let covered = 0;
    let saturatedCount = 0;
    const buckets = group.buckets.map((bucket, bucketIndex) => {
      const tBucket = tGroup.buckets[bucketIndex];
      const count = tBucket ? countThrough(tBucket.ordinals, maxOrdinal) : 0;
      const ratio =
        bucket.diversity.distinctSeeds > 0
          ? count / bucket.diversity.distinctSeeds
          : 0;
      const scale = (value: number) =>
        count === 0
          ? 0
          : Math.min(value, Math.max(1, Math.round(value * ratio)));
      const saturated =
        bucket.retentionCap !== undefined && count >= bucket.retentionCap;
      if (count > 0) covered++;
      else missingKeys++;
      if (saturated) saturatedCount++;
      groupRetained += count;
      return {
        ...bucket,
        // A scrubbed frame may precede all eight seeds in the final list.
        latestKept: (bucket.outcomes ?? [])
          .slice(Math.max(0, count - 8), count)
          .reverse()
          .map(
            (match) =>
              bucket.latestKept?.find(
                (seed) => seed.ordinal === match.ordinal,
              ) ?? { ...match, payout: bucket.payout },
          ),
        saturated,
        diversity: {
          distinctSeeds: count,
          grids: scale(bucket.diversity.grids),
          patterns: scale(bucket.diversity.patterns),
          experiences: scale(bucket.diversity.experiences),
        },
      };
    });
    totalRetained += groupRetained;
    const saturated =
      group.retentionCap !== undefined &&
      buckets.length > 0 &&
      saturatedCount === buckets.length;
    return {
      ...group,
      retained: groupRetained,
      covered,
      saturatedCount,
      saturated,
      buckets,
    };
  });

  const allBucketsSaturated =
    baseReport.retentionPolicy === "per-bucket" &&
    groups.length > 0 &&
    groups.every((group) => group.saturated);

  return {
    ...baseReport,
    searched,
    retained: totalRetained,
    missingKeys,
    saturated: allBucketsSaturated,
    groups,
  };
}

export function recentSeedActivity(
  report: GenerationReport,
  timeline: SeedTimeline | null,
  draw: number | null,
  limit = 48,
): readonly SeedActivityEntry[] {
  if (!timeline) {
    const tail = report.recentSeeds ?? [];
    return [...tail]
      .reverse()
      .slice(0, limit)
      .map((item) => ({
        draw: item.ordinal + 1,
        ordinal: item.ordinal,
        seedLabel: `#${(item.ordinal + 1).toLocaleString()}`,
        seedTag: null,
        payout: item.payout,
        payoutLabel: formatSeedPayout(item.payout),
        kept: item.kept,
        kind: decisionKind(item.reason),
        reason: item.reason,
        reasonLabel: formatDecisionReason(item.reason),
      }));
  }
  const end = Math.max(
    0,
    Math.min(timeline.searched, Math.floor(draw ?? timeline.searched)),
  );
  if (end === 0) return [];
  const start = Math.max(0, end - limit);
  const hasRecentSeeds = report.recentSeeds !== undefined;
  const earliestSatDraw = timeline.satMilestones[0]?.draw ?? null;
  const entries: SeedActivityEntry[] = [];
  for (let ordinal = end - 1; ordinal >= start; ordinal--) {
    const decision = timeline.recentMap.get(ordinal);
    if (decision) {
      const retained = timeline.retainedMap.get(ordinal);
      entries.push({
        draw: ordinal + 1,
        ordinal,
        seedLabel: retained
          ? `${retained.seedTag} (#${(ordinal + 1).toLocaleString()})`
          : `#${(ordinal + 1).toLocaleString()}`,
        seedTag: retained?.seedTag ?? null,
        payout: decision.payout,
        payoutLabel: formatSeedPayout(decision.payout),
        kept: decision.kept,
        kind: decisionKind(decision.reason),
        reason: decision.reason,
        reasonLabel: formatDecisionReason(decision.reason),
      });
      continue;
    }
    const retained = timeline.retainedMap.get(ordinal);
    if (retained) {
      entries.push({
        draw: ordinal + 1,
        ordinal,
        seedLabel: `${retained.seedTag} (#${(ordinal + 1).toLocaleString()})`,
        seedTag: retained.seedTag,
        payout: retained.payout,
        payoutLabel: formatSeedPayout(retained.payout),
        kept: true,
        kind: "kept",
        reason: "kept",
        reasonLabel: "Selected (Kept)",
      });
      continue;
    }
    if (!hasRecentSeeds) {
      entries.push({
        draw: ordinal + 1,
        ordinal,
        seedLabel: `#${(ordinal + 1).toLocaleString()}`,
        seedTag: null,
        payout: null,
        payoutLabel: "—",
        kept: false,
        kind: "other",
        reason: "unavailable",
        reasonLabel: "Discarded · reason unavailable",
      });
      continue;
    }
    const likelySaturated =
      report.retentionPolicy === "per-bucket" &&
      earliestSatDraw !== null &&
      ordinal + 1 >= earliestSatDraw;
    entries.push({
      draw: ordinal + 1,
      ordinal,
      seedLabel: `#${(ordinal + 1).toLocaleString()}`,
      seedTag: null,
      payout: null,
      payoutLabel: "—",
      kept: false,
      kind: likelySaturated ? "sat" : "other",
      reason: likelySaturated ? "saturated" : "unweighted",
      reasonLabel: likelySaturated
        ? "Discarded · bucket saturated"
        : "Discarded · outside quota",
    });
  }
  return entries;
}

export function sampleDiscoveryCurve(
  baseReport: GenerationReport,
  timeline: SeedTimeline,
  maxDraw: number,
  steps = 28,
): readonly DiscoveryCurvePoint[] {
  const clampedMax = Math.max(
    0,
    Math.min(timeline.searched, Math.floor(maxDraw)),
  );
  const count = Math.max(1, Math.floor(steps));
  const points: DiscoveryCurvePoint[] = [];
  for (let index = 0; index <= count; index++) {
    const sampleDraw =
      clampedMax === 0 ? 0 : Math.round((clampedMax * index) / count);
    const snapshot = reportAtDraw(baseReport, timeline, sampleDraw);
    const keepRate =
      sampleDraw > 0 ? (snapshot.retained / sampleDraw) * 100 : 0;
    points.push({
      draw: sampleDraw,
      retained: snapshot.retained,
      missingKeys: snapshot.missingKeys,
      keepRate,
    });
  }
  return points;
}
