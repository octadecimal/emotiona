import { parseFraction, symbolKeySupport } from "../index";
import type {
  SymbolForecast,
  SymbolForecastRequest,
  SubmittedSymbolPlan,
  SymbolQuota,
  SymbolRunSpec,
  SymbolSupport,
} from "../index";

export interface SymbolEditorOdds {
  readonly key: string;
  readonly probability: number;
  readonly sparse: boolean;
}

export interface SymbolEditorWin {
  readonly label: string;
  readonly cells: readonly number[];
  readonly award: number;
}

export interface SymbolEditorExample {
  readonly cells: readonly string[];
  readonly wins: readonly SymbolEditorWin[];
  readonly key: string;
}

export interface SymbolEditorForecast {
  readonly method: string;
  readonly uncertainty: string;
  readonly candidateRtpLabel: string;
  readonly candidateRtp: number;
  readonly hitRate: number;
  readonly everyGridPays: boolean;
  readonly odds: readonly SymbolEditorOdds[];
  readonly support: (key: string) => SymbolSupport;
  readonly example?: SymbolEditorExample;
}

export interface SymbolEditorPlan {
  readonly label: string;
  readonly counts: readonly SymbolQuota[];
  readonly projectedRtp: number | null;
  readonly projectedHits: number | null;
  readonly projectedSigma: number | null;
  readonly estimatedDraws: string;
  readonly limitingKey: string;
  readonly submission?: SubmittedSymbolPlan;
  readonly issue?: string;
}

/** A stable host adapter is scoped to the current game or editing session. */
export interface SymbolEditorProjection {
  readonly forecast: (
    request: SymbolForecastRequest,
    signal: AbortSignal,
  ) => SymbolEditorForecast | Promise<SymbolEditorForecast>;
  readonly plan: (
    spec: SymbolRunSpec,
    forecast: SymbolEditorForecast,
    signal: AbortSignal,
  ) => SymbolEditorPlan | Promise<SymbolEditorPlan>;
}

export function payoutValue(key: string) {
  const { numerator, denominator } = parseFraction(key);
  return Number(numerator) / Number(denominator);
}

export function editorForecastFromService(
  forecast: SymbolForecast,
): SymbolEditorForecast {
  return {
    method:
      forecast.method === "exact"
        ? "Exact"
        : `Estimated · ${forecast.sampleSize.toLocaleString()} whole grids`,
    uncertainty:
      forecast.method === "exact"
        ? "The table includes all possible payouts."
        : "Rare payouts can be missed. Sparse keys have fewer than 30 observations.",
    candidateRtpLabel: "Exact candidate RTP",
    candidateRtp: payoutValue(forecast.expectedRtp),
    hitRate: payoutValue(forecast.hitRate),
    everyGridPays: forecast.everyGridPays,
    odds: forecast.entries.map(({ key, mass, sparse }) => ({
      key,
      probability: Number(mass) / Number(forecast.denominator),
      sparse,
    })),
    support: (key) => symbolKeySupport(forecast, key),
  };
}

export function editorPlanFromService(
  submission: SubmittedSymbolPlan,
): SymbolEditorPlan {
  const { plan } = submission;
  const { rtpPercent, hitPercent, variance } = plan.projected;
  return {
    label:
      plan.forecast.method === "exact" ? "Projected plan" : "Estimated plan",
    counts: plan.quotas,
    projectedRtp: rtpPercent === null ? null : payoutValue(rtpPercent),
    projectedHits: hitPercent === null ? null : payoutValue(hitPercent),
    projectedSigma: variance === null ? null : Math.sqrt(payoutValue(variance)),
    estimatedDraws: plan.estimatedDraws,
    limitingKey: plan.limitingKey,
    submission,
  };
}
