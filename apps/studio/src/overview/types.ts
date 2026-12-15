import type { Ref } from "react";

export interface OverviewMetrics {
  count: number;
  rtpPercent: number | null;
  hitPercent: number | null;
  volatility: number | null;
}

export interface OverviewBucket {
  id: string;
  label: string;
  payout: number;
  quota: number;
  candidateCount: number;
  retainedCount: number;
  retainedPayout?: number;
  unseen?: boolean;
}

export interface OverviewRun {
  id: string;
  label: string;
  seed: number;
  quotaMode: string;
  budget: number;
  poolSize: number;
  estimatedDraws: number | bigint | null;
  lastFillAt: number | null;
  candidates: OverviewMetrics;
  retained: OverviewMetrics;
  buckets: readonly OverviewBucket[];
  exactReturns?: readonly OverviewBucket[];
  targets: {
    rtpPercent: number;
    hitPercent: number;
    volatility: number;
    volatilityProfile: string;
  };
  checks: {
    rtp: boolean;
    hitRate: boolean;
    volatility: boolean;
    poolSize: boolean;
    quotas: boolean;
  };
}

export interface OverviewHistory {
  description?: string;
  candidatePayouts: readonly number[];
  shuffledRetainedPayouts: readonly number[];
  stakeUnits?: number;
}

export interface BucketSelection {
  runId: string;
  bucketId: string;
}

export interface OverviewEdit {
  runId: string;
  field: "budget" | "poolSize";
}

interface OverviewContentProps {
  run: OverviewRun;
  headingRef?: Ref<HTMLHeadingElement>;
  history?: OverviewHistory;
  onSelectBucket?: ((selection: BucketSelection) => void) | undefined;
  onRequestEdit?: (edit: OverviewEdit) => void;
  onStartExperiment?:
    ((runId: string, trigger: HTMLButtonElement) => void) | undefined;
  onTightenBudget?: (() => void) | undefined;
}

export type OverviewProps = OverviewContentProps &
  (
    | { embedded: true }
    | { embedded?: false; gameName: string; example?: boolean }
  );
