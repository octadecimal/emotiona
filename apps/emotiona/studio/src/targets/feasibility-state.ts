import { resolveActiveTargets } from "../model/active-targets";
import { signal, useStudioValue, type StudioDraft } from "../model/draft";
import { buildAllocationLedger } from "../model/lines-allocation";
import { linesAuthoringJson, type LinesDraft } from "../model/lines-draft";
import {
  checkFeasibility,
  feasibilityPlan,
  type FeasibilityReport,
} from "../runs/feasibility-client";

const timeLimit = 15_000;

interface FeasibilityRecord {
  /** The last completed report, with the exact request it answered. */
  readonly last?: {
    readonly body: string;
    readonly report: FeasibilityReport;
  };
  readonly running?: {
    readonly body: string;
    readonly request: AbortController;
  };
  readonly failure?: { readonly body: string; readonly message: string };
  /** Whether the designer has Details open. */
  readonly open: boolean;
}

const bodies = new WeakMap<LinesDraft, string>();

/** The check's request: the active wager mode's math and payout mix. */
export function feasibilityRequest(value: LinesDraft) {
  const existing = bodies.get(value);
  if (existing !== undefined) return existing;
  const { mix, wager } = resolveActiveTargets(value);
  const plan = feasibilityPlan(buildAllocationLedger(mix, wager));
  const body = `{"draft":${linesAuthoringJson(value)},"plan":${JSON.stringify(plan)}}`;
  bodies.set(value, body);
  return body;
}

function createStore() {
  const record = signal<FeasibilityRecord>({ open: false });
  return {
    record,
    /** Stops watching the draft. */
    unwatch: () => {},
    /** Cancels the running check's time limit. */
    clearLimit: () => {},
  };
}

const stores = new WeakMap<
  StudioDraft<LinesDraft>,
  ReturnType<typeof createStore>
>();

function storeFor(draft: StudioDraft<LinesDraft>) {
  const existing = stores.get(draft);
  if (existing) return existing;
  const store = createStore();
  stores.set(draft, store);
  return store;
}

export function feasibilityRecord(draft: StudioDraft<LinesDraft>) {
  return storeFor(draft).record;
}

/** Drops a running check without touching the last result or a failure. */
export function abortFeasibilityCheck(draft: StudioDraft<LinesDraft>) {
  const store = storeFor(draft);
  const { running, ...rest } = store.record.get();
  if (!running) return;
  store.clearLimit();
  running.request.abort();
  if (!rest.failure) store.unwatch();
  store.record.set(rest);
}

/** A changed request aborts the check for it and forgets its failure. */
function watch(draft: StudioDraft<LinesDraft>, body: string) {
  const store = storeFor(draft);
  store.unwatch();
  store.unwatch = draft.revision.subscribe(() => {
    if (feasibilityRequest(draft.revision.get().value) === body) return;
    abortFeasibilityCheck(draft);
    store.unwatch();
    const { last, open } = store.record.get();
    store.record.set({ open, ...(last && { last }) });
  });
}

export function runFeasibilityCheck(draft: StudioDraft<LinesDraft>) {
  const store = storeFor(draft);
  const { last, open, running } = store.record.get();
  if (running) return;
  const body = feasibilityRequest(draft.revision.get().value);
  const request = new AbortController();
  const kept = { open, ...(last && { last }) };
  store.record.set({ ...kept, running: { body, request } });
  watch(draft, body);

  const current = () => store.record.get().running?.request === request;
  function fail(message: string) {
    store.clearLimit();
    store.record.set({ ...kept, failure: { body, message } });
  }
  const limit = setTimeout(() => {
    fail("The check took longer than 15 seconds. Try again.");
    request.abort();
  }, timeLimit);
  store.clearLimit = () => clearTimeout(limit);

  void checkFeasibility(body, request.signal).then(
    (report) => {
      if (!current()) return;
      store.clearLimit();
      store.unwatch();
      const blocked = report.blockers.some((entry) => !entry.needsEvidence);
      store.record.set({
        open: store.record.get().open || blocked,
        last: { body, report },
      });
    },
    (error: unknown) => {
      if (!current()) return;
      fail(
        error instanceof Error ? error.message : "Feasibility check failed.",
      );
    },
  );
}

export function setFeasibilityDetails(
  draft: StudioDraft<LinesDraft>,
  open: boolean,
) {
  const record = feasibilityRecord(draft);
  record.set({ ...record.get(), open });
}

export type FeasibilityIcon =
  "passed" | "attention" | "failed" | "skipped" | "checking";

function describe(record: FeasibilityRecord, body: string) {
  const { last, running, failure } = record;
  if (running?.body === body) {
    return {
      state: "checking",
      icon: "checking",
      chip: "Checking feasibility…",
      sentence: "Checking the current game and targets…",
    } as const;
  }
  if (failure?.body === body) {
    return {
      state: "unavailable",
      icon: "attention",
      chip: "Feasibility unavailable",
      sentence: failure.message,
    } as const;
  }
  if (!last) {
    return {
      state: "unchecked",
      icon: "skipped",
      chip: "Feasibility not checked",
      sentence: "See whether this game can pay this mix before you search.",
    } as const;
  }
  if (last.body !== body) {
    return {
      state: "stale",
      icon: "attention",
      chip: "Feasibility out of date",
      sentence: "The game or mix changed after the last check.",
    } as const;
  }
  const { report } = last;
  const conflicts = report.blockers.filter((entry) => !entry.needsEvidence);
  if (conflicts.length) {
    return {
      state: "blocked",
      icon: "failed",
      chip: "Not feasible",
      sentence: `Generate can’t start until you fix ${conflicts.length} ${conflicts.length === 1 ? "conflict" : "conflicts"}.`,
      report,
    } as const;
  }
  if (report.method !== "enumerated" || report.blockers.length) {
    return {
      state: "estimated",
      icon: "skipped",
      chip: "Feasibility estimated",
      sentence:
        "Estimated only. No conflict found, but Generate has to prove some payouts.",
      report,
    } as const;
  }
  if (report.coverage.length) {
    return {
      state: "coverage",
      icon: report.coverage.some((gap) => gap.status === "exhausted")
        ? "attention"
        : "passed",
      chip: "Feasible, needs seeds",
      sentence:
        "This game can pay this mix. Generate still has to find the minimum seeds.",
      report,
    } as const;
  }
  return {
    state: "passed",
    icon: "passed",
    chip: "Feasible",
    sentence: "This game can pay this mix.",
    report,
  } as const;
}

/** What the header chip and the panel both say about the current draft. */
export function useFeasibility(draft: StudioDraft<LinesDraft>) {
  const record = useStudioValue(feasibilityRecord(draft));
  const { value } = useStudioValue(draft.revision);
  // Round targets are outside the request. They only change the wording.
  const payoutOnly = Boolean(
    resolveActiveTargets(value).mix.roundTargets?.length,
  );
  const status = describe(record, feasibilityRequest(value));
  const chip = !payoutOnly
    ? status.chip
    : status.state === "passed"
      ? "Payouts feasible"
      : status.state === "coverage"
        ? "Payouts need seeds"
        : status.chip;
  return {
    ...status,
    chip,
    payoutOnly,
    open: record.open,
    independent: value.source === "independent",
  };
}

export function feasibilityLabel(value: LinesDraft) {
  return resolveActiveTargets(value).mix.roundTargets?.length
    ? "Check payout feasibility"
    : "Check feasibility";
}
