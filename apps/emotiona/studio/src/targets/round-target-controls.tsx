import { useState } from "react";
import type { FormEvent } from "react";
import {
  fraction,
  product,
  quotient,
  sum,
} from "../round-contract/allocation-fraction";
import {
  decimalInput,
  multiplier,
  rangeLabel,
} from "../model/live-mix-display";
import type { LinesAllocationLedger } from "../model/lines-allocation";
import { decodeRoundTargets } from "../model/round-target-intent";
import type { TargetRequest } from "../model/round-target-intent";
import { compositions } from "../model/round-partitions";
import type {
  partitionRounds,
  RoundTargetConstraint,
} from "../model/round-partitions";

type Scope = RoundTargetConstraint["scope"];
type Payouts = ReturnType<typeof partitionRounds>["payouts"];

const metrics = [
  ["chance", "Round chance (%)"],
  ["base", "Base RTP points"],
  ["bonus", "Free Spins RTP points"],
  ["visits", "Free Spins entry chance (%)"],
  ["extensions", "Extensions per paid round"],
  ["secondMoment", "Payout variance at fixed RTP"],
  ["bonusMean", "Free Spins mean at fixed entry chance"],
] as const;
const relations = ["=", ">=", "<="] as const;

function exactInput(text: string) {
  const ratio = /^(\d{1,16})\s*\/\s*([1-9]\d{0,15})$/u.exec(text.trim());
  return ratio
    ? fraction(BigInt(ratio[1] ?? "0"), BigInt(ratio[2] ?? "1"))
    : decimalInput(text);
}

function probability(text: string) {
  const value = exactInput(text);
  if (text.includes("/")) {
    if (value.numerator > value.denominator)
      throw new Error("Enter a round chance between 0 and 1.");
    return value;
  }
  if (value.numerator > 100n * value.denominator)
    throw new Error("Enter a round chance between 0% and 100%.");
  return quotient(value, fraction(100n));
}

function payoutScopes(payouts: Payouts, ledger?: LinesAllocationLedger) {
  const scopes: { label: string; scope: Scope }[] = [
    { label: "All paid rounds", scope: undefined },
  ];
  ledger?.ranges.forEach(({ remainder }, index) => {
    scopes.push({
      label: rangeLabel(ledger, index),
      scope: {
        lower: remainder.lower,
        upper: remainder.includesUpper ? remainder.upper : remainder.upper - 1n,
      },
    });
  });
  if (ledger) {
    const observed = new Set(payouts.map(({ amount }) => amount));
    for (const amount of [
      0n,
      ...ledger.ranges.flatMap(({ exacts }) =>
        exacts.map(({ payout }) => payout),
      ),
    ]) {
      if (!observed.has(amount))
        scopes.push({
          label: multiplier(amount) + " payout",
          scope: { lower: amount, upper: amount },
        });
    }
  }
  for (const { amount, compositions: groups } of payouts) {
    const label = multiplier(amount) + " payout";
    const scope = { lower: amount, upper: amount };
    scopes.push({ label, scope });
    for (const group of groups) {
      const labelPrefix = label + " · " + compositions[group.composition];
      const scoped = { ...scope, composition: group.composition };
      scopes.push({ label: labelPrefix, scope: scoped });
      group.patterns.forEach(({ pattern }, index) =>
        scopes.push({
          label:
            labelPrefix +
            " · Pattern " +
            (index + 1) +
            " (" +
            pattern.slice(0, 8) +
            ")",
          scope: { ...scoped, pattern },
        }),
      );
    }
  }
  return scopes;
}

export const rareVisitExample: TargetRequest = {
  label: "1/150 entry chance · 37.5× per visit · 1 extension per 150 rounds",
  constraints: [
    { metric: "visits", relation: "=", value: fraction(1n, 150n) },
    { metric: "bonus", relation: "=", value: fraction(1n, 4n) },
    { metric: "extensions", relation: "=", value: fraction(1n, 150n) },
  ],
};

