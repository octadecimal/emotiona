import type { SymbolMethod, SymbolRunSpec } from "../types";

export type SymbolWeights = NonNullable<SymbolRunSpec["fitBasis"]>["weights"];

export interface SymbolSearchEstimate {
  readonly weights: SymbolWeights;
  readonly method: SymbolMethod;
  readonly estimatedDraws: string;
  readonly limitingKey: string;
  readonly score: string;
}

export interface SymbolSearchStep {
  readonly index: number;
  readonly estimate: SymbolSearchEstimate | null;
}

export interface SymbolSearchResult {
  readonly trials: readonly (SymbolSearchStep & {
    readonly weights: SymbolWeights;
  })[];
  readonly source: SymbolSearchEstimate;
  readonly finalists: readonly SymbolSearchStep[];
  readonly selected: {
    readonly index: number;
    readonly estimate: SymbolSearchEstimate;
    readonly spec: SymbolRunSpec;
  };
}
