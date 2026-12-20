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
  quotient,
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
import {
  detectVolatilityProfile,
  getVolatilityProfile,
  mixVolatilitySigma,
} from "../model/volatility-profiles";
import { StrokeIcon } from "../stage-kit/icons";
import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import { TargetTools } from "./tools";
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
import "./payout-mix.css";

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

function averagePay({ contribution, probability }: Prior) {
  return probability.numerator && contribution?.numerator
    ? `${decimalText(quotient(contribution, probability), 1n, 2)}×`
    : "—";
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
    "Average pay " + averagePay(bucket),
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
  total,
}: {
  label: string;
  ledger: LinesAllocationLedger;
  quantity: "probability" | "contribution";
  total: AllocationFraction | null;
}) {
  const { percent, multiplier } = useMixDisplay();
  return (
    <div className="studio-payout-bar">
      <span className="ui-label">{label}</span>
      <ul
        aria-label={
          quantity === "probability" ? "Round probability" : "RTP contribution"
        }
      >
        {[ledger.zero, ...ledger.ranges].map((bucket, index) => {
          const value = bucket[quantity];
          if (!value?.numerator) return null;
          const name = displayRangeLabel(ledger, index - 1, multiplier);
          const description = name + " · " + percent(value);
          return (
            <li
              key={name}
              title={description}
              aria-label={description}
              style={{
                flexGrow: fractionRatioPercent(value, total),
                backgroundColor: rangeColor(index - 1),
              }}
            />
          );
        })}
      </ul>
      <strong>{percent(total)}</strong>
    </div>
  );
}

