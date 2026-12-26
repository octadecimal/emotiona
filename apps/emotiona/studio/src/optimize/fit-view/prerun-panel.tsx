import { Panel } from "@slotbench/ui/panel";
import { Chip } from "@slotbench/ui/chip";
import type { FitPreset } from "../../fit/fit-ranking";
import { fitPresets } from "../../fit/fit-ranking";
import {
  DEFAULT_CONFIRM_ROUNDS,
  DEFAULT_HIT_TOLERANCE_PPM,
  DEFAULT_RTP_TOLERANCE_PPM,
} from "../../fit/fit-settings";
import type {
  FitScope,
  GeneticConfigInput,
  GeneticGeneSupport,
  GeneticScope,
} from "../../fit/fit-settings";
import type { LinesDraft } from "../../model/lines-draft";
import { modeLabel } from "../../model/mode-overrides";
import { count, presetName } from "./copy";

function geneticChanges(
  draft: LinesDraft,
  scope: GeneticScope,
  support: GeneticGeneSupport,
): readonly string[] {
  const parts: string[] = [];
  if (scope.awards && support.awards) parts.push("Paytable awards");
  if (scope.reelCounts && support.reelCounts && !scope.stripArrangement)
    parts.push("Base reel counts");
  if (scope.stripArrangement && support.stripArrangement)
    parts.push("Reel arrangement");
  if (scope.baseWeights && support.baseWeights) parts.push("Base weights");
  if (scope.featureWeights && support.featureWeights)
    parts.push("Free Spins weights");
  if (scope.ruleAwards && support.ruleAwards) parts.push("Win rule awards");
  if (scope.gridRefillWeights && support.gridRefillWeights)
    parts.push("Grid refill weights");
  if (scope.gridCollectWeights && support.gridCollectWeights)
    parts.push("Collect coin weights");
  if (scope.freeSpinsRules && support.freeSpinsRules)
    parts.push("Free Spins rules");
  if (scope.wagerCost && support.wagerCost) parts.push("Wager cost");
  for (const modeId of Object.keys(support.modes)) {
    if (Object.values(scope.modeScopes?.[modeId] ?? {}).some(Boolean))
      parts.push(`${modeLabel(draft, modeId)} overrides`);
  }
  return parts;
}

function latticeChanges(draft: LinesDraft, scope: FitScope): string {
  switch (scope.kind) {
    case "all":
      return scope.awards && scope.reels
        ? "Awards and reel counts"
        : scope.awards
          ? "Paytable awards"
          : "Reel counts";
    case "paytable":
      return "One paytable row";
    case "reel":
      return `Reel ${scope.reel + 1} counts`;
    case "arrangement":
      return `Reel ${scope.reel + 1} arrangement`;
    case "distribution":
      return scope.feature ? "Free Spins weights" : "Base weights";
    default:
      return `${draft.strips.length} reels`;
  }
}

function pp(ppm: number): string {
  return (ppm / 10_000).toFixed(2);
}

