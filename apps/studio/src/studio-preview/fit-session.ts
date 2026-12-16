import { signal } from "./draft";
import type { StudioDraft } from "./draft";
import { fitIdentity, resolveFitCandidate } from "./fit-candidate";
import { cancelFit, runFit } from "./fit-service";
import type { FitCandidate, FitReport } from "./fit-service";
import { fitBlockReason, fitSettings } from "./fit-settings";
import type { FitScope, FitSettings } from "./fit-settings";
import type { LinesDraft } from "./lines-draft";

type Draft = StudioDraft<LinesDraft>;
type Revision = ReturnType<Draft["revision"]["get"]>;
interface Comparison {
  revision: Revision;
  identity: Awaited<ReturnType<typeof fitIdentity>>;
  settings: FitSettings;
  report: FitReport;
}

type State =
  | { kind: "idle" | "stale" | "cancelled" }
  | { kind: "running"; cursor: number; seedCount?: number }
  | { kind: "error"; message: string }
  | {
      kind: "report";
      comparison: Comparison;
      selected?: FitCandidate;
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
  const appliedRevision = signal<Revision | undefined>(undefined);
  let activeJob: { id: string; owner: string } | undefined;

  function reset(kind: "idle" | "stale" | "cancelled") {
    activeJob = undefined;
    state.set({ kind });
  }

  async function select(comparison: Comparison, candidate: FitCandidate) {
    const loading: State = { kind: "report", comparison, selected: candidate };
    state.set(loading);
    try {
      const preview = await resolveFitCandidate(
        comparison.revision.value,
        candidate,
        comparison.settings,
      );
      if (state.get() === loading)
        state.set(
          draft.revision.get() === comparison.revision
            ? { ...loading, preview }
            : { kind: "stale" },
        );
    } catch (error) {
      if (state.get() === loading)
        state.set({ ...loading, problem: errorMessage(error) });
    }
  }

  return {
    scope,
    state,
    appliedRevision,
    setScope(next: FitScope) {
      if (state.get().kind === "running") return;
      reset("idle");
      scope.set(next);
    },
    async start(owner: string) {
      if (!owner || activeJob || draft.pending.get()) return;
      draft.finishEdit();
      const revision = draft.revision.get();
      const message = fitBlockReason(revision.value);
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
      try {
        const settings = fitSettings(
          revision.value,
          scope.get(),
          Array.from(crypto.getRandomValues(new Uint8Array(32))),
        );
        const identity = await fitIdentity(revision.value);
        if (!active()) return;
        submitted = true;
        const outcome = await runFit(
          { ...job, ...identity, settings },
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
        const comparison = {
          revision,
          identity,
          settings,
          report: outcome.report,
        };
        const first = outcome.report.ranked.find(
          (row) => row.snapshotHash !== identity.mathHash,
        );
        if (first) await select(comparison, first);
        else state.set({ kind: "report", comparison });
      } catch (error) {
        if (active())
          state.set({ kind: "error", message: errorMessage(error) });
      } finally {
        unsubscribe();
        if (active()) activeJob = undefined;
        if (submitted && !terminal) {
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
        !current.comparison.report.ranked.includes(candidate)
      )
        return;
      if (draft.revision.get() !== current.comparison.revision) {
        reset("stale");
        return;
      }
      void select(current.comparison, candidate);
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
      try {
        const live = await fitIdentity(draft.revision.get().value);
        if (state.get() !== current || draft.pending.get()) return;
        if (
          draft.revision.get() !== revision ||
          live.mathHash !== identity.mathHash ||
          live.targetHash !== identity.targetHash ||
          fitBlockReason(draft.revision.get().value)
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
      }
    },
    undo(this: void) {
      if (appliedRevision.get() !== draft.revision.get() || draft.pending.get())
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