function MetricValues({
  probability,
  contribution,
  seeds,
  chanceMoved,
  seedsChanged,
  range,
  peak,
  locked,
}: {
  probability: AllocationFraction;
  contribution: AllocationFraction | null;
  seeds: number | undefined;
  chanceMoved: boolean;
  seedsChanged?: boolean;
  range: number;
  peak?: AllocationFraction;
  locked: boolean;
}) {
  const { percent } = useMixDisplay();
  const average = averagePay({ probability, contribution });
  return (
    <>
      <span
        className={`studio-payout-chance${chanceMoved ? " studio-mix-moved" : ""}`}
      >
        {percent(probability)}
      </span>
      <span className="studio-payout-mini" aria-hidden="true">
        {peak && (
          <span
            style={{
              width: `${fractionRatioPercent(probability, peak)}%`,
              backgroundColor: rangeColor(range),
            }}
          />
        )}
      </span>
      <span className="studio-payout-points">
        {decimalText(contribution, 100n)}
      </span>
      <span
        className="studio-payout-average"
        aria-label={`Average pay ${average}`}
      >
        {average}
      </span>
      <span
        className={`studio-payout-seeds${seedsChanged ? " studio-mix-moved" : ""}`}
      >
        {seeds?.toLocaleString() ?? "—"}
      </span>
      <span className="studio-payout-row-icon">
        {locked && (
          <StrokeIcon size={14} className="studio-payout-lock">
            <rect x="5" y="11" width="14" height="9" rx="2" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </StrokeIcon>
        )}
        <StrokeIcon size={14} className="studio-payout-chevron">
          <path d="M9 6l6 6-6 6" />
        </StrokeIcon>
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
  const phone = usePhoneLayout();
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
  const hitRate = mixHitRate(ledger);
  const profile = detectVolatilityProfile(activeTarget.mix, activeTarget.wager);
  const profileLabel = profile ? getVolatilityProfile(profile).label : "Custom";
  const sigma = mixVolatilitySigma(ledger, activeTarget.wager);
  const peak = [ledger.zero, ...ledger.ranges].reduce(
    (largest, bucket) =>
      bucket.probability.numerator * largest.denominator >
      largest.numerator * bucket.probability.denominator
        ? bucket.probability
        : largest,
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
        <div className="studio-payout-mix">
          {shellSections && !available.includes("generate") && (
            <TargetTools
              {...{ draft, inspect, available, openStage, phone }}
              stage="targets"
              {...(openPlaytest && { openPlaytest })}
              disabled={pending}
            />
          )}
          <dl
            className="ui-panel studio-payout-vitals"
            aria-label="Planned totals"
          >
            <div>
              <dt className="ui-label">Planned RTP</dt>
              <dd className="ui-figure">{percent(ledger.contribution)}</dd>
              {ledger.contribution && (
                <span className="ui-label">
                  target {percent(ledger.contribution)}
                </span>
              )}
            </div>
            <div>
              <dt className="ui-label">Hit rate</dt>
              <dd className="ui-figure">{percent(hitRate)}</dd>
              {hitRate.numerator > 0n && (
                <span className="ui-label">
                  1 in {decimalText(quotient(one, hitRate), 1n, 2)} rounds
                </span>
              )}
            </div>
            <div>
              <dt className="ui-label">Volatility σ</dt>
              <dd className="ui-figure">
                {sigma === null ? "—" : `${sigma.toFixed(2)}×`}
              </dd>
              <span className="ui-label">{profileLabel} shape</span>
            </div>
            <div>
              <dt className="ui-label">Minimum seeds</dt>
              <dd className="ui-figure">{seedTotal.toLocaleString()}</dd>
              <span className="ui-label">
                across {ledger.ranges.length + 1} buckets
              </span>
            </div>
          </dl>
          <VolatilityProfileBar
            draft={draft}
            ledger={ledger}
            pending={pending}
            activeProfile={profile}
            condensed={Boolean(shellSections)}
          />
          <section
            className="ui-panel studio-payout-panel"
            data-tour="targets-mix"
            aria-labelledby={title}
          >
            <div className="studio-payout-panel-head">
              <h2 id={title} className="ui-heading">
                Planned payout mix
              </h2>
              {balanced && (
                <span
                  className="ui-chip studio-payout-status"
                  title={`Balanced · ${percent(ledger.contribution)} RTP and ${percent(hitRate)} hits`}
                >
                  <StrokeIcon size={14}>
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </StrokeIcon>
                  Balanced
                  <span className="studio-payout-allocation">
                    {" "}
                    · {percent(probability)} allocated
                  </span>
                </span>
              )}
              <span className="ui-label studio-payout-whole">Whole round</span>
            </div>
            <div className="studio-payout-bars">
              <MixBar
                label="Share of rounds"
                ledger={ledger}
                quantity="probability"
                total={probability}
              />
              <MixBar
                label="Share of RTP"
                ledger={ledger}
                quantity="contribution"
                total={ledger.contribution}
              />
            </div>
            <div className="studio-payout-table" data-tour="targets-table">
              <div
                className="studio-payout-row studio-payout-labels ui-label"
                aria-hidden="true"
              >
                <span>Total payout</span>
                <span>Chance</span>
                <span />
                <span>RTP</span>
                <span>Avg pay</span>
                <span>Seeds</span>
                <span />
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
                      className="studio-payout-row"
                      data-tour={`targets-row-${range}`}
                      aria-label={label}
                      aria-description={describe(
                        percent,
                        bucket,
                        locked,
                        moved || seedsChanged,
                      )}
                      aria-expanded={children.length ? expanded : undefined}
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
                      <span className="studio-payout-range">
                        <i style={{ backgroundColor: rangeColor(range) }} />
                        <span>
                          <b>{label}</b>
                          <span className="ui-label studio-payout-row-details">
                            {decimalText(bucket.contribution, 100n)} RTP ·{" "}
                            {bucket.minima.distinctSeeds?.toLocaleString() ??
                              "—"}{" "}
                            seeds{locked ? " · locked" : ""}
                          </span>
                        </span>
                      </span>
                      <MetricValues
                        {...bucket}
                        seeds={bucket.minima.distinctSeeds}
                        chanceMoved={chanceMoved}
                        seedsChanged={seedsChanged}
                        range={range}
                        peak={peak}
                        locked={locked}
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
                            className="studio-payout-row studio-payout-exact"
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
                            <span className="studio-payout-range">
                              <span>
                                exactly {childLabel}
                                <span className="ui-label studio-payout-row-details">
                                  {decimalText(leaf.contribution, 100n)} RTP
                                  {locked ? " · locked" : ""}
                                </span>
                              </span>
                            </span>
                            <MetricValues
                              {...leaf}
                              seeds={leaf.minima.distinctSeeds}
                              chanceMoved={leafChanceMoved}
                              range={range}
                              locked={locked}
                            />
                          </button>
                        );
                      })}
                  </div>
                );
              })}
            </div>
            {!balanced && (
              <div className="studio-mix-feedback bad">
                {pendingTargets
                  ? "Showing the last valid mix. Check the inspector."
                  : "Mix needs balancing. Check the inspector."}
              </div>
            )}
          </section>
          {!shellSections && (
            <>
              <GameSynthesisPanel
                draft={draft}
                pending={pending}
                available={available}
                openStage={openStage}
                openPlaytest={openPlaytest}
              />
              <MaximumReturnControl draft={draft} disabled={pending} />
            </>
          )}
          <LinesFeasibility
            draft={draft}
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
        </div>
      )}
      {(!shellSections || view === "features") &&
        (available.includes("optimize") || available.includes("generate")) && (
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
