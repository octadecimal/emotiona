import { useId, useMemo, useState } from "react";
import { useStudioValue } from "../studio-preview/draft";
import { linesAuthoringJson } from "../studio-preview/lines-draft";
import type { LinesDraft } from "../studio-preview/lines-draft";
import type { EditorProps } from "../studio-preview/registry";
import { sum } from "./allocation-fraction";
import { LinesFeasibility } from "./feasibility-check";
import { feasibilityPlan } from "./feasibility-client";
import { buildAllocationLedger } from "./lines-allocation";
import type {
  AllocationFraction,
  LinesAllocationLedger,
} from "./lines-allocation";
import { mixHitRate, sameValue } from "./live-mix";
import { MaximumReturnControl } from "./maximum-return-control";
import { RoundPartitionView } from "./round-partition-view";
import type { TargetRequest } from "./round-target-intent";
import { one, zero } from "./live-mix-starter";
import {
  decimalText,
  multiplier,
  percent,
  rangeColor,
  rangeLabel,
  selectedTarget,
  targetSelection,
} from "./live-mix-display";
import "./live-mix.css";

type Bucket = LinesAllocationLedger["zero"];
type Prior = Pick<Bucket, "probability" | "contribution">;

function changed(before: Prior | undefined, after: Prior) {
  if (!before) return true;
  return (
    !sameValue(before.probability, after.probability) ||
    (before.contribution && after.contribution
      ? !sameValue(before.contribution, after.contribution)
      : before.contribution !== after.contribution)
  );
}

function describe(
  bucket: Prior & { minima: Bucket["minima"] },
  locked: boolean,
  moved: boolean,
) {
  const seeds = bucket.minima.distinctSeeds;
  return [
    percent(bucket.probability) + " chance",
    decimalText(bucket.contribution, 100n) + " RTP points",
    seeds === undefined ? "" : seeds.toLocaleString() + " minimum seeds",
    locked ? "Locked" : "",
    moved ? "Changed in this edit" : "",
  ]
    .filter(Boolean)
    .join(". ");
}

function MixBar({
  label,
  ledger,
  quantity,
}: {
  label: string;
  ledger: LinesAllocationLedger;
  quantity: "probability" | "contribution";
}) {
  const total = quantity === "probability" ? one : ledger.contribution;
  return (
    <div className="studio-mix-bar">
      <div>
        <span>{label}</span>
        <strong>{percent(total)}</strong>
      </div>
      <ul aria-label={label}>
        {[ledger.zero, ...ledger.ranges].map((bucket, index) => {
          const value = bucket[quantity];
          if (!value?.numerator) return null;
          const name = rangeLabel(ledger, index - 1);
          const description = name + " · " + percent(value);
          const millionths = (value.numerator * 1_000_000n) / value.denominator;
          return (
            <li
              key={name}
              title={description}
              aria-label={description}
              style={{
                flexGrow: Number(millionths) / 1_000_000,
                backgroundColor: rangeColor(index - 1),
              }}
            />
          );
        })}
      </ul>
    </div>
  );
}

function MetricValues({
  probability,
  contribution,
  seeds,
  moved,
  seedsChanged,
}: {
  probability: AllocationFraction;
  contribution: AllocationFraction | null;
  seeds: number | undefined;
  moved: boolean;
  seedsChanged?: boolean;
}) {
  return (
    <>
      <span className={moved ? "studio-mix-moved" : undefined}>
        {percent(probability)}
      </span>
      <span className={moved ? "studio-mix-moved" : undefined}>
        {decimalText(contribution, 100n)}
      </span>
      <span className={seedsChanged ? "studio-mix-moved" : undefined}>
        {seeds?.toLocaleString() ?? "—"}
      </span>
    </>
  );
}

