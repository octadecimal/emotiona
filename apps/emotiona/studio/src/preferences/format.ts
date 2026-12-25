import { useMemo } from "react";
import type { AllocationFraction } from "../round-contract/allocation-fraction";
import { usePreference } from "./store";
import {
  MAX_BASE_STAKE,
  MIN_BASE_STAKE,
  type CurrencyCode,
  type DisplayPreferences,
} from "./types";

const MINUS_SIGN = "\u2212";
const MICROS_PER_UNIT = 1_000_000n;
const MICROS_SQUARED = MICROS_PER_UNIT * MICROS_PER_UNIT;
const DEFAULT_SCIENTIFIC_BELOW = 1e-4;

export interface CurrencySpec {
  readonly code: CurrencyCode;
  readonly symbol: string;
  readonly standardDecimals: number;
  readonly highDecimals: number;
}

export const CURRENCY_SPECS: Readonly<Record<CurrencyCode, CurrencySpec>> = {
  USD: { code: "USD", symbol: "$", standardDecimals: 2, highDecimals: 4 },
  EUR: { code: "EUR", symbol: "€", standardDecimals: 2, highDecimals: 4 },
  GBP: { code: "GBP", symbol: "£", standardDecimals: 2, highDecimals: 4 },
  JPY: { code: "JPY", symbol: "¥", standardDecimals: 0, highDecimals: 2 },
};

export interface PayoutFormatOptions {
  readonly signed?: boolean | undefined;
}

export interface PercentFormatOptions {
  readonly standardDigits?: number | undefined;
  readonly highDigits?: number | undefined;
  readonly trimStandardTrailingZeros?: boolean | undefined;
  readonly preserveScientificBelow?: number | undefined;
  /**
   * When false, Standard precision never switches to scientific notation so a
   * stage keeps its existing fixed-digit default text; High still does.
   */
  readonly standardScientific?: boolean | undefined;
  readonly suffix?: string | undefined;
  readonly signed?: boolean | undefined;
}

export interface FractionPercentFormatOptions {
  readonly standardDigits?: number | undefined;
  readonly highDigits?: number | undefined;
  readonly trimStandardTrailingZeros?: boolean | undefined;
  readonly preserveScientificBelow?: number | undefined;
  readonly suffix?: string | undefined;
  readonly emptyText?: string | undefined;
}

export interface MultiplierMetricFormatOptions {
  readonly signed?: boolean | undefined;
  readonly standardDigits?: number | undefined;
  readonly highDigits?: number | undefined;
  readonly trimStandardTrailingZeros?: boolean | undefined;
}

function trimTrailingDecimalZeros(text: string): string {
  return text.replace(/(\.\d*?[1-9])0+$/u, "$1").replace(/\.0+$/u, "");
}

function formatScientificMagnitude(abs: number, maxSigDigits = 3): string {
  const raw = abs.toExponential(Math.max(0, maxSigDigits - 1));
  const [mantissa = "0", exponent = "0"] = raw.split("e");
  const trimmedMantissa = trimTrailingDecimalZeros(mantissa);
  const cleanExp = Number.parseInt(exponent, 10);
  return `${trimmedMantissa}e${cleanExp}`;
}

