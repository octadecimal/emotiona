import { useMemo } from "react";
import {
  formatPercentPoints,
  useDisplayFormatters,
} from "../preferences/format";
import type { DisplayPreferences } from "../preferences/types";

export interface KpiPercents {
  /** Champion and baseline RTP: two decimals under Standard. */
  readonly rtp: (pct: number) => string;
  /** Champion and baseline hit rate: one decimal under Standard. */
  readonly hit: (pct: number) => string;
  /** Candidate inspector RTP and hit: one decimal under Standard. */
  readonly oneDecimal: (pct: number) => string;
}

/**
 * Optimize RTP / hit readouts in percentage points. Standard precision keeps
 * each readout's existing fixed digits; High shows four decimals.
 */
export function kpiPercents(display: DisplayPreferences): KpiPercents {
  const fixed = (standardDigits: number) => (pct: number) =>
    formatPercentPoints(pct, display, {
      standardDigits,
      standardScientific: false,
      preserveScientificBelow: 0,
    });
  return { rtp: fixed(2), hit: fixed(1), oneDecimal: fixed(1) };
}

export function useKpiPercents(): KpiPercents {
  const { display } = useDisplayFormatters();
  return useMemo(() => kpiPercents(display), [display]);
}
