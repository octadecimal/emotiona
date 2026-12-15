export const SYMBOL_VERSIONS = Object.freeze({
  api: 2,
  engine: 2,
  estimator: 1,
  fitter: 1,
} as const);

export type SymbolVersions = typeof SYMBOL_VERSIONS;
export type SymbolMethod = "exact" | "estimated";
export type SymbolVolatility = "low" | "medium" | "high";

export interface SymbolTier {
  readonly count: number;
  readonly award: number;
}

export interface WeightedSymbol {
  readonly id: string;
  readonly name: string;
  readonly art: string;
  readonly weight: number;
  readonly tiers: readonly SymbolTier[];
}

export type SymbolRules =
  | {
      readonly mode: "lines";
      readonly direction: "left" | "right" | "both";
      readonly paths: readonly (readonly number[])[];
    }
  | { readonly mode: "any" };

export interface SymbolModel {
  readonly columns: number;
  readonly rows: number;
  readonly symbols: readonly WeightedSymbol[];
  readonly rules: SymbolRules;
}

export interface SymbolForecastRequest {
  readonly versions: SymbolVersions;
  readonly model: SymbolModel;
}

export interface SymbolQuota {
  readonly key: string;
  readonly count: number;
}

export type SymbolQuotas =
  | { readonly mode: "fitted" }
  | { readonly mode: "explicit"; readonly counts: readonly SymbolQuota[] };

export interface SymbolRunSpec extends SymbolForecastRequest {
  readonly seed: number;
  readonly budget: number;
  readonly poolSize: number;
  readonly rtpMicros: number;
  readonly hitMicros: number;
  readonly volatility: SymbolVolatility;
  readonly quotas: SymbolQuotas;
  readonly fitBasis?: {
    readonly weights: readonly {
      readonly id: string;
      readonly weight: number;
    }[];
    readonly quotas: readonly SymbolQuota[];
  };
}

export interface SymbolForecastEntry {
  readonly key: string;
  readonly mass: string;
  readonly sparse: boolean;
}

interface ForecastTable {
  readonly versions: SymbolVersions;
  readonly entries: readonly SymbolForecastEntry[];
  readonly expectedRtp: string;
  readonly hitRate: string;
  readonly everyGridPays: boolean;
}

export type SymbolForecast = ForecastTable &
  (
    | {
        readonly method: "exact";
        readonly sampleSize: null;
        readonly denominator: string;
      }
    | {
        readonly method: "estimated";
        readonly sampleSize: 100000;
        readonly denominator: "100000";
      }
  );

export interface SymbolMetrics {
  readonly counts: readonly number[];
  readonly count: number;
  readonly payout: string;
  readonly rtpPercent: string | null;
  readonly hitPercent: string | null;
  readonly variance: string | null;
}

export interface SymbolChecks {
  readonly rtp: boolean;
  readonly hitRate: boolean;
  readonly volatility: boolean;
  readonly poolSize: boolean;
  readonly quotas: boolean;
}

export interface SymbolPlan {
  readonly forecast: SymbolForecast;
  readonly quotas: readonly SymbolQuota[];
  readonly targetVariance: string;
  readonly keepPercent: string | null;
  readonly estimatedDraws: string;
  readonly limitingKey: string;
  readonly projected: SymbolMetrics;
  readonly fitResidual: string;
  readonly projectedResidual: string;
  readonly coincident: boolean;
  readonly fitExhausted: boolean;
  readonly projectedChecks: SymbolChecks;
}

export interface SymbolRun {
  readonly plan: SymbolPlan;
  readonly keys: readonly string[];
  readonly drawKeys: string;
  readonly shuffledSeeds: string;
  readonly keyFillAt: readonly (number | null)[];
  readonly lastFillAt: number | null;
  readonly candidates: SymbolMetrics;
  readonly retained: SymbolMetrics;
  readonly checks: SymbolChecks;
}

export type SymbolSupport = "supported" | "impossible" | "unseen";