export function formatPayout(
  micros: bigint,
  display: DisplayPreferences,
  options?: PayoutFormatOptions,
): string {
  const negative = micros < 0n;
  const absMicros = negative ? -micros : micros;

  if (display.unitMode === "multiplier") {
    const signPrefix = negative
      ? MINUS_SIGN
      : options?.signed && micros > 0n
        ? "+"
        : "";
    const whole = absMicros / MICROS_PER_UNIT;
    const rem = absMicros % MICROS_PER_UNIT;
    const raw6 = rem.toString().padStart(6, "0");
    if (display.precision === "high") {
      const trimmed = raw6.replace(/0+$/u, "");
      const frac = trimmed.length > 4 ? trimmed : raw6.slice(0, 4);
      return `${signPrefix}${whole}.${frac}×`;
    }
    const frac = raw6.replace(/0+$/u, "");
    return frac ? `${signPrefix}${whole}.${frac}×` : `${signPrefix}${whole}×`;
  }

  const spec = CURRENCY_SPECS[display.currency];
  const decimals =
    display.precision === "high" ? spec.highDecimals : spec.standardDecimals;
  const safeStake =
    Number.isFinite(display.baseStake) && display.baseStake > 0
      ? Math.min(MAX_BASE_STAKE, Math.max(MIN_BASE_STAKE, display.baseStake))
      : 1;
  const baseStakeMicros = BigInt(Math.round(safeStake * 1_000_000));
  const scale = 10n ** BigInt(decimals);
  const scaledMinor =
    (absMicros * baseStakeMicros * scale + MICROS_SQUARED / 2n) /
    MICROS_SQUARED;
  const signPrefix =
    scaledMinor === 0n
      ? ""
      : negative
        ? MINUS_SIGN
        : options?.signed && micros > 0n
          ? "+"
          : "";
  const integerPart = scaledMinor / scale;
  const formattedInteger = integerPart.toLocaleString("en-US");
  if (decimals === 0) {
    return `${signPrefix}${spec.symbol}${formattedInteger}`;
  }
  const fractionPart = (scaledMinor % scale).toString().padStart(decimals, "0");
  return `${signPrefix}${spec.symbol}${formattedInteger}.${fractionPart}`;
}

export function formatPercentPoints(
  pct: number,
  display: DisplayPreferences,
  options?: PercentFormatOptions,
): string {
  if (!Number.isFinite(pct)) return "—";
  const suffix = options?.suffix ?? "%";
  const preserveScientificBelow =
    options?.standardScientific === false && display.precision !== "high"
      ? 0
      : (options?.preserveScientificBelow ?? DEFAULT_SCIENTIFIC_BELOW);
  const abs = Math.abs(pct);

  if (abs > 0 && preserveScientificBelow > 0 && abs < preserveScientificBelow) {
    const signPrefix = pct < 0 ? MINUS_SIGN : options?.signed ? "+" : "";
    return `${signPrefix}${formatScientificMagnitude(abs)}${suffix}`;
  }

  const isHigh = display.precision === "high";
  const digits = isHigh
    ? (options?.highDigits ?? 4)
    : (options?.standardDigits ?? 2);
  let formatted = abs.toFixed(digits);
  if (!isHigh && options?.trimStandardTrailingZeros) {
    formatted = trimTrailingDecimalZeros(formatted);
  }
  const isZero = Number(formatted) === 0;
  const signPrefix = isZero
    ? ""
    : pct < 0
      ? MINUS_SIGN
      : options?.signed && pct > 0
        ? "+"
        : "";
  return `${signPrefix}${formatted}${suffix}`;
}

export function formatRatioPercent(
  ratio: number,
  display: DisplayPreferences,
  options?: PercentFormatOptions,
): string {
  if (!Number.isFinite(ratio)) return "—";
  return formatPercentPoints(ratio * 100, display, options);
}

function fractionPercentScientific(value: AllocationFraction): {
  readonly approxPct: number;
  readonly scientificText: string;
} {
  const nBits = value.numerator.toString(2).length;
  const dBits = value.denominator.toString(2).length;
  const nShift = Math.max(0, nBits - 53);
  const dShift = Math.max(0, dBits - 53);
  const nLead = Number(value.numerator >> BigInt(nShift));
  const dLead = Number(value.denominator >> BigInt(dShift));
  const decimalPower = (nShift - dShift) * Math.log10(2) + 2;
  const baseExp = Math.floor(decimalPower);
  let coeff = (nLead / dLead) * 10 ** (decimalPower - baseExp);
  const shift = Math.floor(Math.log10(Math.abs(coeff)));
  coeff /= 10 ** shift;
  const exp = baseExp + shift;
  const approxPct = exp < -308 ? 0 : coeff * 10 ** exp;
  const raw = coeff.toExponential(2);
  const [mantissa = "0", extraExp = "0"] = raw.split("e");
  const trimmedMantissa = trimTrailingDecimalZeros(mantissa);
  const finalExp = exp + Number.parseInt(extraExp, 10);
  return { approxPct, scientificText: `${trimmedMantissa}e${finalExp}` };
}

