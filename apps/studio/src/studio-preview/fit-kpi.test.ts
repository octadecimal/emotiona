import { describe, expect, it } from "vitest";
import { DEFAULT_STUDIO_PREFERENCES } from "../preferences/types";
import { kpiPercents } from "./fit-kpi";

describe("Optimize KPI percentages", () => {
  const standard = kpiPercents(DEFAULT_STUDIO_PREFERENCES.display);
  const high = kpiPercents({
    ...DEFAULT_STUDIO_PREFERENCES.display,
    precision: "high",
  });

  it("matches the existing fixed-digit readouts under Standard precision", () => {
    for (const pct of [0, 0.00004, 35.25, 95.987654, 100]) {
      expect(standard.rtp(pct)).toBe(`${pct.toFixed(2)}%`);
      expect(standard.hit(pct)).toBe(`${pct.toFixed(1)}%`);
      expect(standard.oneDecimal(pct)).toBe(`${pct.toFixed(1)}%`);
    }
  });

  it("shows four decimals for champion and target readouts under High precision", () => {
    expect(high.rtp(95.987654)).toBe("95.9877%");
    expect(high.hit(35.25)).toBe("35.2500%");
    expect(high.oneDecimal(96)).toBe("96.0000%");
    expect(high.hit(0.00004)).toBe("4e-5%");
  });

  it("ignores payout units because RTP and hit are dimensionless", () => {
    const currency = kpiPercents({
      ...DEFAULT_STUDIO_PREFERENCES.display,
      unitMode: "currency",
      currency: "EUR",
      baseStake: 5,
    });
    expect(currency.rtp(96.5)).toBe("96.50%");
  });
});
