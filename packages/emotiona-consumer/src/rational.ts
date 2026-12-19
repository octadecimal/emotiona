/**
 * Exact nonnegative reduced BigInt rational arithmetic matching
 * `crates/emotiona-contract/src/feasibility/exact.rs::Share`.
 */

export interface Share {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export const ZERO_SHARE: Share = Object.freeze({
  numerator: 0n,
  denominator: 1n,
});

export const ONE_SHARE: Share = Object.freeze({
  numerator: 1n,
  denominator: 1n,
});

export const WAGER_UNITS = 1_000_000n;
export const MAX_WAGER_COST = 10_000_000_000n;
export const ARCHIVE_SHARE_MAX_DIGITS = 5000;
export const DEFAULT_SHARE_MAX_DIGITS = 4096;

const CANONICAL_DECIMAL_RE = /^(?:0|[1-9][0-9]*)$/;

export function isCanonicalDecimal(value: string, maxDigits?: number): boolean {
  if (
    value.length === 0 ||
    (maxDigits !== undefined && value.length > maxDigits)
  ) {
    return false;
  }
  return CANONICAL_DECIMAL_RE.test(value);
}

export function gcd(a: bigint, b: bigint): bigint {
  let left = a < 0n ? -a : a;
  let right = b < 0n ? -b : b;
  while (right !== 0n) {
    const next = left % right;
    left = right;
    right = next;
  }
  return left;
}

export function lcm(a: bigint, b: bigint): bigint {
  if (a === 0n || b === 0n) {
    return 0n;
  }
  const absA = a < 0n ? -a : a;
  const absB = b < 0n ? -b : b;
  return (absA / gcd(absA, absB)) * absB;
}

export function makeShare(
  numerator: bigint | number,
  denominator: bigint | number,
): Share {
  const num =
    typeof numerator === "bigint" ? numerator : BigInt(Math.trunc(numerator));
  const den =
    typeof denominator === "bigint"
      ? denominator
      : BigInt(Math.trunc(denominator));
  if (typeof numerator === "number" && !Number.isInteger(numerator)) {
    throw new RangeError("Share numerator must be an integer");
  }
  if (typeof denominator === "number" && !Number.isInteger(denominator)) {
    throw new RangeError("Share denominator must be an integer");
  }
  if (num < 0n) {
    throw new RangeError("Share numerator must be nonnegative");
  }
  if (den <= 0n) {
    throw new RangeError("Share denominator must be positive");
  }
  if (num === 0n) {
    return ZERO_SHARE;
  }
  const divisor = gcd(num, den);
  return {
    numerator: num / divisor,
    denominator: den / divisor,
  };
}

/**
 * Strictly parse and validate a canonical wire Share object `{ numerator, denominator }`.
 * Archive records must already be canonical decimal strings in lowest terms (`gcd === 1n`).
 */
export function parseShare(
  raw: unknown,
  maxDigits: number = ARCHIVE_SHARE_MAX_DIGITS,
): Share {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Expected Share object");
  }
  const record = raw as Record<string, unknown>;
  const keys = Object.keys(record);
  if (
    keys.length !== 2 ||
    !Object.hasOwn(record, "numerator") ||
    !Object.hasOwn(record, "denominator")
  ) {
    throw new Error(
      "Share object must have exact numerator and denominator fields",
    );
  }
  const rawNum = record["numerator"];
  const rawDen = record["denominator"];
  if (typeof rawNum !== "string" || typeof rawDen !== "string") {
    throw new Error("Share numerator and denominator must be decimal strings");
  }
  if (!isCanonicalDecimal(rawNum, maxDigits)) {
    throw new Error("Invalid Share numerator");
  }
  if (!isCanonicalDecimal(rawDen, maxDigits)) {
    throw new Error("Invalid Share denominator");
  }
  const numerator = BigInt(rawNum);
  const denominator = BigInt(rawDen);
  if (denominator <= 0n) {
    throw new Error("Share denominator must be positive");
  }
  if (numerator === 0n) {
    if (denominator !== 1n) {
      throw new Error("Noncanonical zero Share (denominator must be 1)");
    }
    return ZERO_SHARE;
  }
  if (gcd(numerator, denominator) !== 1n) {
    throw new Error("Noncanonical Share (not reduced to lowest terms)");
  }
  return { numerator, denominator };
}

export function isZeroShare(share: Share): boolean {
  return share.numerator === 0n;
}

