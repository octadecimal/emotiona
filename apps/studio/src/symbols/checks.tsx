import type { ReactNode, Ref } from "react";
import { count, percent, times } from "../overview/format";
import { ChecksLayout } from "../replay/checks";
import { bundleKind } from "../targets/service";
import type { SubmittedSymbolRun } from "./client";
import { parseFraction } from "./exact";

function ratio(value: string) {
  const { numerator, denominator } = parseFraction(value);
  return Number(numerator) / Number(denominator);
}

export function SymbolCheckResults({
  submitted,
  headingRef,
  onRecover,
  actions,
}: {
  submitted: SubmittedSymbolRun;
  headingRef?: Ref<HTMLHeadingElement>;
  onRecover?: ((field: "budget" | "poolSize") => void) | undefined;
  actions?: ReactNode;
}) {
  const { spec, run } = submitted;
  const { plan, retained, checks } = run;
  const planned = new Map(plan.quotas.map(({ key, count }) => [key, count]));
  const quotas = run.keys.map((key, index) => ({
    label: key.replace(/\/1$/u, "") + "×",
    quota: planned.get(key) ?? 0,
    actual: retained.counts[index]!,
    unseen: !planned.has(key),
  }));
  const matched = quotas.filter(({ actual, quota }) => actual === quota).length;
  const total = count(quotas.length);

  return (
    <ChecksLayout
      rows={[
        [
          "RTP",
          percent(
            retained.rtpPercent === null ? null : ratio(retained.rtpPercent),
          ),
          percent(spec.rtpMicros / 1_000_000),
          "±0.10 pp",
          checks.rtp,
        ],
        [
          "Hit rate",
          percent(
            retained.hitPercent === null ? null : ratio(retained.hitPercent),
          ),
          percent(spec.hitMicros / 1_000_000),
          "±0.10 pp",
          checks.hitRate,
        ],
        [
          "Volatility",
          times(
            retained.variance === null
              ? null
              : Math.sqrt(ratio(retained.variance)),
          ),
          times(Math.sqrt(ratio(plan.targetVariance))),
          "±0.05×",
          checks.volatility,
        ],
        [
          "Retained count",
          count(retained.count),
          count(spec.poolSize),
          "Exact",
          checks.poolSize,
        ],
        [
          "Return quotas",
          `${count(matched)} of ${total} matched`,
          `${total} of ${total} matched`,
          "Exact per return",
          checks.quotas,
        ],
      ]}
      quotas={quotas}
      quotaLabel="Exact return"
      quotaSummary="Exact return counts"
      passed={bundleKind(checks) === "pool"}
      missing={spec.poolSize - retained.count}
      budget={spec.budget}
      poolSize={spec.poolSize}
      method={
        plan.forecast.method === "exact"
          ? "Exact forecast"
          : `Estimated forecast · ${count(plan.forecast.sampleSize)} samples`
      }
      headingRef={headingRef}
      onRecover={onRecover}
      actions={actions}
    />
  );
}