export function RoundTargetControls({
  payouts,
  ledger,
  onAdd,
  disabled,
  featureName = "Free Spins",
}: {
  payouts: Payouts;
  ledger?: LinesAllocationLedger;
  onAdd: (request: TargetRequest) => void;
  disabled: boolean;
  featureName?: string;
}) {
  const scopes = payoutScopes(payouts, ledger);
  const [metric, setMetric] = useState<string>("chance");
  const [isTail, setIsTail] = useState(false);
  const [error, setError] = useState("");
  const paired = metric === "bonusMean" || metric === "secondMoment";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const read = (name: string) => {
      const field = fields.get(name);
      return typeof field === "string" ? field.trim() : "";
    };
    try {
      const type = metrics.find(([id]) => id === metric);
      const selected = isTail
        ? { label: "Tail", scope: undefined }
        : scopes[Number(read("scope"))];
      const relation = paired
        ? "="
        : relations.find((item) => item === read("relation"));
      if (!type || !selected || !relation)
        throw new Error("Choose a target and comparison.");
      const entered = read("value");
      const [kind, label] = type;
      const lower = isTail
        ? product(decimalInput(read("tail")), fraction(1_000_000n)).numerator
        : undefined;
      const scope = lower === undefined ? selected.scope : { lower };
      const scoped = scope ? { scope } : {};
      const constraints: RoundTargetConstraint[] = [];
      if (kind === "bonusMean") {
        const visits = probability(read("fixed"));
        if (visits.numerator === 0n)
          throw new Error("A mean per visit requires positive entry chance.");
        constraints.push({
          ...scoped,
          metric: "visits",
          relation,
          value: visits,
        });
        constraints.push({
          ...scoped,
          metric: "bonus",
          relation,
          value: product(visits, exactInput(entered)),
        });
      } else if (kind === "secondMoment") {
        if (scope)
          throw new Error("A variance target applies to all paid rounds.");
        const mean = quotient(exactInput(read("fixed")), fraction(100n));
        constraints.push({
          ...scoped,
          metric: "payout",
          relation,
          value: mean,
        });
        constraints.push({
          ...scoped,
          metric: kind,
          relation,
          value: sum(exactInput(entered), product(mean, mean)),
        });
      } else {
        const value =
          kind === "chance" || kind === "visits"
            ? probability(entered)
            : kind === "base" || kind === "bonus"
              ? quotient(exactInput(entered), fraction(100n))
              : exactInput(entered);
        constraints.push({ ...scoped, metric: kind, relation, value });
      }
      const scopeLabel =
        lower !== undefined ? multiplier(lower) + " or more" : selected.label;
      const [request] = decodeRoundTargets([
        {
          label: [
            scopeLabel,
            label.replaceAll("Free Spins", featureName),
            relation,
            entered,
            ...(paired ? ["at " + read("fixed")] : []),
          ].join(" · "),
          constraints,
        },
      ]);
      if (request) onAdd(request);
      setError("");
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "Enter a valid target.",
      );
    }
  }

  return (
    <form onSubmit={submit} className="studio-round-form">
      <label>
        Target scope
        <select
          name="scope"
          onChange={({ currentTarget }) =>
            setIsTail(currentTarget.value === "tail")
          }
        >
          {scopes.map(({ label }, index) => (
            <option key={index} value={index}>
              {label.replaceAll("Free Spins", featureName)}
            </option>
          ))}
          <option value="tail">At or above a payout (tail)</option>
        </select>
      </label>
      {isTail && (
        <label>
          At least (× wager)
          <input name="tail" required inputMode="decimal" />
        </label>
      )}
      <label>
        Target metric
        <select
          value={metric}
          onChange={({ currentTarget }) => setMetric(currentTarget.value)}
        >
          {metrics.map(([value, label]) => (
            <option key={value} value={value}>
              {label.replaceAll("Free Spins", featureName)}
            </option>
          ))}
        </select>
      </label>
      {!paired && (
        <label>
          Comparison
          <select name="relation">
            <option value="=">Exactly</option>
            <option value=">=">At least</option>
            <option value="<=">At most</option>
          </select>
        </label>
      )}
      {paired && (
        <label>
          {metric === "bonusMean" ? "Fixed entry chance" : "Fixed RTP (points)"}
          <input name="fixed" key={metric} required />
        </label>
      )}
      <label>
        Target value
        <input name="value" required />
      </label>
      <p>
        For chances, enter a percentage or a fraction of paid rounds such as
        1/150. Variance uses wager² and {featureName} mean uses × wager.
      </p>
      <div className="studio-preview-actions">
        <button disabled={disabled}>
          {ledger ? "Apply target to planned mix" : "Add target"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