export function shareEquals(left: Share, right: Share): boolean {
  return (
    left.numerator === right.numerator && left.denominator === right.denominator
  );
}

export function compareShare(left: Share, right: Share): -1 | 0 | 1 {
  const lhs = left.numerator * right.denominator;
  const rhs = right.numerator * left.denominator;
  if (lhs < rhs) {
    return -1;
  }
  if (lhs > rhs) {
    return 1;
  }
  return 0;
}

export function addShare(left: Share, right: Share): Share {
  if (left.numerator === 0n) {
    return right;
  }
  if (right.numerator === 0n) {
    return left;
  }
  const common = gcd(left.denominator, right.denominator);
  const leftScale = right.denominator / common;
  const rightScale = left.denominator / common;
  return makeShare(
    left.numerator * leftScale + right.numerator * rightScale,
    left.denominator * leftScale,
  );
}

export function subShare(left: Share, right: Share): Share {
  const common = gcd(left.denominator, right.denominator);
  const leftScale = right.denominator / common;
  const rightScale = left.denominator / common;
  const diff = left.numerator * leftScale - right.numerator * rightScale;
  if (diff < 0n) {
    throw new RangeError("Share subtraction underflow");
  }
  return makeShare(diff, left.denominator * leftScale);
}

export function mulShare(left: Share, right: Share): Share {
  if (left.numerator === 0n || right.numerator === 0n) {
    return ZERO_SHARE;
  }
  const g1 = gcd(left.numerator, right.denominator);
  const g2 = gcd(right.numerator, left.denominator);
  return {
    numerator: (left.numerator / g1) * (right.numerator / g2),
    denominator: (left.denominator / g2) * (right.denominator / g1),
  };
}

export function divShare(left: Share, right: Share): Share {
  if (right.numerator === 0n) {
    throw new RangeError("Share division by zero");
  }
  return mulShare(left, {
    numerator: right.denominator,
    denominator: right.numerator,
  });
}

export function wagerShare(amount: bigint): Share {
  return makeShare(amount, WAGER_UNITS);
}

export function wagerRatio(payout: bigint, wager: bigint): Share {
  return makeShare(payout, wager);
}

export function bitLength(value: bigint): number {
  if (value < 0n) {
    throw new RangeError("bitLength requires a nonnegative bigint");
  }
  if (value === 0n) {
    return 0;
  }
  return value.toString(2).length;
}

/**
 * Convert an arbitrarily large exact Share to IEEE-754 double precision without overflowing BigInt -> Number.
 */
export function shareToNumber(share: Share): number {
  if (share.numerator === 0n) {
    return 0;
  }
  const numBits = bitLength(share.numerator);
  const denBits = bitLength(share.denominator);
  const maxBits = Math.max(numBits, denBits);
  if (maxBits <= 900) {
    return Number(share.numerator) / Number(share.denominator);
  }
  // Normalize quotient to ~64 bits so Number(scaled) never overflows or loses precision.
  const expDiff = numBits - denBits;
  const shift = 64 - expDiff;
  const exp = -shift; // expDiff - 64
  if (exp < -1140) {
    return 0;
  }
  if (exp > 1023) {
    return Number.POSITIVE_INFINITY;
  }
  const scaled =
    shift >= 0
      ? (share.numerator << BigInt(shift)) / share.denominator
      : share.numerator / (share.denominator << BigInt(-shift));
  if (exp < -1022) {
    return Number(scaled) * Math.pow(2, exp + 1022) * Math.pow(2, -1022);
  }
  return Number(scaled) * Math.pow(2, exp);
}

/**
 * Format an exact Share as a percentage string with exact half-up BigInt rounding.
 */
export function formatSharePercent(share: Share, decimals = 2): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new RangeError("decimals must be an integer between 0 and 18");
  }
  const scale = 10n ** BigInt(decimals + 2);
  const scaledNumerator = share.numerator * scale;
  const quotient = scaledNumerator / share.denominator;
  const remainder = scaledNumerator % share.denominator;
  const rounded =
    remainder * 2n >= share.denominator ? quotient + 1n : quotient;
  if (decimals === 0) {
    return `${rounded.toString()}%`;
  }
  const factor = 10n ** BigInt(decimals);
  const whole = rounded / factor;
  const frac = (rounded % factor).toString().padStart(decimals, "0");
  return `${whole.toString()}.${frac}%`;
}
