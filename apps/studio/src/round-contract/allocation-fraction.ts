export interface AllocationFraction {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export function fraction(
  numerator: bigint,
  denominator = 1n,
): AllocationFraction {
  if (numerator < 0n || denominator <= 0n) {
    throw new RangeError(
      "Expected a nonnegative fraction with a positive denominator.",
    );
  }
  let left = numerator;
  let right = denominator;
  while (right !== 0n) [left, right] = [right, left % right];
  return { numerator: numerator / left, denominator: denominator / left };
}

export function sum(
  a: AllocationFraction,
  b: AllocationFraction,
): AllocationFraction {
  return fraction(
    a.numerator * b.denominator + b.numerator * a.denominator,
    a.denominator * b.denominator,
  );
}

export function product(
  a: AllocationFraction,
  b: AllocationFraction,
): AllocationFraction {
  return fraction(a.numerator * b.numerator, a.denominator * b.denominator);
}

export function quotient(
  a: AllocationFraction,
  b: AllocationFraction,
): AllocationFraction {
  return fraction(a.numerator * b.denominator, a.denominator * b.numerator);
}

export function lessThan(
  a: AllocationFraction,
  b: AllocationFraction,
): boolean {
  return a.numerator * b.denominator < b.numerator * a.denominator;
}
