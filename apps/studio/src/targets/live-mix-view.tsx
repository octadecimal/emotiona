import { useId, useMemo, useState } from "react";
import { usePreference } from "../preferences/store";
import { useStudioValue } from "../model/draft";
import { useStageInspector } from "../stage-kit/inspector-slot";
import { linesAuthoringJson } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import type { EditorProps } from "../model/registry";
import { formatWagerMultiple } from "../model/wager-modes";
import {
  resolveActiveTargets,
  withActiveTargets,
} from "../model/active-targets";
import {
  sum,
  type AllocationFraction,
} from "../round-contract/allocation-fraction";
import { LinesFeasibility } from "./feasibility-check";
import { feasibilityPlan } from "../runs/feasibility-client";
import { GameSynthesisPanel } from "./game-synthesis-panel";
import { buildAllocationLedger } from "../model/lines-allocation";
import type { LinesAllocationLedger } from "../model/lines-allocation";
import { mixHitRate, sameValue } from "../model/live-mix";
import { MaximumReturnControl } from "./maximum-return-control";
import { RoundPartitionView } from "./round-partition-view";
import type { TargetRequest } from "../model/round-target-intent";
import { VolatilityProfileBar } from "./volatility-profile-bar";
import { one, zero } from "../model/live-mix-starter";
import {
  decimalText,
  displayRangeLabel,
  featureContributionSummary,
  mixDisplay,
  rangeColor,
  selectedTarget,
  targetSelection,
  targetView,
} from "../model/live-mix-display";
import "./live-mix.css";

type Bucket = LinesAllocationLedger["zero"];

function useMixDisplay() {
  const unitMode = usePreference((p) => p.display.unitMode);
  const currency = usePreference((p) => p.display.currency);
  const baseStake = usePreference((p) => p.display.baseStake);
  const precision = usePreference((p) => p.display.precision);
  return useMemo(
    () => mixDisplay({ unitMode, currency, baseStake, precision }),
    [baseStake, currency, precision, unitMode],
  );
}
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

function chanceChanged(before: Prior | undefined, after: Prior) {
  if (!before) return true;
  return !sameValue(before.probability, after.probability);
}

function fractionRatioPercent(
  part: AllocationFraction | null,
  whole: AllocationFraction | null,
) {
  if (!part || !whole || whole.numerator <= 0n) return 0;
  const scaled =
    (part.numerator * whole.denominator * 10_000n) /
    (part.denominator * whole.numerator);
  return Math.max(0, Math.min(100, Number(scaled) / 100));
}

