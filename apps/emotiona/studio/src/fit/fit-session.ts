import { signal } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import { registerTourEphemeralJob } from "../runs/ephemeral-jobs";
import {
  fitIdentity,
  resolveFitCandidate,
  resolveGeneticCandidate,
} from "./fit-candidate";
import {
  fitEvidence,
  fitPresets,
  fitScoring,
  fitWeightTotal,
  geneticEvidence,
  geneticScoring,
  priceDiscoveryWeights,
  priorityDivergedFromEvolution,
  rankFits,
  rankGeneticFits,
} from "./fit-ranking";
import type { FitGoal, FitPreset, FitWeights } from "./fit-ranking";
import { cancelFit, runFit, runGeneticFit, stopFit } from "./fit-service";
import type {
  FitCandidate,
  FitMetrics,
  FitReport,
  GeneticCandidate,
  GeneticConfirmationStatus,
  GeneticGenerationSnapshot,
  GeneticPhase,
  GeneticReport,
  GeneticTargetStop,
  RejectionReason,
} from "./fit-service";
import {
  defaultGeneticScope,
  defaultTargetStopFor,
  fitBlockReason,
  fitGeneticSettings,
  fitSettings,
  fitTargets,
  geneticBlockReason,
  geneticPresets,
  priceDiscoveryGeneticScope,
} from "./fit-settings";
import type {
  FitScope,
  FitSettings,
  GeneticConfigInput,
  GeneticFitSettings,
  GeneticScope,
} from "./fit-settings";
import type { LinesDraft } from "../model/lines-draft";
import { activeWagerMode } from "../model/wager-modes";
import { applyPayoutWarnings } from "./apply-payout-warnings";

export type FitStrategy = "lattice" | "genetic";

type Draft = StudioDraft<LinesDraft>;
type Revision = ReturnType<Draft["revision"]["get"]>;
interface Comparison {
  revision: Revision;
  identity: Awaited<ReturnType<typeof fitIdentity>>;
  settings: FitSettings;
  report: FitReport;
  scoring: ReturnType<typeof fitScoring>;
  evidence: ReturnType<typeof fitEvidence>;
}

type Priority = {
  mode: "basic" | "advanced";
  preset: FitPreset;
  weights: FitWeights;
  custom?: FitWeights;
};

type State =
  | { kind: "idle" | "stale" | "cancelled" }
  | { kind: "running"; cursor: number; seedCount?: number }
  | { kind: "error"; message: string }
  | {
      kind: "report";
      comparison: Comparison;
      ranking: ReturnType<typeof rankFits>;
      selected?: FitCandidate;
      manualSelection?: true;
      preview?: LinesDraft;
      problem?: string;
    };

export interface GeneticComparison {
  readonly revision: Revision;
  readonly identity: Awaited<ReturnType<typeof fitIdentity>>;
  readonly settings: GeneticFitSettings;
  readonly report: GeneticReport;
  readonly scoring: ReturnType<typeof geneticScoring>;
  readonly evidence: ReturnType<typeof geneticEvidence>;
}

export type GeneticState =
  | { kind: "idle" | "stale" | "cancelled" }
  | {
      kind: "running";
      cursor: number;
      seedCount?: number;
      phase: GeneticPhase;
      totalGenerations: number;
      generationsCompleted: number;
      trainingRounds: number;
      holdoutRounds: number;
      confirmRounds?: number;
      untilTarget?: boolean;
      stopping?: boolean;
      targetStop?: GeneticTargetStop;
      lastConfirmation?: GeneticConfirmationStatus;
      bestScreenedRtpPpm?: number;
      bestScreenedHitPpm?: number;
      trainingEpoch?: number;
      activeTrainingRounds?: number;
      totalEvaluated: number;
      uniqueEvaluated: number;
      evalsPerSecond?: number;
      baselineTraining: FitMetrics | null;
      rejections: readonly { reason: RejectionReason; count: number }[];
      generations: readonly GeneticGenerationSnapshot[];
    }
  | { kind: "error"; message: string }
  | {
      kind: "report";
      comparison: GeneticComparison;
      ranking: ReturnType<typeof rankGeneticFits>;
      priorityDiverged: boolean;
      selected?: GeneticCandidate;
      manualSelection?: true;
      preview?: LinesDraft;
      problem?: string;
    };