export function LiveMix({
  draft,
  inspect,
  available,
  openStage,
}: EditorProps<LinesDraft>) {
  const revision = useStudioValue(draft.revision);
  const selection = selectedTarget(useStudioValue(draft.selection));
  const ledger = useMemo(
    () => buildAllocationLedger(revision.value.targets),
    [revision.value.targets],
  );
  const before = useMemo(
    () => buildAllocationLedger(revision.before.targets),
    [revision.before.targets],
  );
  const [open, setOpen] = useState<number | null>(1);
  const authoring = useMemo(
    () => linesAuthoringJson(revision.value),
    [revision.value],
  );
  const title = useId();
  const seedTotal = [ledger.zero, ...ledger.ranges].reduce(
    (total, bucket) => total + (bucket.minima.distinctSeeds ?? 0),
    0,
  );
  const probability = [ledger.zero, ...ledger.ranges].reduce(
    (total, bucket) => sum(total, bucket.probability),
    zero,
  );
  function changeRoundTargets(requests: readonly TargetRequest[]) {
    draft.edit("Edit complete-round targets", (value) => {
      const { roundTargets: previous, ...targets } = value.targets;
      if (!previous?.length && requests.length === 0) return value;
      return {
        ...value,
        targets: requests.length
          ? { ...targets, roundTargets: requests }
          : targets,
      };
    });
  }
  return (
    <div className="studio-mix">
      <MaximumReturnControl draft={draft} />
      <dl className="studio-mix-kpis" aria-label="Planned totals">
        <div>
          <dt>Planned RTP</dt>
          <dd>{percent(ledger.contribution)}</dd>
        </div>
        <div>
          <dt>Hit share</dt>
          <dd>{percent(mixHitRate(ledger))}</dd>
        </div>
        <div>
          <dt>Minimum seeds</dt>
          <dd>{seedTotal.toLocaleString()}</dd>
        </div>
      </dl>
      <section
        className="studio-preview-card studio-mix-card"
        aria-labelledby={title}
      >
        <h2 id={title}>Planned payout mix</h2>
        <MixBar
          label="Round probability"
          ledger={ledger}
          quantity="probability"
        />
        <MixBar
          label="RTP contribution"
          ledger={ledger}
          quantity="contribution"
        />
        <div className="studio-mix-row studio-mix-labels" aria-hidden="true">
          <span>Total payout</span>
          <span>Chance</span>
          <span>RTP pts</span>
          <span>Seeds</span>
        </div>
        {[ledger.zero, ...ledger.ranges].map((bucket, position) => {
          const range = position - 1;
          const label = rangeLabel(ledger, range);
          const definition =
            range < 0
              ? revision.value.targets.zero
              : revision.value.targets.ranges[range];
          const prior = range < 0 ? before.zero : before.ranges[range];
          const moved = changed(prior, bucket);
          const seedsChanged =
            (prior?.minima.distinctSeeds ?? 0) !==
            (bucket.minima.distinctSeeds ?? 0);
          const locked = definition?.share.kind === "locked";
          const children = "exacts" in bucket ? bucket.exacts : [];
          const expanded = open === range;
          return (
            <div key={label}>
              <button
                type="button"
                className="studio-mix-row"
                aria-label={label}
                aria-description={describe(
                  bucket,
                  locked,
                  moved || seedsChanged,
                )}
                aria-expanded={range < 0 ? undefined : expanded}
                aria-current={
                  selection?.range === range && selection.payout === undefined
                    ? "true"
                    : undefined
                }
                onClick={() => {
                  if (range >= 0)
                    setOpen(
                      expanded &&
                        selection?.range === range &&
                        selection.payout === undefined
                        ? null
                        : range,
                    );
                  inspect(targetSelection({ range }));
                }}
              >
                <span>
                  <i style={{ backgroundColor: rangeColor(range) }} />
                  {range >= 0 && (
                    <b aria-hidden="true">{expanded ? "−" : "+"}</b>
                  )}
                  {label}
                  {locked && <small title="Chance locked">◆</small>}
                </span>
                <MetricValues
                  {...bucket}
                  seeds={bucket.minima.distinctSeeds}
                  moved={moved}
                  seedsChanged={seedsChanged}
                />
              </button>
              {expanded &&
                children.map((leaf) => {
                  const childLabel = multiplier(leaf.payout);
                  const priorLeaf = before.ranges[range]?.exacts.find(
                    (item) => item.payout === leaf.payout,
                  );
                  const locked =
                    revision.value.targets.ranges[range]?.exacts.find(
                      (item) => item.payout === leaf.payout,
                    )?.share.kind === "locked";
                  const moved = changed(priorLeaf, leaf);
                  return (
                    <button
                      type="button"
                      className="studio-mix-row studio-mix-exact"
                      key={String(leaf.payout)}
                      aria-label={childLabel + " payout"}
                      aria-description={describe(leaf, locked, moved)}
                      aria-current={
                        selection?.range === range &&
                        selection.payout === leaf.payout
                          ? "true"
                          : undefined
                      }
                      onClick={() =>
                        inspect(targetSelection({ range, payout: leaf.payout }))
                      }
                    >
                      <span>
                        <b aria-hidden="true">↳</b>
                        {childLabel}
                        {locked && (
                          <small title="Conditional chance locked">◆</small>
                        )}
                      </span>
                      <MetricValues
                        {...leaf}
                        seeds={leaf.minima.distinctSeeds}
                        moved={moved}
                      />
                    </button>
                  );
                })}
            </div>
          );
        })}
        <div className="studio-mix-totals">
          <span>◆ Locked · Rounded display</span>
          <strong>{percent(probability)} allocated</strong>
        </div>
      </section>
      <LinesFeasibility
        authoring={authoring}
        independent={revision.value.source === "independent"}
        ledger={ledger}
        payoutOnly={Boolean(revision.value.targets.roundTargets?.length)}
      />
      <RoundPartitionView
        authoring={authoring}
        applied={{
          ledger,
          requests: revision.value.targets.roundTargets ?? [],
          change: changeRoundTargets,
        }}
        revisionKey={authoring + JSON.stringify(feasibilityPlan(ledger))}
      />
      {(available.includes("optimize") || available.includes("generate")) && (
        <div className="studio-preview-actions studio-preview-next">
          {available.includes("optimize") && (
            <button type="button" onClick={() => openStage("optimize")}>
              Open Optimize
            </button>
          )}
          {available.includes("generate") && (
            <button
              type="button"
              className="studio-preview-primary"
              onClick={() => openStage("generate")}
            >
              Continue to Generate
            </button>
          )}
        </div>
      )}
    </div>
  );
}