export function formatFractionPercent(
  value: AllocationFraction | null,
  display: DisplayPreferences,
  options?: FractionPercentFormatOptions,
): string {
  if (!value || value.denominator <= 0n) {
    return options?.emptyText ?? "—";
  }
  const suffix = options?.suffix ?? "%";
  const isHigh = display.precision === "high";

  if (value.numerator === 0n) {
    if (isHigh) {
      return `${(0).toFixed(options?.highDigits ?? 4)}${suffix}`;
    }
    if (options?.trimStandardTrailingZeros ?? true) {
      return `0${suffix}`;
    }
    return `${(0).toFixed(options?.standardDigits ?? 6)}${suffix}`;
  }

  const preserveScientificBelow =
    options?.preserveScientificBelow ?? DEFAULT_SCIENTIFIC_BELOW;
  if (preserveScientificBelow > 0) {
    const { approxPct, scientificText } = fractionPercentScientific(value);
    if (approxPct < preserveScientificBelow) {
      return `${scientificText}${suffix}`;
    }
  }

  const places = isHigh
    ? (options?.highDigits ?? 4)
    : (options?.standardDigits ?? 6);
  const trimTrailing = !isHigh && (options?.trimStandardTrailingZeros ?? true);
  const divisor = 10n ** BigInt(places);
  const scaled = value.numerator * 100n * divisor;
  const rounded = (scaled * 2n + value.denominator) / (2n * value.denominator);
  const digits = rounded.toString().padStart(places + 1, "0");
  const rawFrac = places > 0 ? digits.slice(-places) : "";
  const frac = trimTrailing ? rawFrac.replace(/0+$/u, "") : rawFrac;
  const whole = places > 0 ? digits.slice(0, -places) : digits;
  return `${whole}${frac ? `.${frac}` : ""}${suffix}`;
}

export function formatMultiplierMetric(
  value: number,
  display: DisplayPreferences,
  options?: MultiplierMetricFormatOptions,
): string {
  if (!Number.isFinite(value)) return "—";
  const isHigh = display.precision === "high";
  const digits = isHigh
    ? (options?.highDigits ?? 4)
    : (options?.standardDigits ?? 2);
  const abs = Math.abs(value);
  let formatted = abs.toFixed(digits);
  if (!isHigh && options?.trimStandardTrailingZeros) {
    formatted = trimTrailingDecimalZeros(formatted);
  }
  const isZero = Number(formatted) === 0;
  const signPrefix = isZero
    ? ""
    : value < 0
      ? MINUS_SIGN
      : options?.signed && value > 0
        ? "+"
        : "";
  return `${signPrefix}${formatted}×`;
}

export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const rounded = Math.round(value);
  if (rounded === 0) return "0";
  const absText = Math.abs(rounded).toLocaleString("en-US");
  return rounded < 0 ? `${MINUS_SIGN}${absText}` : absText;
}

export interface DisplayFormatters {
  readonly display: DisplayPreferences;
  readonly formatPayout: (
    micros: bigint,
    options?: PayoutFormatOptions,
  ) => string;
  readonly formatPercentPoints: (
    pct: number,
    options?: PercentFormatOptions,
  ) => string;
  readonly formatRatioPercent: (
    ratio: number,
    options?: PercentFormatOptions,
  ) => string;
  readonly formatFractionPercent: (
    value: AllocationFraction | null,
    options?: FractionPercentFormatOptions,
  ) => string;
  readonly formatMultiplierMetric: (
    value: number,
    options?: MultiplierMetricFormatOptions,
  ) => string;
  readonly formatCount: (value: number) => string;
}

export function useDisplayFormatters(): DisplayFormatters {
  const unitMode = usePreference((p) => p.display.unitMode);
  const currency = usePreference((p) => p.display.currency);
  const baseStake = usePreference((p) => p.display.baseStake);
  const precision = usePreference((p) => p.display.precision);

  return useMemo(() => {
    const display: DisplayPreferences = {
      unitMode,
      currency,
      baseStake,
      precision,
    };
    return {
      display,
      formatPayout: (micros, options) => formatPayout(micros, display, options),
      formatPercentPoints: (pct, options) =>
        formatPercentPoints(pct, display, options),
      formatRatioPercent: (ratio, options) =>
        formatRatioPercent(ratio, display, options),
      formatFractionPercent: (value, options) =>
        formatFractionPercent(value, display, options),
      formatMultiplierMetric: (value, options) =>
        formatMultiplierMetric(value, display, options),
      formatCount,
    };
  }, [unitMode, currency, baseStake, precision]);
}
