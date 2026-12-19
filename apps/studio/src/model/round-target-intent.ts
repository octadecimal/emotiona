import { fraction } from "../round-contract/allocation-fraction";
import { array, ensure, object } from "../round-contract/wire";
import { compositions } from "./round-partitions";
import type { RoundTargetConstraint } from "./round-partitions";

export interface TargetRequest {
  label: string;
  constraints: readonly RoundTargetConstraint[];
}

export const maxRoundTargets = 16;
const metrics = [
  "chance",
  "payout",
  "base",
  "bonus",
  "visits",
  "extensions",
  "secondMoment",
] as const;
const relations = ["=", ">=", "<="] as const;
const maxPayout = (1n << 64n) - 1n;

function payout(input: unknown) {
  ensure(
    typeof input === "bigint" && input >= 0n && input <= maxPayout,
    "Invalid round target payout.",
  );
  return input;
}

function scope(input: unknown): NonNullable<RoundTargetConstraint["scope"]> {
  ensure(
    typeof input === "object" &&
      input !== null &&
      !Array.isArray(input) &&
      Object.keys(input).every((key) =>
        ["lower", "upper", "composition", "pattern"].includes(key),
      ),
    "Invalid round target scope.",
  );
  const wire = input as Record<string, unknown>;
  const lower = wire.lower === undefined ? undefined : payout(wire.lower);
  const upper = wire.upper === undefined ? undefined : payout(wire.upper);
  ensure(
    lower === undefined || upper === undefined || lower <= upper,
    "Round target payout bounds are reversed.",
  );
  const composition = Object.keys(compositions).find(
    (key): key is keyof typeof compositions => key === wire.composition,
  );
  ensure(
    wire.composition === undefined || composition,
    "Invalid award composition.",
  );
  const { pattern } = wire;
  ensure(
    pattern === undefined ||
      (typeof pattern === "string" &&
        /^[0-9a-f]{64}$/u.test(pattern) &&
        lower !== undefined &&
        lower === upper &&
        composition !== undefined),
    "Invalid round target pattern.",
  );
  return {
    ...(lower === undefined ? {} : { lower }),
    ...(upper === undefined ? {} : { upper }),
    ...(composition === undefined ? {} : { composition }),
    ...(pattern === undefined ? {} : { pattern }),
  };
}

function constraint(input: unknown): RoundTargetConstraint {
  const hasScope =
    typeof input === "object" && input !== null && "scope" in input;
  const wire = object(
    input,
    hasScope ? "scope metric relation value" : "metric relation value",
  );
  const metric = metrics.find((value) => value === wire.metric);
  const relation = relations.find((value) => value === wire.relation);
  ensure(metric && relation, "Invalid round target metric or comparison.");
  const { numerator, denominator } = object(
    wire.value,
    "numerator denominator",
  );
  const bound = 10n ** 64n;
  ensure(
    typeof numerator === "bigint" &&
      numerator >= 0n &&
      numerator < bound &&
      typeof denominator === "bigint" &&
      denominator > 0n &&
      denominator < bound,
    "Invalid round target value.",
  );
  ensure(
    (metric !== "chance" && metric !== "visits") || numerator <= denominator,
    "Round chance must be at most 100%.",
  );
  return {
    ...(hasScope ? { scope: scope(wire.scope) } : {}),
    metric,
    relation,
    value: fraction(numerator, denominator),
  };
}

export function decodeRoundTargets(input: unknown): TargetRequest[] {
  if (input === undefined) return [];
  ensure(
    Array.isArray(input) && input.length <= maxRoundTargets,
    "Too many round targets.",
  );
  return array(input, (item) => {
    const { label, constraints } = object(item, "label constraints");
    ensure(
      typeof label === "string" && label.length > 0 && label.length <= 320,
      "Invalid round target label.",
    );
    ensure(
      Array.isArray(constraints) &&
        constraints.length >= 1 &&
        constraints.length <= 2,
      "A round target needs one or two constraints.",
    );
    return { label, constraints: array(constraints, constraint) };
  });
}
