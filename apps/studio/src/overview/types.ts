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
}

export interface BucketSelection {
  runId: string;
  bucketId: string;
}

export interface OverviewEdit {
  runId: string;
  field: "budget" | "poolSize";
}

export interface OverviewProps {
  gameName: string;
  example?: boolean;
  run: OverviewRun;
  history?: OverviewHistory;
  onSelectBucket?: (selection: BucketSelection) => void;
  onRequestEdit?: (edit: OverviewEdit) => void;
}