function describe(
  percent: (value: AllocationFraction | null) => string,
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
  const { percent, multiplier } = useMixDisplay();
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
          const name = displayRangeLabel(ledger, index - 1, multiplier);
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
  chanceMoved,
  seedsChanged,
}: {
  probability: AllocationFraction;
  contribution: AllocationFraction | null;
  seeds: number | undefined;
  chanceMoved: boolean;
  seedsChanged?: boolean;
}) {
  const { percent } = useMixDisplay();
  return (
    <>
      <span className={chanceMoved ? "studio-mix-moved" : undefined}>
        {percent(probability)}
      </span>
      <span>{decimalText(contribution, 100n)}</span>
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
  openPlaytest,
  shellSections,
}: EditorProps<LinesDraft>) {
  const { percent, multiplier } = useMixDisplay();
  const revision = useStudioValue(draft.revision);
  const history = useStudioValue(draft.history);
  const pending = useStudioValue(draft.pending);
  const viewSignal = targetView(draft);
  const view = useStudioValue(viewSignal);
  const { openInspector } = useStageInspector();
  const selection = selectedTarget(useStudioValue(draft.selection));
  const activeTarget = useMemo(
    () => resolveActiveTargets(revision.value),
    [revision.value],
  );
  const beforeTarget = useMemo(
    () => resolveActiveTargets(revision.before),
    [revision.before],
  );
  const ledger = useMemo(
    () => buildAllocationLedger(activeTarget.mix, activeTarget.wager),
    [activeTarget],
  );
  const before = useMemo(
    () => buildAllocationLedger(beforeTarget.mix, beforeTarget.wager),
    [beforeTarget],
  );
  const [open, setOpen] = useState<number | null>(1);
  const authoring = useMemo(
    () => linesAuthoringJson(revision.value),
    [revision.value],
  );
  const title = useId();
  const featuresTitle = useId();
  const seedTotal = [ledger.zero, ...ledger.ranges].reduce(
    (total, bucket) => total + (bucket.minima.distinctSeeds ?? 0),
    0,
  );
  const probability = [ledger.zero, ...ledger.ranges].reduce(
    (total, bucket) => sum(total, bucket.probability),
    zero,
  );
  const canUndo = history.position > 0;
  const pendingTargets = pending && draft.pendingEditor() === "targets";
  const balanced =
    !pendingTargets &&
    ledger.unresolved.numerator === 0n &&
    Boolean(ledger.contribution);
  const defaultRange =
    ledger.ranges.length > 1 ? 1 : ledger.ranges.length > 0 ? 0 : -1;
  const activeRange = selection ? selection.range : defaultRange;
  const features = useMemo(
    () => featureContributionSummary(activeTarget.mix, ledger.contribution),
    [activeTarget.mix, ledger.contribution],
  );
  const freePct = fractionRatioPercent(features.freeSpins, ledger.contribution);
  const basePct = fractionRatioPercent(features.base, ledger.contribution);
  const freeSymbolName = revision.value.freeSpins
    ? (revision.value.symbols.find(
        (s) => s.id === revision.value.freeSpins?.symbolId,
      )?.name ?? revision.value.freeSpins.symbolId)
    : undefined;

  function changeRoundTargets(requests: readonly TargetRequest[]) {
    draft.edit("Edit complete-round targets", (value) => {
      const currentMix = resolveActiveTargets(value).mix;
      const { roundTargets: previous, ...targets } = currentMix;
      if (!previous?.length && requests.length === 0) return value;
      return withActiveTargets(
        value,
        requests.length ? { ...targets, roundTargets: requests } : targets,
      );
    });
  }
  return (
    <div className="studio-mix">
      {activeTarget.active && (
        <div
          className={`studio-mix-feedback${activeTarget.capWarning ? " bad" : ""}`}
          role={activeTarget.capWarning ? "alert" : "status"}
        >
          <strong>
            {activeTarget.active.label} ·{" "}
            {formatWagerMultiple(activeTarget.wager)}
          </strong>{" "}
          —{" "}
          {activeTarget.capWarning
            ? activeTarget.capWarning
            : activeTarget.isDefaulted
              ? "Using cost-scaled default targets for this wager mode. Edits save independently from Base (1×); payout brackets stay in 1× base multiples while RTP divides by wager cost."
              : "Editing dedicated targets for this wager mode. Payout brackets stay in 1× base multiples while RTP divides by wager cost."}
        </div>
      )}
      {!shellSections && (
        <div
          className="studio-preview-actions studio-preview-ghost studio-mix-tabs"
          role="group"
          aria-label="Target views"
        >
          <button
            type="button"
            aria-pressed={view === "mix"}
            disabled={pending}
            onClick={() => viewSignal.set("mix")}
          >
            Payout mix
          </button>
          <button
            type="button"
            data-tour="targets-feature-tab"
            aria-pressed={view === "features"}
            disabled={pending}
            onClick={() => viewSignal.set("features")}
          >
            Feature contributions
          </button>
        </div>
      )}
      {view === "features" ? (
        <>
          <dl
            className="studio-mix-kpis"
            aria-label="Feature contribution totals"
          >
            <div>
              <dt>Overall RTP</dt>
              <dd>{percent(ledger.contribution)}</dd>
            </div>
            <div>
              <dt>Free spins</dt>
              <dd>{percent(features.freeSpins)}</dd>
            </div>
            <div>
              <dt>Base game</dt>
              <dd>{percent(features.base)}</dd>
            </div>
          </dl>
          <section
            className="studio-preview-card studio-mix-card"
            data-tour="targets-features-card"
            aria-labelledby={featuresTitle}
          >
            <div className="studio-mix-card-head">
              <h2 id={featuresTitle}>Feature contributions</h2>
              {canUndo && (
                <div className="studio-mix-card-tools">
                  <button
                    type="button"
                    className="studio-preview-outline"
                    aria-label="Undo target edit"
                    disabled={pending}
                    onClick={draft.undo}
                  >
                    <span aria-hidden="true">↶ </span>Undo
                  </button>
                </div>
              )}
            </div>
            <p className="studio-mix-subtitle">
              Award each return to the mode that earned it.
            </p>
            <div className="studio-mix-table">
              <button
                type="button"
                className="studio-mix-fbox"
                onClick={() => openInspector()}
              >
                <span className="studio-mix-fbox-row">
                  <span>Base game</span>
                  <strong>{percent(features.base)}</strong>
                </span>
                <span className="studio-mix-mini" aria-hidden="true">
                  <i
                    style={{
                      width: `${basePct}%`,
                      backgroundColor: "var(--color-bucket-0)",
                    }}
                  />
                </span>
                <small>Residual after features</small>
              </button>
              <button
                type="button"
                className="studio-mix-fbox"
                onClick={() => openInspector()}
              >
                <span className="studio-mix-fbox-row">
                  <span>Free spins</span>
                  <strong>{percent(features.freeSpins)}</strong>
                </span>
                <span className="studio-mix-mini" aria-hidden="true">
                  <i
                    style={{
                      width: `${freePct}%`,
                      backgroundColor: "var(--color-bucket-5)",
                    }}
                  />
                </span>
                <small>
                  {features.targeted
                    ? `${
                        features.frequency
                          ? `1 in ${Number(features.frequency.toFixed(2))} rounds`
                          : "Targeted"
                      } · ${
                        features.meanAward
                          ? `${decimalText(features.meanAward)}× average`
                          : `${percent(features.freeSpins)} RTP`
                      }`
                    : revision.value.freeSpins
                      ? `${revision.value.freeSpins.entryThreshold}+ ${freeSymbolName ?? "trigger"} · set a round target in the inspector`
                      : "No round target set · plan in the inspector or Game → Features"}
                </small>
              </button>
            </div>
            <div className="studio-mix-feedback">
              Each feature includes its own retriggers. The base game absorbs
              changes.
            </div>
          </section>
        </>
      ) : (
        <>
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
          <VolatilityProfileBar
            draft={draft}
            ledger={ledger}
            pending={pending}
          />
          <section
            className="studio-preview-card studio-mix-card"
            data-tour="targets-mix"
            aria-labelledby={title}
          >
            <div className="studio-mix-card-head">
              <h2 id={title}>Planned payout mix</h2>
              <div className="studio-mix-card-tools">
                <small>Whole round</small>
                {canUndo && (
                  <button
                    type="button"
                    className="studio-preview-outline"
                    aria-label="Undo target edit"
                    disabled={pending}
                    onClick={draft.undo}
                  >
                    <span aria-hidden="true">↶ </span>Undo
                  </button>
                )}
              </div>
            </div>
            <div className="studio-mix-bars">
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
            </div>
            <div className="studio-mix-table" data-tour="targets-table">
              <div
                className="studio-mix-row studio-mix-labels"
                aria-hidden="true"
              >
                <span>Total payout</span>
                <span>Chance</span>
                <span>RTP</span>
                <span>Seeds</span>
              </div>
              {[ledger.zero, ...ledger.ranges].map((bucket, position) => {
                const range = position - 1;
                const label = displayRangeLabel(ledger, range, multiplier);
                const definition =
                  range < 0
                    ? activeTarget.mix.zero
                    : activeTarget.mix.ranges[range];
                const prior = range < 0 ? before.zero : before.ranges[range];
                const moved = changed(prior, bucket);
                const chanceMoved = chanceChanged(prior, bucket);
                const seedsChanged =
                  (prior?.minima.distinctSeeds ?? 0) !==
                  (bucket.minima.distinctSeeds ?? 0);
                const locked = definition?.share.kind === "locked";
                const children = "exacts" in bucket ? bucket.exacts : [];
                const expanded = open === range;
                return (
                  <div className="studio-mix-group" key={label}>
                    <button
                      type="button"
                      className="studio-mix-row"
                      data-tour={`targets-row-${range}`}
                      aria-label={label}
                      aria-description={describe(
                        percent,
                        bucket,
                        locked,
                        moved || seedsChanged,
                      )}
                      aria-expanded={range < 0 ? undefined : expanded}
                      aria-current={
                        activeRange === range && selection?.payout === undefined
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
                        chanceMoved={chanceMoved}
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
                          activeTarget.mix.ranges[range]?.exacts.find(
                            (item) => item.payout === leaf.payout,
                          )?.share.kind === "locked";
                        const moved = changed(priorLeaf, leaf);
                        const leafChanceMoved = chanceChanged(priorLeaf, leaf);
                        return (
                          <button
                            type="button"
                            className="studio-mix-row studio-mix-exact"
                            key={String(leaf.payout)}
                            aria-label={childLabel + " payout"}
                            aria-description={describe(
                              percent,
                              leaf,
                              locked,
                              moved,
                            )}
                            aria-current={
                              selection?.range === range &&
                              selection.payout === leaf.payout
                                ? "true"
                                : undefined
                            }
                            onClick={() =>
                              inspect(
                                targetSelection({ range, payout: leaf.payout }),
                              )
                            }
                          >
                            <span>
                              <b aria-hidden="true">↳</b>
                              {childLabel}
                              {locked && (
                                <small title="Conditional chance locked">
                                  ◆
                                </small>
                              )}
                            </span>
                            <MetricValues
                              {...leaf}
                              seeds={leaf.minima.distinctSeeds}
                              chanceMoved={leafChanceMoved}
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
            </div>
            <div className={`studio-mix-feedback${balanced ? "" : " bad"}`}>
              {pendingTargets
                ? "Showing the last valid mix. Check the inspector."
                : balanced
                  ? `Balanced · ${percent(ledger.contribution)} RTP and ${percent(mixHitRate(ledger))} hits`
                  : "Mix needs balancing. Check the inspector."}
            </div>
          </section>
          <GameSynthesisPanel
            draft={draft}
            pending={pending}
            available={available}
            openStage={openStage}
            openPlaytest={openPlaytest}
          />
          <MaximumReturnControl draft={draft} />
          <LinesFeasibility
            authoring={authoring}
            independent={revision.value.source === "independent"}
            ledger={ledger}
            payoutOnly={Boolean(activeTarget.mix.roundTargets?.length)}
          />
          <RoundPartitionView
            authoring={authoring}
            applied={{
              ledger,
              requests: activeTarget.mix.roundTargets ?? [],
              change: changeRoundTargets,
            }}
            revisionKey={authoring + JSON.stringify(feasibilityPlan(ledger))}
          />
        </>
      )}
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
