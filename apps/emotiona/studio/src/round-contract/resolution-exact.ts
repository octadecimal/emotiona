import { requireValue } from "./resolution-json";

const MAX = (1n << 64n) - 1n;
const UNITS_PER_WAGER = 1_000_000n;

type Ratio = readonly [numerator: bigint, denominator: bigint];

export type Quantize = "exact" | "floor" | "half-up";

function gcd(left: bigint, right: bigint): bigint {
  while (right !== 0n) {
    [left, right] = [right, left % right];
  }
  return left;
}

function reduced(numerator: bigint, denominator: bigint): Ratio {
  requireValue(denominator !== 0n, "zero denominator");
  const common = gcd(numerator, denominator);
  numerator /= common;
  denominator /= common;
  requireValue(numerator <= MAX && denominator <= MAX, "ratio overflow");
  return [numerator, denominator];
}

function literal(text: string): Ratio {
  const match = /^(0|[1-9][0-9]{0,19})(?:([./])([0-9]{1,20}))?$/u.exec(text);
  const [whole, separator, tail] = match?.slice(1) ?? [];
  requireValue(whole !== undefined, "invalid exact literal");
  if (separator === "/") {
    requireValue(
      tail !== undefined && /^(0|[1-9][0-9]*)$/u.test(tail),
      "invalid exact literal",
    );
    const numerator = BigInt(whole);
    const denominator = BigInt(tail);
    requireValue(numerator <= MAX && denominator <= MAX, "ratio overflow");
    return reduced(numerator, denominator);
  }
  if (separator === ".") {
    requireValue(
      tail !== undefined && tail.length <= 19,
      "invalid exact literal",
    );
    const scale = 10n ** BigInt(tail.length);
    return reduced(BigInt(whole) * scale + BigInt(tail), scale);
  }
  return reduced(BigInt(whole), 1n);
}

function apply(
  [leftNumerator, leftDenominator]: Ratio,
  operator: "+" | "*" | "/",
  [rightNumerator, rightDenominator]: Ratio,
): Ratio {
  switch (operator) {
    case "+": {
      const shared = gcd(leftDenominator, rightDenominator);
      const leftScale = rightDenominator / shared;
      const rightScale = leftDenominator / shared;
      return reduced(
        leftNumerator * leftScale + rightNumerator * rightScale,
        leftDenominator * leftScale,
      );
    }
    case "*":
      return reduced(
        leftNumerator * rightNumerator,
        leftDenominator * rightDenominator,
      );
    case "/":
      return reduced(
        leftNumerator * rightDenominator,
        leftDenominator * rightNumerator,
      );
  }
}

export function awardUnits(
  tokens: readonly string[],
  policy: Quantize,
): string {
  const stack: Ratio[] = [];
  for (const token of tokens) {
    if (token === "+" || token === "*" || token === "/") {
      const right = stack.pop();
      const left = stack.pop();
      requireValue(left && right, "invalid award expression");
      stack.push(apply(left, token, right));
    } else {
      stack.push(literal(token));
    }
  }
  const [ratio] = stack;
  requireValue(stack.length === 1 && ratio, "invalid award expression");
  const [numerator, denominator] = ratio;
  const scaled = numerator * UNITS_PER_WAGER;
  const remainder = scaled % denominator;
  requireValue(
    policy !== "exact" || remainder === 0n,
    "award is off the v1 unit grid",
  );
  const roundUp = policy === "half-up" && remainder * 2n >= denominator;
  const units = scaled / denominator + (roundUp ? 1n : 0n);
  requireValue(units <= MAX, "award overflow");
  return units.toString();
}
