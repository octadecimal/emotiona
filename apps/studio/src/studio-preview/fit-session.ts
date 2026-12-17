import { signal } from "./draft";
import type { StudioDraft } from "./draft";
import { registerTourEphemeralJob } from "../tour-v1/ephemeral-jobs";
import { fitIdentity, resolveFitCandidate } from "./fit-candidate";
import {
  fitEvidence,
  fitPresets,
  fitScoring,
  fitWeightTotal,
  rankFits,
} from "./fit-ranking";
import type { FitGoal, FitPreset, FitWeights } from "./fit-ranking";
import { cancelFit, runFit } from "./fit-service";
import type { FitCandidate, FitReport } from "./fit-service";
import { fitBlockReason, fitSettings, fitTargets } from "./fit-settings";
import type { FitScope, FitSettings } from "./fit-settings";
import type { LinesDraft } from "./lines-draft";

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

const defaultScope: FitScope = { kind: "all", awards: true, reels: false };
function errorMessage(error: unknown) {
  if (error instanceof DOMException && error.name === "TimeoutError")
    return "The fitting service took too long to respond. Run a new comparison to retry.";
  return error instanceof Error ? error.message : "The fitting request failed.";
}

function createFitSession(draft: Draft) {
  const scope = signal<FitScope>(defaultScope);
  const state = signal<State>({ kind: "idle" });
  const applying = signal(false);
  const appliedRevision = signal<Revision | undefined>(undefined);
  const priority = signal<Priority>({
    mode: "basic",
    preset: "rtp",
    weights: fitPresets.rtp.weights,
  });
  let activeJob: { id: string; owner: string } | undefined;

  function reset(kind: "idle" | "stale" | "cancelled") {
    activeJob = undefined;
    state.set({ kind });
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

  function updatePriority(next: Priority) {
    if (applying.get()) return;
    priority.set(next);
    const current = state.get();
    if (
      current.kind !== "report" ||
      draft.revision.get() !== current.comparison.revision
    )
      return;
    const ranking = rankFits(current.comparison.evidence, next.weights);
    const leader = ranking[0]?.candidate;
    if (leader && !current.manualSelection)
      void select({ ...current, ranking }, leader);
    else state.set({ ...current, ranking });
  }

  return {
    scope,
    state,
    appliedRevision,
    applying,
    priority,
    setMode(mode: Priority["mode"]) {
      priority.set({ ...priority.get(), mode });
    },
    setPreset(preset: FitPreset) {
      const current = priority.get();
      const weights =
        preset === "custom" ? current.custom : fitPresets[preset].weights;
      if (weights) updatePriority({ ...current, preset, weights });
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
    },
    setScope(next: FitScope) {
      if (applying.get() || state.get().kind === "running") return;
      reset("idle");
      scope.set(next);
    },
    async start(
      owner: string,
      options?: {
        readonly ephemeral?: boolean | undefined;
        readonly sampleSeed?: readonly number[] | undefined;
      },
    ) {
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
    cancel(this: void) {
      if (state.get().kind === "running") reset("cancelled");
    },
    async apply() {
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
        draft.edit("Apply candidate fit", () => preview);
        appliedRevision.set(draft.revision.get());
        reset("idle");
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
      appliedRevision.set(undefined);
      reset("idle");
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