export function PrerunPanel({
  draft,
  isLattice,
  scope,
  geneticScope,
  support,
  config,
  priority,
  targetRtpPct,
  targetHitPct,
  adjustable,
  protectedItems,
  latticeTrials,
}: {
  draft: LinesDraft;
  isLattice: boolean;
  scope: FitScope;
  geneticScope: GeneticScope;
  support: GeneticGeneSupport;
  config: GeneticConfigInput;
  priority: FitPreset;
  targetRtpPct: number | null;
  targetHitPct: number;
  adjustable: number;
  protectedItems: readonly string[];
  latticeTrials: number;
}) {
  const changes = geneticChanges(draft, geneticScope, support);
  const stop = config.targetStop;
  const tolerance = stop
    ? [
        ...(stop.rtpTolerancePpm !== undefined
          ? [`±${pp(stop.rtpTolerancePpm ?? DEFAULT_RTP_TOLERANCE_PPM)}pp`]
          : []),
        ...(stop.hitTolerancePpm !== undefined
          ? [`±${pp(stop.hitTolerancePpm ?? DEFAULT_HIT_TOLERANCE_PPM)}pp hit`]
          : []),
      ].join(" / ")
    : "";
  const confirm = stop?.confirmRounds ?? DEFAULT_CONFIRM_ROUNDS;
  return (
    <Panel className="opt-prerun" aria-label="Optimization summary">
      <div className="opt-prerun-head">
        <div className="opt-prerun-head-copy">
          <h2 className="ui-heading">Before you run</h2>
          <span className="ui-label">
            Review what may change and how finalists are verified before
            running.
          </span>
        </div>
        {!isLattice && (
          <Chip
            title={`${adjustable} unlocked genetic algorithm (GA) gene parameters`}
          >
            {adjustable} adjustable {adjustable === 1 ? "value" : "values"}
          </Chip>
        )}
      </div>
      <dl className="opt-prerun-list">
        <div className="opt-prerun-row">
          <dt className="opt-prerun-key">May change</dt>
          <dd className="opt-prerun-val">
            <span>
              {isLattice
                ? latticeChanges(draft, scope)
                : changes.length
                  ? changes.join(", ")
                  : "Nothing selected"}
            </span>
            <small>
              {isLattice
                ? "Breadth-first neighborhood"
                : `${draft.strips.length} reels · ${draft.source === "independent" ? "independent weights" : "cyclic"} · ${draft.paytable?.increment ?? "0.1"}× award step`}
            </small>
          </dd>
        </div>
        <div className="opt-prerun-row">
          <dt className="opt-prerun-key">Protected</dt>
          <dd className="opt-prerun-val">
            <span>
              {protectedItems.length
                ? `${protectedItems.length} locked ${protectedItems.length === 1 ? "rule" : "rules"} preserved`
                : "No locked or bounded values"}
            </span>
            <small>
              {protectedItems.length
                ? protectedItems.slice(0, 2).join(" · ") +
                  (protectedItems.length > 2 ? " …" : "")
                : "Locks set in Symbols, Reels or Paytable always apply"}
            </small>
          </dd>
        </div>
        <div className="opt-prerun-row">
          <dt className="opt-prerun-key">Search budget</dt>
          <dd
            className="opt-prerun-val"
            title={
              isLattice
                ? undefined
                : `${config.populationSize} population × ${config.generations} generations, ${config.trainingRounds} training rounds`
            }
          >
            <span>
              {isLattice
                ? `Up to ${latticeTrials} deterministic trials`
                : stop
                  ? `${presetName(config)} · within ${tolerance} · confirm on ${count(confirm)} rounds`
                  : `${presetName(config)} · ${config.generations} generations · ${count(config.trainingRounds)} training rounds`}
            </span>
            <small>
              {isLattice
                ? "Local 1–2 step changes"
                : `Population ${config.populationSize}`}
            </small>
          </dd>
        </div>
        <div className="opt-prerun-row">
          <dt className="opt-prerun-key">Priority</dt>
          <dd className="opt-prerun-val">
            <span>
              {priority === "custom"
                ? "Custom weights"
                : fitPresets[priority].label}
            </span>
            <small>
              Target{" "}
              {targetRtpPct === null
                ? ""
                : `${targetRtpPct.toFixed(2)}% RTP · `}
              {targetHitPct.toFixed(1)}% hit rate
            </small>
          </dd>
        </div>
        <div className="opt-prerun-row">
          <dt className="opt-prerun-key">Verification</dt>
          <dd
            className="opt-prerun-val"
            title="Holdout verification evaluates finalists on independent rounds before Apply is enabled"
          >
            <span>
              {isLattice
                ? "Best deterministic trial compared directly against the current draft"
                : `Top ${config.holdoutTopK} finalists verified on ${count(stop ? confirm : config.holdoutRounds)} independent rounds before Apply`}
            </span>
          </dd>
        </div>
      </dl>
      <div className="opt-prerun-foot">
        <span>
          <strong>Your draft is unchanged</strong> until you inspect a{" "}
          {isLattice ? "candidate" : "verified candidate"} and choose Apply.
        </span>
        <span>One Undo restores it.</span>
      </div>
    </Panel>
  );
}
