import { ensure, index, object, version } from "./wire";

export const maximumReturnLabels = {
  "hard-stop": "Hard stop",
  "capped-continuation": "Capped continuation",
  "natural-limit": "Natural limit",
  "pool-exclusion": "Pool exclusion",
};

export type MaximumReturnKind = Exclude<
  keyof typeof maximumReturnLabels,
  "hard-stop"
>;

export interface MaximumReturnPolicy {
  readonly version: 1;
  readonly kind: MaximumReturnKind;
}

export const maximumReturnMathTag = "emotiona-maximum-return-math";

export function readMaximumReturnPolicy(
  input: unknown,
): MaximumReturnPolicy | undefined {
  if (input === undefined) return undefined;
  const { version: policyVersion, kind } = object(input, "version kind");
  ensure(
    kind === "capped-continuation" ||
      kind === "natural-limit" ||
      kind === "pool-exclusion",
    "unsupported maximum return policy",
  );
  return { version: version(policyVersion), kind };
}

export function readFrozenMaximumReturnPolicy(snapshot: unknown) {
  if (!Array.isArray(snapshot) || snapshot[0] !== maximumReturnMathTag)
    return undefined;
  ensure(snapshot.length === 3, "invalid maximum return math");
  const policy = readMaximumReturnPolicy(snapshot[2]);
  ensure(policy, "missing maximum return policy");
  return policy;
}

export function roundAward(value: unknown) {
  ensure(
    typeof value === "string" &&
      value.length <= 39 &&
      /^(0|[1-9][0-9]*)$/u.test(value),
    "invalid round award",
  );
  const units = BigInt(value);
  ensure(units < 1n << 128n, "invalid round award");
  return units;
}

export function readRoundMaximumReturn(input: unknown) {
  if (input === undefined) return undefined;
  const wire = object(input, "policy rawAward creditedAward poolEligible");
  const policy = readMaximumReturnPolicy(wire.policy);
  ensure(
    policy && typeof wire.poolEligible === "boolean",
    "invalid round maximum return",
  );
  return {
    policy,
    rawAward: roundAward(wire.rawAward),
    creditedAward: roundAward(wire.creditedAward),
    poolEligible: wire.poolEligible,
  };
}

export function readMaximumReturnStats(
  input: unknown,
  completed: number,
  cap: bigint,
) {
  if (input === undefined) return undefined;
  const wire = object(
    input,
    "policy atOrAboveLimit overLimit clipped excluded rawMaximum creditedMaximum",
  );
  const policy = readMaximumReturnPolicy(wire.policy);
  const atOrAboveLimit = index(wire.atOrAboveLimit);
  const overLimit = index(wire.overLimit);
  const clipped = index(wire.clipped);
  const excluded = index(wire.excluded);
  const rawMaximum =
    wire.rawMaximum === null ? null : roundAward(wire.rawMaximum);
  const creditedMaximum =
    wire.creditedMaximum === null ? null : roundAward(wire.creditedMaximum);
  const capped = policy?.kind === "capped-continuation";
  ensure(
    policy &&
      cap > 0n &&
      atOrAboveLimit <= completed &&
      overLimit <= atOrAboveLimit &&
      clipped === (capped ? overLimit : 0) &&
      excluded === (policy.kind === "pool-exclusion" ? overLimit : 0) &&
      (rawMaximum === null) === (completed === 0) &&
      creditedMaximum ===
        (capped && rawMaximum !== null && rawMaximum > cap
          ? cap
          : rawMaximum) &&
      atOrAboveLimit > 0 === (rawMaximum !== null && rawMaximum >= cap) &&
      overLimit > 0 === (rawMaximum !== null && rawMaximum > cap),
    "invalid maximum return statistics",
  );
  return {
    policy,
    atOrAboveLimit,
    overLimit,
    clipped,
    excluded,
    rawMaximum,
    creditedMaximum,
  };
}