const defaultScope: FitScope = { kind: "all", awards: true, reels: false };
function errorMessage(error: unknown) {
  if (error instanceof DOMException && error.name === "TimeoutError")
    return "The fitting service took too long to respond. Run a new comparison to retry.";
  return error instanceof Error ? error.message : "The fitting request failed.";
}

function createFitSession(draft: Draft) {
  // Slice 3 switches default Optimize strategy to Genetic (GA) while retaining Lattice (BFS).
  const strategy = signal<FitStrategy>("genetic");
  const scope = signal<FitScope>(defaultScope);
  const geneticScope = signal<GeneticScope>(
    defaultGeneticScope(draft.revision.get().value),
  );
  let customGeneticScope = false;
  let lastActiveWagerModeId = activeWagerMode(draft.revision.get().value)?.id;
  draft.revision.subscribe(() => {
    const value = draft.revision.get().value;
    const nextWagerModeId = activeWagerMode(value)?.id;
    if (nextWagerModeId !== lastActiveWagerModeId) {
      lastActiveWagerModeId = nextWagerModeId;
      customGeneticScope = false;
      geneticScope.set(defaultGeneticScope(value));
      return;
    }
    if (!customGeneticScope) {
      geneticScope.set(defaultGeneticScope(value));
      return;
    }
    const current = geneticScope.get();
    if (
      current.paytableSymbolId &&
      !value.awards.some((a) => a.symbolId === current.paytableSymbolId)
    ) {
      const next: GeneticScope = {
        awards: current.awards,
        reelCounts: current.reelCounts,
        baseWeights: current.baseWeights,
        featureWeights: current.featureWeights,
        stripArrangement: current.stripArrangement,
        ...(current.ruleAwards !== undefined && {
          ruleAwards: current.ruleAwards,
        }),
        ...(current.gridRefillWeights !== undefined && {
          gridRefillWeights: current.gridRefillWeights,
        }),
        ...(current.gridCollectWeights !== undefined && {
          gridCollectWeights: current.gridCollectWeights,
        }),
        ...(current.freeSpinsRules !== undefined && {
          freeSpinsRules: current.freeSpinsRules,
        }),
        ...(current.wagerCost !== undefined && {
          wagerCost: current.wagerCost,
        }),
        ...(current.wagerCostBounds !== undefined && {
          wagerCostBounds: current.wagerCostBounds,
        }),
        ...(current.modeScopes !== undefined && {
          modeScopes: current.modeScopes,
        }),
        ...(current.reel !== undefined && { reel: current.reel }),
        ...(current.requiredPayout !== undefined && {
          requiredPayout: current.requiredPayout,
        }),
      };
      geneticScope.set(next);
    }
  });
  const geneticConfig = signal<GeneticConfigInput>(geneticPresets.standard);
  let customTargetStop = false;
  const state = signal<State>({ kind: "idle" });
  const geneticState = signal<GeneticState>({ kind: "idle" });
  const applying = signal(false);
  const payoutWarnings = signal<readonly string[]>([]);
  const appliedRevision = signal<Revision | undefined>(undefined);
  /** Every draft an Apply produced here, including any since undone. */
  const appliedDrafts = signal<readonly LinesDraft[]>([]);
  const priority = signal<Priority>({
    mode: "basic",
    preset: "rtp",
    weights: fitPresets.rtp.weights,
  });
  let activeJob: { id: string; owner: string } | undefined;

  function syncDefaultTargetStop(
    nextScope: GeneticScope,
    nextWeights: FitWeights,
  ) {
    const cfg = geneticConfig.get();
    if (!cfg.targetStop || customTargetStop) return;
    const defaults = defaultTargetStopFor(
      draft.revision.get().value,
      nextScope,
      nextWeights,
    );
    geneticConfig.set({
      ...cfg,
      targetStop: {
        ...defaults,
        ...(cfg.targetStop.confirmRounds !== undefined && {
          confirmRounds: cfg.targetStop.confirmRounds,
        }),
      },
    });
  }

  function reset(kind: "idle" | "stale" | "cancelled") {
    activeJob = undefined;
    state.set({ kind });
    geneticState.set({ kind });
  }

  // Suspend the verified comparisons only while traversing this exact undo pair.
  const appliedChampionIndex = signal<number | undefined>(undefined);
  // Readable so Optimize can keep showing the applied comparison.
  const saved = signal<
    { source: Revision; lattice: State; genetic: GeneticState } | undefined
  >(undefined);
  for (const setting of [state, geneticState, priority, strategy]) {
    setting.subscribe(() => {
      saved.set(undefined);
      if (payoutWarnings.get().length > 0) payoutWarnings.set([]);
    });
  }

  draft.revision.subscribe(() => {
    if (payoutWarnings.get().length > 0) payoutWarnings.set([]);
    const revision = draft.revision.get();
    const snapshot = saved.get();
    saved.set(undefined);
    if (revision === appliedRevision.get()) {
      // Redo removes the restored preview from the live session as Apply did.
      if (state.get().kind === "report") state.set({ kind: "idle" });
      if (geneticState.get().kind === "report")
        geneticState.set({ kind: "idle" });
    } else if (snapshot && revision === snapshot.source) {
      const { lattice, genetic } = snapshot;
      if (lattice.kind === "report" && lattice.comparison.revision === revision)
        state.set(lattice);
      if (genetic.kind === "report" && genetic.comparison.revision === revision)
        geneticState.set(genetic);
    } else return;
    saved.set(snapshot);
  });

  function recordApply(source: Revision, championIndex?: number) {
    const snapshot = {
      source,
      lattice: state.get(),
      genetic: geneticState.get(),
    };
    appliedChampionIndex.set(championIndex);
    const revision = draft.revision.get();
    appliedRevision.set(revision);
    appliedDrafts.set([...appliedDrafts.get(), revision.value]);
    reset("idle");
    saved.set(snapshot);
  }

  async function select(
    current: Extract<State, { kind: "report" }>,
    candidate: FitCandidate,
  ) {
    if (current.selected === candidate) {
      state.set(current);
      return;
    }
    const { comparison, ranking, manualSelection } = current;
    state.set({
      kind: "report",
      comparison,
      ranking,
      selected: candidate,
      ...(manualSelection && { manualSelection }),
    });
    function settle(result: { preview: LinesDraft } | { problem: string }) {
      const latest = state.get();
      if (
        latest.kind !== "report" ||
        latest.comparison !== comparison ||
        latest.selected !== candidate ||
        latest.preview ||
        latest.problem
      )
        return;
      state.set(
        draft.revision.get() === comparison.revision
          ? { ...latest, ...result }
          : { kind: "stale" },
      );
    }
    try {
      const preview = await resolveFitCandidate(
        comparison.revision.value,
        candidate,
        comparison.settings,
      );
      settle({ preview });
    } catch (error) {
      settle({ problem: errorMessage(error) });
    }
  }

  async function selectGenetic(
    current: Extract<GeneticState, { kind: "report" }>,
    candidate: GeneticCandidate,
  ) {
    if (current.selected === candidate) {
      geneticState.set(current);
      return;
    }
    const { comparison, ranking, priorityDiverged, manualSelection } = current;
    geneticState.set({
      kind: "report",
      comparison,
      ranking,
      priorityDiverged,
      selected: candidate,
      ...(manualSelection && { manualSelection }),
    });
    function settle(result: { preview: LinesDraft } | { problem: string }) {
      const latest = geneticState.get();
      if (
        latest.kind !== "report" ||
        latest.comparison !== comparison ||
        latest.selected !== candidate ||
        latest.preview ||
        latest.problem
      )
        return;
      geneticState.set(
        draft.revision.get() === comparison.revision
          ? { ...latest, ...result }
          : { kind: "stale" },
      );
    }
    try {
      const preview = await resolveGeneticCandidate(
        comparison.revision.value,
        candidate,
        comparison.settings,
      );
      settle({ preview });
    } catch (error) {
      settle({ problem: errorMessage(error) });
    }
  }

  function updatePriority(next: Priority) {
    if (applying.get()) return;
    priority.set(next);
    const current = state.get();
    if (
      current.kind === "report" &&
      draft.revision.get() === current.comparison.revision
    ) {
      const ranking = rankFits(current.comparison.evidence, next.weights);
      const leader = ranking[0]?.candidate;
      if (leader && !current.manualSelection)
        void select({ ...current, ranking }, leader);
      else state.set({ ...current, ranking });
    }
    const currentGenetic = geneticState.get();
    if (
      currentGenetic.kind === "report" &&
      draft.revision.get() === currentGenetic.comparison.revision
    ) {
      const ranking = rankGeneticFits(
        currentGenetic.comparison.evidence,
        next.weights,
      );
      const priorityDiverged = priorityDivergedFromEvolution(
        next.weights,
        currentGenetic.comparison.report.priority,
      );
      const leader = ranking[0]?.candidate;
      if (leader && !currentGenetic.manualSelection)
        void selectGenetic(
          { ...currentGenetic, ranking, priorityDiverged },
          leader,
        );
      else geneticState.set({ ...currentGenetic, ranking, priorityDiverged });
    }
  }

  return {
    strategy,
    scope,
    geneticScope,
    geneticConfig,
    state,
    geneticState,
    appliedRevision,
    appliedDrafts,
    appliedChampionIndex,
    appliedResults: saved,
    applying,
    payoutWarnings,
    dismissPayoutWarnings(this: void) {
      payoutWarnings.set([]);
    },
    priority,
    setStrategy(next: FitStrategy) {
      if (
        applying.get() ||
        state.get().kind === "running" ||
        geneticState.get().kind === "running"
      )
        return;
      if (strategy.get() === next) return;
      strategy.set(next);
    },
    setGeneticScope(next: GeneticScope) {
      if (applying.get() || geneticState.get().kind === "running") return;
      customGeneticScope = true;
      geneticState.set({ kind: "idle" });
      geneticScope.set(next);
      syncDefaultTargetStop(next, priority.get().weights);
    },
    openGeneticScope(next: GeneticScope) {
      if (
        applying.get() ||
        state.get().kind === "running" ||
        geneticState.get().kind === "running"
      )
        return;
      customGeneticScope = true;
      strategy.set("genetic");
      reset("idle");
      geneticScope.set(next);
      syncDefaultTargetStop(next, priority.get().weights);
    },
    applyPriceDiscoveryPreset() {
      if (
        applying.get() ||
        state.get().kind === "running" ||
        geneticState.get().kind === "running"
      )
        return;
      const currentDraft = draft.revision.get().value;
      if (!activeWagerMode(currentDraft)) return;
      const nextScope = priceDiscoveryGeneticScope(currentDraft);
      customGeneticScope = true;
      strategy.set("genetic");
      reset("idle");
      geneticScope.set(nextScope);
      const currentPriority = priority.get();
      updatePriority({
        ...currentPriority,
        preset: "custom",
        weights: priceDiscoveryWeights,
        custom: priceDiscoveryWeights,
      });
      syncDefaultTargetStop(nextScope, priceDiscoveryWeights);
    },
    setGeneticConfig(
      next: GeneticConfigInput,
      options?: { readonly customTargetStop?: boolean },
    ) {
      if (applying.get() || geneticState.get().kind === "running") return;
      geneticState.set({ kind: "idle" });
      if (options?.customTargetStop !== undefined) {
        customTargetStop = options.customTargetStop;
      } else if (!next.targetStop) {
        customTargetStop = false;
      }
      if (next.preset === "until-target" && !customTargetStop) {
        const defaults = defaultTargetStopFor(
          draft.revision.get().value,
          geneticScope.get(),
          priority.get().weights,
        );
        geneticConfig.set({
          ...next,
          targetStop: {
            ...defaults,
            ...(next.targetStop?.confirmRounds !== undefined && {
              confirmRounds: next.targetStop.confirmRounds,
            }),
          },
        });
        return;
      }
      geneticConfig.set(next);
    },
    setMode(mode: Priority["mode"]) {
      priority.set({ ...priority.get(), mode });
    },
    setPreset(preset: FitPreset) {
      const current = priority.get();
      const weights =
        preset === "custom" ? current.custom : fitPresets[preset].weights;
      if (weights) {
        updatePriority({ ...current, preset, weights });
        syncDefaultTargetStop(geneticScope.get(), weights);
      }
    },
    setWeight(goal: FitGoal, value: number) {
      if (!Number.isInteger(value) || value < 0 || value > 100) return;
      const current = priority.get();
      const weights = { ...current.weights, [goal]: value };
      updatePriority({
        ...current,
        preset: "custom",
        weights,
        custom: weights,
      });
      syncDefaultTargetStop(geneticScope.get(), weights);
    },
    setScope(next: FitScope) {
      if (applying.get() || state.get().kind === "running") return;
      strategy.set("lattice");
      reset("idle");
      scope.set(next);
    },
    async start(
      owner: string,
      options?: {
        readonly ephemeral?: boolean | undefined;
        readonly gameId?: string | undefined;
        readonly sampleSeed?: readonly number[] | undefined;
      },
    ) {
      if (strategy.get() === "genetic") {
        await this.startGenetic(owner, options);
        return;
      }
      if (!owner || activeJob || applying.get() || draft.pending.get()) return;
      draft.finishEdit();
      const revision = draft.revision.get();
      if (
        fitWeightTotal(
          priority.get().weights,
          fitTargets(revision.value).rtp !== null,
        ) === 0
      )
        return;
      const message = fitBlockReason(revision.value, scope.get());
      if (message) {
        state.set({ kind: "error", message });
        return;
      }
      const job = { id: crypto.randomUUID().replaceAll("-", ""), owner };
      activeJob = job;
      const active = () => activeJob === job;
      const unsubscribe = draft.revision.subscribe(() => {
        if (active() && draft.revision.get() !== revision) reset("stale");
      });
      state.set({ kind: "running", cursor: 0 });
      let submitted = false;
      let terminal = false;
      let cancelledByTour = false;
      const unregisterTourJob = options?.ephemeral
        ? registerTourEphemeralJob(job.id, () => {
            if (active()) reset("cancelled");
            if (submitted && !terminal && !cancelledByTour) {
              cancelledByTour = true;
              return cancelFit(job).catch(() => undefined);
            }
            return undefined;
          })
        : undefined;
      try {
        const sampleSeed = options?.sampleSeed
          ? [...options.sampleSeed]
          : Array.from(crypto.getRandomValues(new Uint8Array(32)));
        const settings = fitSettings(revision.value, scope.get(), sampleSeed);
        const scoring = fitScoring(revision.value, settings);
        const identity = await fitIdentity(revision.value);
        if (!active()) return;
        submitted = true;
        const outcome = await runFit(
          {
            ...job,
            ...identity,
            settings,
            ...(!options?.ephemeral && options?.gameId !== undefined
              ? { gameId: options.gameId }
              : {}),
            ...(options?.ephemeral ? { ephemeral: true } : {}),
          },
          active,
          ({ cursor, seedCount }) =>
            state.set({ kind: "running", cursor, seedCount }),
        );
        if (!active()) return;
        terminal = true;
        if (outcome.kind === "cancelled") {
          state.set({ kind: "cancelled" });
          return;
        }
        const report = outcome.report;
        if (settings.variants) {
          await Promise.all(
            report.ranked
              .filter(({ iteration }) => iteration > 0)
              .map((candidate) =>
                resolveFitCandidate(revision.value, candidate, settings),
              ),
          );
          if (!active()) return;
        }
        const comparison = {
          revision,
          identity,
          settings,
          report,
          scoring,
          evidence: fitEvidence(report, identity.mathHash, scoring),
        };
        const ranking = rankFits(comparison.evidence, priority.get().weights);
        const first = ranking[0]?.candidate;
        const result = { kind: "report", comparison, ranking } as const;
        if (first) await select(result, first);
        else state.set(result);
      } catch (error) {
        if (active())
          state.set({ kind: "error", message: errorMessage(error) });
      } finally {
        unsubscribe();
        unregisterTourJob?.();
        if (active()) activeJob = undefined;
        if (submitted && !terminal && !cancelledByTour) {
          // A cancelled submit may still enqueue before its response arrives.
          // Fence it once the submit settles. The local discard is immediate.
          await cancelFit(job).catch(() => undefined);
        }
      }
    },
    async startGenetic(
      owner: string,
      options?: {
        readonly ephemeral?: boolean | undefined;
        readonly gameId?: string | undefined;
        readonly sampleSeed?: readonly number[] | undefined;
      },
    ) {
      if (!owner || activeJob || applying.get() || draft.pending.get()) return;
      draft.finishEdit();
      const revision = draft.revision.get();
      const activeWeights = priority.get().weights;
      if (
        fitWeightTotal(
          activeWeights,
          fitTargets(revision.value).rtp !== null,
        ) === 0
      )
        return;
      const message = geneticBlockReason(revision.value, geneticScope.get());
      if (message) {
        geneticState.set({ kind: "error", message });
        return;
      }
      const job = { id: crypto.randomUUID().replaceAll("-", ""), owner };
      activeJob = job;
      const active = () => activeJob === job;
      const unsubscribe = draft.revision.subscribe(() => {
        if (active() && draft.revision.get() !== revision) reset("stale");
      });
      const cfg = geneticConfig.get();
      const isUntil = cfg.targetStop !== undefined;
      geneticState.set({
        kind: "running",
        cursor: 0,
        phase: "queued",
        totalGenerations: cfg.generations,
        generationsCompleted: 0,
        trainingRounds: cfg.trainingRounds,
        holdoutRounds: cfg.holdoutRounds,
        ...(isUntil && { untilTarget: true }),
        ...(cfg.targetStop && { targetStop: cfg.targetStop }),
        totalEvaluated: 0,
        uniqueEvaluated: 0,
        baselineTraining: null,
        rejections: [],
        generations: [],
      });
      let submitted = false;
      let terminal = false;
      let cancelledByTour = false;
      const unregisterTourJob = options?.ephemeral
        ? registerTourEphemeralJob(job.id, () => {
            if (active()) reset("cancelled");
            if (submitted && !terminal && !cancelledByTour) {
              cancelledByTour = true;
              return cancelFit(job).catch(() => undefined);
            }
            return undefined;
          })
        : undefined;
      try {
        const sampleSeed = options?.sampleSeed
          ? [...options.sampleSeed]
          : Array.from(crypto.getRandomValues(new Uint8Array(32)));
        const settings = fitGeneticSettings(
          revision.value,
          geneticScope.get(),
          cfg,
          activeWeights,
          sampleSeed,
        );
        const identity = await fitIdentity(revision.value);
        if (!active()) return;
        submitted = true;
        const streamed = new Map<number, GeneticGenerationSnapshot>();
        const outcome = await runGeneticFit(
          {
            ...job,
            ...identity,
            settings,
            expectedPolicyKind:
              revision.value.maximumReturnPolicy?.kind ?? null,
            ...(revision.value.maximumReturnPolicy?.kind === "natural-limit"
              ? { allowUncapped: true }
              : {}),
            ...(!options?.ephemeral && options?.gameId !== undefined
              ? { gameId: options.gameId }
              : {}),
            ...(options?.ephemeral ? { ephemeral: true } : {}),
          },
          active,
          (progress) => {
            for (const gen of progress.generations) {
              streamed.set(gen.generation, gen);
            }
            if (streamed.size > 256) {
              const sorted = Array.from(streamed.values()).sort(
                (a, b) => a.generation - b.generation,
              );
              const keep = new Set<number>([sorted[0]?.generation ?? 0]);
              for (const g of sorted.slice(-192)) keep.add(g.generation);
              for (const g of sorted) {
                if (g.isBreakthrough && keep.size < 256) keep.add(g.generation);
              }
              for (const key of streamed.keys()) {
                if (!keep.has(key)) streamed.delete(key);
              }
            }
            const generations = Array.from(streamed.values()).sort(
              (a, b) => a.generation - b.generation,
            );
            const prevRunning = geneticState.get();
            const stopping =
              progress.stopRequested === true ||
              (prevRunning.kind === "running" && prevRunning.stopping === true);
            geneticState.set({
              kind: "running",
              cursor: progress.cursor,
              seedCount: progress.seedCount,
              phase: progress.phase,
              totalGenerations: progress.totalGenerations,
              generationsCompleted: progress.generationsCompleted,
              trainingRounds: progress.trainingRounds,
              holdoutRounds: progress.holdoutRounds,
              ...(progress.confirmRounds !== undefined && {
                confirmRounds: progress.confirmRounds,
              }),
              ...(progress.untilTarget && { untilTarget: true }),
              ...(stopping && { stopping: true }),
              ...(progress.targetStop && { targetStop: progress.targetStop }),
              ...(progress.lastConfirmation && {
                lastConfirmation: progress.lastConfirmation,
              }),
              ...(progress.bestScreenedRtpPpm !== undefined && {
                bestScreenedRtpPpm: progress.bestScreenedRtpPpm,
              }),
              ...(progress.bestScreenedHitPpm !== undefined && {
                bestScreenedHitPpm: progress.bestScreenedHitPpm,
              }),
              ...(progress.trainingEpoch !== undefined && {
                trainingEpoch: progress.trainingEpoch,
              }),
              ...(progress.activeTrainingRounds !== undefined && {
                activeTrainingRounds: progress.activeTrainingRounds,
              }),
              totalEvaluated: progress.totalEvaluated,
              uniqueEvaluated: progress.uniqueEvaluated,
              ...(progress.evalsPerSecond !== undefined && {
                evalsPerSecond: progress.evalsPerSecond,
              }),
              baselineTraining: progress.baselineTrainingMetrics,
              rejections: progress.rejections,
              generations,
            });
          },
        );
        if (!active()) return;
        terminal = true;
        if (outcome.kind === "cancelled") {
          geneticState.set({ kind: "cancelled" });
          return;
        }
        const report = outcome.report;
        const scoring = geneticScoring(revision.value, report);
        const comparison: GeneticComparison = {
          revision,
          identity,
          settings,
          report,
          scoring,
          evidence: geneticEvidence(report, identity.mathHash, scoring),
        };
        const currentWeights = priority.get().weights;
        const ranking = rankGeneticFits(comparison.evidence, currentWeights);
        const priorityDiverged = priorityDivergedFromEvolution(
          currentWeights,
          report.priority,
        );
        const first = ranking[0]?.candidate;
        const result = {
          kind: "report",
          comparison,
          ranking,
          priorityDiverged,
        } as const;
        if (first) await selectGenetic(result, first);
        else geneticState.set(result);
      } catch (error) {
        if (active())
          geneticState.set({ kind: "error", message: errorMessage(error) });
      } finally {
        unsubscribe();
        unregisterTourJob?.();
        if (active()) activeJob = undefined;
        if (submitted && !terminal && !cancelledByTour) {
          await cancelFit(job).catch(() => undefined);
        }
      }
    },
    select(candidate: FitCandidate) {
      const current = state.get();
      if (
        current.kind !== "report" ||
        applying.get() ||
        !current.ranking.some((row) => row.candidate === candidate)
      )
        return;
      if (draft.revision.get() !== current.comparison.revision) {
        reset("stale");
        return;
      }
      void select({ ...current, manualSelection: true }, candidate);
    },
    selectGenetic(candidate: GeneticCandidate) {
      const current = geneticState.get();
      if (
        current.kind !== "report" ||
        applying.get() ||
        !current.ranking.some((row) => row.candidate === candidate)
      )
        return;
      if (draft.revision.get() !== current.comparison.revision) {
        reset("stale");
        return;
      }
      void selectGenetic({ ...current, manualSelection: true }, candidate);
    },
    cancel(this: void) {
      if (
        state.get().kind === "running" ||
        geneticState.get().kind === "running"
      )
        reset("cancelled");
    },
    stop(this: void) {
      const current = geneticState.get();
      if (current.kind !== "running" || current.stopping || !activeJob) return;
      const job = activeJob;
      geneticState.set({ ...current, stopping: true });
      void stopFit(job).catch(() => undefined);
    },
    async apply(confirmWarnings = false) {
      if (confirmWarnings !== payoutWarnings.get().length > 0) return;
      if (strategy.get() === "genetic") {
        const current = geneticState.get();
        if (
          current.kind !== "report" ||
          !current.preview ||
          !current.selected ||
          !current.ranking.length ||
          applying.get() ||
          draft.pending.get()
        )
          return;
        const { revision, identity } = current.comparison;
        const preview = current.preview;
        draft.finishEdit();
        if (draft.revision.get() !== revision) {
          reset("stale");
          return;
        }
        applying.set(true);
        try {
          const live = await fitIdentity(draft.revision.get().value);
          if (geneticState.get() !== current || draft.pending.get()) return;
          if (
            draft.revision.get() !== revision ||
            live.mathHash !== identity.mathHash ||
            live.targetHash !== identity.targetHash ||
            geneticBlockReason(draft.revision.get().value, geneticScope.get())
          ) {
            reset("stale");
            return;
          }
          if (!confirmWarnings) {
            const warnings = await applyPayoutWarnings(preview);
            if (
              geneticState.get() !== current ||
              draft.revision.get() !== revision ||
              draft.pending.get()
            )
              return;
            if (warnings.length) {
              payoutWarnings.set(warnings);
              return;
            }
          }
          draft.edit("Apply candidate fit", () => preview);
          recordApply(
            revision,
            current.ranking.findIndex(
              (row) => row.candidate === current.selected,
            ),
          );
        } catch (error) {
          if (geneticState.get() === current)
            geneticState.set({ ...current, problem: errorMessage(error) });
        } finally {
          applying.set(false);
        }
        return;
      }
      const current = state.get();
      if (
        current.kind !== "report" ||
        !current.preview ||
        !current.selected ||
        !current.ranking.length ||
        applying.get() ||
        draft.pending.get()
      )
        return;
      const { revision, identity } = current.comparison;
      const preview = current.preview;
      draft.finishEdit();
      if (draft.revision.get() !== revision) {
        reset("stale");
        return;
      }
      applying.set(true);
      try {
        const live = await fitIdentity(draft.revision.get().value);
        if (state.get() !== current || draft.pending.get()) return;
        if (
          draft.revision.get() !== revision ||
          live.mathHash !== identity.mathHash ||
          live.targetHash !== identity.targetHash ||
          fitBlockReason(draft.revision.get().value, scope.get())
        ) {
          reset("stale");
          return;
        }
        if (!confirmWarnings) {
          const warnings = await applyPayoutWarnings(preview);
          if (
            state.get() !== current ||
            draft.revision.get() !== revision ||
            draft.pending.get()
          )
            return;
          if (warnings.length) {
            payoutWarnings.set(warnings);
            return;
          }
        }
        draft.edit("Apply candidate fit", () => preview);
        recordApply(revision);
      } catch (error) {
        if (state.get() === current)
          state.set({ ...current, problem: errorMessage(error) });
      } finally {
        applying.set(false);
      }
    },
    undo(this: void) {
      if (
        applying.get() ||
        appliedRevision.get() !== draft.revision.get() ||
        draft.pending.get()
      )
        return;
      draft.undo();
    },
  };
}

const sessions = new WeakMap<Draft, ReturnType<typeof createFitSession>>();

export function fitSession(draft: Draft) {
  const existing = sessions.get(draft);
  if (existing) return existing;
  const session = createFitSession(draft);
  sessions.set(draft, session);
  return session;
}
