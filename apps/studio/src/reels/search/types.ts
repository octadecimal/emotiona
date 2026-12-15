import type { ReelForecast, ReelRunSpec } from "../draft/wire";

export interface ArrangementSwap {
  readonly reel: number;
  readonly from: number;
  readonly to: number;
}

export interface SearchEstimate {
  readonly method: "exact" | "estimated";
  readonly sampleSize: 4096 | 65536 | null;
  readonly denominator: string;
  readonly supply: readonly {
    readonly key: string;
    readonly mass: string;
    readonly support: "exact" | "observed" | "sparse" | "unseen" | "impossible";
  }[];
  readonly limitingKey: string | null;
  readonly limitingRatio: string | null;
  readonly estimatedDraws: string | null;
  readonly estimatedFill: number;
}

export interface SearchStep {
  readonly index: number;
  readonly forecast: ReelForecast;
  readonly estimate: SearchEstimate;
}

export interface ArrangementResult {
  readonly trials: readonly {
    readonly index: number;
    readonly swap: ArrangementSwap | null;
    readonly estimate: SearchEstimate;
  }[];
  readonly source: SearchStep;
  readonly finalists: readonly SearchStep[];
  readonly selected: { readonly index: number; readonly spec: ReelRunSpec };
}

export interface ArrangementRequest {
  readonly spec: ReelRunSpec;
  readonly swaps: readonly [];
}
