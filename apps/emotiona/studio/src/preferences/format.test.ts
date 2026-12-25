import { describe, expect, it } from "vitest";
import { fraction } from "../round-contract/allocation-fraction";
import {
  CURRENCY_SPECS,
  formatCount,
  formatFractionPercent,
  formatMultiplierMetric,
  formatPayout,
  formatPercentPoints,
  formatRatioPercent,
} from "./format";
import type { DisplayPreferences } from "./types";

const standardMultiplier: DisplayPreferences = {
  unitMode: "multiplier",
  currency: "USD",
  baseStake: 1,
  precision: "standard",
};

const highMultiplier: DisplayPreferences = {
  unitMode: "multiplier",
  currency: "USD",
  baseStake: 1,
  precision: "high",
};

describe("display formatters", () => {
  it("defines exact currency specs for USD, EUR, GBP, and JPY", () => {
    expect(CURRENCY_SPECS.USD).toMatchObject({
      symbol: "$",
      standardDecimals: 2,
    });
    expect(CURRENCY_SPECS.EUR).toMatchObject({
      symbol: "€",
      standardDecimals: 2,
    });
    expect(CURRENCY_SPECS.GBP).toMatchObject({
      symbol: "£",
      standardDecimals: 2,
    });
    expect(CURRENCY_SPECS.JPY).toMatchObject({
      symbol: "¥",
      standardDecimals: 0,
    });
  });

  describe("formatPayout (multiplier mode)", () => {
    it("formats standard multipliers with trimmed exact decimals and typographic signs", () => {
      expect(formatPayout(0n, standardMultiplier)).toBe("0×");
      expect(formatPayout(1_000_000n, standardMultiplier)).toBe("1×");
      expect(formatPayout(2_500_000n, standardMultiplier)).toBe("2.5×");
      expect(formatPayout(-1_000_000n, standardMultiplier)).toBe("−1×");
      expect(
        formatPayout(5_000_000n, standardMultiplier, { signed: true }),
      ).toBe("+5×");
      expect(formatPayout(0n, standardMultiplier, { signed: true })).toBe("0×");
      expect(formatPayout(123_456n, standardMultiplier)).toBe("0.123456×");
    });

    it("formats high-precision multipliers with at least 4 decimals and up to 6 exact trimmed", () => {
      expect(formatPayout(0n, highMultiplier)).toBe("0.0000×");
      expect(formatPayout(2_500_000n, highMultiplier)).toBe("2.5000×");
      expect(formatPayout(123_456n, highMultiplier)).toBe("0.123456×");
      expect(formatPayout(123_450n, highMultiplier)).toBe("0.12345×");
      expect(formatPayout(-1_250_000n, highMultiplier)).toBe("−1.2500×");
    });
  });

  describe("formatPayout (currency mode, pure BigInt exactness)", () => {
    it("formats USD, EUR, GBP, and JPY across standard and high precision", () => {
      expect(
        formatPayout(2_500_000n, {
          unitMode: "currency",
          currency: "USD",
          baseStake: 1,
          precision: "standard",
        }),
      ).toBe("$2.50");

      expect(
        formatPayout(1_250_000n, {
          unitMode: "currency",
          currency: "EUR",
          baseStake: 2,
          precision: "standard",
        }),
      ).toBe("€2.50");

      expect(
        formatPayout(-100_000_000n, {
          unitMode: "currency",
          currency: "GBP",
          baseStake: 5,
          precision: "standard",
        }),
      ).toBe("−£500.00");

      expect(
        formatPayout(
          2_500_000n,
          {
            unitMode: "currency",
            currency: "JPY",
            baseStake: 100,
            precision: "standard",
          },
          { signed: true },
        ),
      ).toBe("+¥250");

      expect(
        formatPayout(2_500_000n, {
          unitMode: "currency",
          currency: "JPY",
          baseStake: 100,
          precision: "high",
        }),
      ).toBe("¥250.00");

      expect(
        formatPayout(125_000n, {
          unitMode: "currency",
          currency: "USD",
          baseStake: 0.1,
          precision: "high",
        }),
      ).toBe("$0.0125");
    });

    it("preserves exact BigInt precision up to u64::MAX without Number precision loss", () => {
      const u64Max = (1n << 64n) - 1n; // 18446744073709.551615x
      expect(
        formatPayout(u64Max, {
          unitMode: "currency",
          currency: "USD",
          baseStake: 1,
          precision: "standard",
        }),
      ).toBe("$18,446,744,073,709.55");

      expect(
        formatPayout(u64Max, {
          unitMode: "currency",
          currency: "USD",
          baseStake: 1,
          precision: "high",
        }),
      ).toBe("$18,446,744,073,709.5516");

      expect(
        formatPayout(u64Max, {
          unitMode: "currency",
          currency: "JPY",
          baseStake: 100,
          precision: "standard",
        }),
      ).toBe("¥1,844,674,407,370,955");

      expect(
        formatPayout(u64Max, {
          unitMode: "currency",
          currency: "EUR",
          baseStake: 2,
          precision: "standard",
        }),
      ).toBe("€36,893,488,147,419.10");

      // Tiny negative values that round to zero omit negative sign.
      expect(
        formatPayout(-1n, {
          unitMode: "currency",
          currency: "USD",
          baseStake: 1,
          precision: "standard",
        }),
      ).toBe("$0.00");
    });

    it("clamps sub-micro and extreme baseStake values safely without collapsing to $0.00 or throwing RangeError", () => {
      // Sub-micro stake (1e-7) clamps to MIN_BASE_STAKE (1e-6) so 1,000,000x still formats as $1.00.
      expect(
        formatPayout(1_000_000_000_000n, {
          unitMode: "currency",
          currency: "USD",
          baseStake: 1e-7,
          precision: "standard",
        }),
      ).toBe("$1.00");

      // Extreme direct baseStake (1e305) clamps to MAX_BASE_STAKE (10,000) without throwing RangeError.
      expect(
        formatPayout(1_000_000n, {
          unitMode: "currency",
          currency: "USD",
          baseStake: 1e305,
          precision: "standard",
        }),
      ).toBe("$10,000.00");
    });
  });

  describe("percentage and metric formatters", () => {
    it("formats percentage points (0..100) respecting standard defaults, high precision, and < 1e-4 scientific notation", () => {
      expect(
        formatPercentPoints(96, standardMultiplier, { standardDigits: 1 }),
      ).toBe("96.0%");
      expect(
        formatPercentPoints(96, highMultiplier, { standardDigits: 1 }),
      ).toBe("96.0000%");
      expect(
        formatPercentPoints(35, standardMultiplier, {
          standardDigits: 2,
          trimStandardTrailingZeros: true,
        }),
      ).toBe("35%");
      expect(formatPercentPoints(0.000025, standardMultiplier)).toBe("2.5e-5%");
      expect(formatPercentPoints(0.000025, highMultiplier)).toBe("2.5e-5%");
      expect(formatPercentPoints(Number.NaN, standardMultiplier)).toBe("—");
      expect(
        formatPercentPoints(-0.25, standardMultiplier, { standardDigits: 2 }),
      ).toBe("−0.25%");
    });

    it("formats ratio percentages (0..1)", () => {
      expect(
        formatRatioPercent(0.96, standardMultiplier, { standardDigits: 1 }),
      ).toBe("96.0%");
      expect(
        formatRatioPercent(0.96, highMultiplier, { standardDigits: 1 }),
      ).toBe("96.0000%");
      expect(formatRatioPercent(1e-7, highMultiplier)).toBe("1e-5%");
    });

    it("formats exact AllocationFraction percentages preserving trimmed defaults, 4-decimal high mode, and tiny tail scientific notation", () => {
      expect(formatFractionPercent(null, standardMultiplier)).toBe("—");
      expect(
        formatFractionPercent(fraction(96n, 100n), standardMultiplier),
      ).toBe("96%");
      expect(formatFractionPercent(fraction(96n, 100n), highMultiplier)).toBe(
        "96.0000%",
      );
      expect(formatFractionPercent(fraction(0n), standardMultiplier)).toBe(
        "0%",
      );
      expect(formatFractionPercent(fraction(0n), highMultiplier)).toBe(
        "0.0000%",
      );
      expect(
        formatFractionPercent(fraction(1n, 1_000_000n), standardMultiplier),
      ).toBe("0.0001%");
      expect(
        formatFractionPercent(fraction(1n, 1_000_000n), highMultiplier),
      ).toBe("0.0001%");
      expect(
        formatFractionPercent(fraction(1n, 10_000_000n), standardMultiplier),
      ).toBe("1e-5%");
      expect(
        formatFractionPercent(fraction(1n, 10_000_000n), highMultiplier),
      ).toBe("1e-5%");
      // Extreme astronomical denominators do not overflow Number.
      expect(
        formatFractionPercent(fraction(1n, 10n ** 500n), highMultiplier),
      ).toBe("1e-498%");
    });

    it("formats floating-point multiplier metrics and counts", () => {
      expect(
        formatMultiplierMetric(2.5, standardMultiplier, { signed: true }),
      ).toBe("+2.50×");
      expect(formatMultiplierMetric(-1.25, highMultiplier)).toBe("−1.2500×");
      expect(
        formatMultiplierMetric(3, standardMultiplier, {
          trimStandardTrailingZeros: true,
        }),
      ).toBe("3×");
      expect(
        formatMultiplierMetric(Number.POSITIVE_INFINITY, highMultiplier),
      ).toBe("—");

      expect(formatCount(0)).toBe("0");
      expect(formatCount(1234567)).toBe("1,234,567");
      expect(formatCount(-4200)).toBe("−4,200");
      expect(formatCount(Number.NaN)).toBe("—");
    });
  });
});

describe("standardScientific option", () => {
  const standard = {
    unitMode: "multiplier",
    currency: "USD",
    baseStake: 1,
    precision: "standard",
  } as const;
  it("keeps fixed digits under Standard and scientific notation under High", () => {
    expect(
      formatPercentPoints(0.00001, standard, {
        standardDigits: 1,
        standardScientific: false,
      }),
    ).toBe("0.0%");
    expect(
      formatPercentPoints(
        0.00001,
        { ...standard, precision: "high" },
        { standardDigits: 1, standardScientific: false },
      ),
    ).toBe("1e-5%");
  });
});
