import {
  WAGER_UNITS,
  formatSharePercent,
  type GridPosition,
  type Share,
  type VariableValue,
  type VerificationStageName,
} from "@emotiona/consumer";

/**
 * Upper bound on untrusted `.tar` archive drops before reading into browser memory.
 * Matches the sum of canonical archive entry caps (128 MiB events + 16 MiB pool + metadata).
 */
export const MAX_VERIFY_ARCHIVE_BYTES = 150 * 1024 * 1024;

export const STAGE_LABELS: Readonly<Record<VerificationStageName, string>> = {
  container: "USTAR Container",
  digests: "SHA-256 Digests",
  canonicalJson: "Canonical JSON",
  identities: "Cryptographic Identities",
  distributionMath: "Exact Rational Math",
  supplements: "Optional Supplements",
  eventLedger: "Event Ledger",
};

export const STAGE_ORDER: readonly VerificationStageName[] = [
  "container",
  "digests",
  "canonicalJson",
  "identities",
  "distributionMath",
  "supplements",
  "eventLedger",
];

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function formatWagerMultiplier(amount: bigint, decimals = 2): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const scale = 10n ** BigInt(decimals);
  const scaled = (abs * scale * 2n + WAGER_UNITS) / (WAGER_UNITS * 2n);
  const whole = scaled / scale;
  const frac = (scaled % scale).toString().padStart(decimals, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}×`;
}

export function formatNumberMultiplier(value: number, decimals = 2): string {
  return `${value.toFixed(decimals)}×`;
}

export function formatPercentNumber(value: number, decimals = 2): string {
  return `${(value * 100).toFixed(decimals)}%`;
}

export function formatSharePercentExact(share: Share, decimals = 4): string {
  return formatSharePercent(share, decimals);
}

export function formatShareFraction(share: Share, maxChars = 28): string {
  const full = `${share.numerator.toString()}/${share.denominator.toString()}`;
  if (full.length <= maxChars) return full;
  const numStr = share.numerator.toString();
  const denStr = share.denominator.toString();
  const shortNum =
    numStr.length > 10 ? `${numStr.slice(0, 6)}…${numStr.slice(-3)}` : numStr;
  const shortDen =
    denStr.length > 10 ? `${denStr.slice(0, 6)}…${denStr.slice(-3)}` : denStr;
  return `${shortNum}/${shortDen}`;
}

export function formatVariableValue(value: VariableValue): string {
  switch (value.type) {
    case "counter":
      return String(value.value);
    case "amount":
      return `${formatWagerMultiplier(value.value)} (${value.value.toString()})`;
    case "flag":
      return value.value ? "true" : "false";
    case "text":
      return value.value;
  }
}

export function formatPosition(position: GridPosition): string {
  return `(${position[0]}, ${position[1]})`;
}

export function symbolBadgeText(symbolId: string): string {
  const cleaned = symbolId.trim();
  if (cleaned.length <= 4) return cleaned.toUpperCase();
  const parts = cleaned.split(/[-_\s]+/u).filter(Boolean);
  if (parts.length >= 2) {
    return parts
      .slice(0, 3)
      .map((part) => part.charAt(0).toUpperCase())
      .join("");
  }
  return cleaned.slice(0, 4).toUpperCase();
}

export function symbolPaletteIndex(symbolId: string): number {
  let hash = 0;
  for (let i = 0; i < symbolId.length; i += 1) {
    hash = (hash * 31 + symbolId.charCodeAt(i)) >>> 0;
  }
  return hash % 8;
}
