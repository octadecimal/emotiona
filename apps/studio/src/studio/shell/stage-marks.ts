import { useEffect, useMemo, useReducer } from "react";
import { fitSession } from "../../fit/fit-session";
import { resolveActiveTargets } from "../../model/active-targets";
import { signal, useStudioValue } from "../../model/draft";
import type { StudioDraft } from "../../model/draft";
import type { LinesDraft } from "../../model/lines-draft";
import { stageOrder } from "../../model/registry";
import type {
  Stage,
  StageEvidence,
  StudioRegistry,
} from "../../model/registry";
import {
  currentRunDraft,
  runDraftKey,
  type RunDraftIdentity,
} from "../../runs/draft-identity";
import { matchRun } from "../../runs/draft-notice";
import { useOwnRun } from "../../runs/draft-runs";
import { useGenerationSelection } from "../../runs/selection";
import { useStudioSavedGameId } from "../../stage-kit/saved-game-id";

export interface StageMark {
  /** What replaces the stage's number. */
  readonly kind?: "done" | "dash" | "lock";
  readonly note?: string;
  readonly tone?: StageEvidence["tone"];
  /** The tooltip and description. A locked stage gives its own reason. */
  readonly detail?: string;
}

type StageMarks = Readonly<Record<Stage, StageMark>>;

export interface StageMarkInputs<Draft> {
  readonly draft: StudioDraft<Draft>;
  readonly registry: StudioRegistry<Draft>;
  readonly stage: Stage | undefined;
  readonly visited: readonly Stage[];
  /** The stage that owns the unapplied edit, if there is one. */
  readonly pendingStage: Stage | undefined;
  readonly stageLocked: (id: Stage) => boolean;
  readonly sandbox: boolean;
}

const none: StageMark = {};
const checking: StageMark = { detail: "Checking the result" };

function done(what: string): StageMark {
  return { kind: "done", detail: `Done: ${what}` };
}

function notDone(
  note: string,
  why: string,
  tone?: StageMark["tone"],
): StageMark {
  return { note, detail: `Not done: ${why}`, ...(tone && { tone }) };
}

function fromEvidence(evidence: StageEvidence | undefined): StageMark {
  if (!evidence) return none;
  const { done: isDone, note, tone, detail } = evidence;
  return isDone
    ? { kind: "done", detail }
    : { detail, ...(note && { note }), ...(tone && { tone }) };
}

/**
 * The mark a stage button shows. The open stage's own page says the rest, so
 * it keeps only "optional" and its lock.
 */
export function readStageMark(
  marks: StageMarks,
  id: Stage,
  ready: boolean,
  isCurrent: boolean,
): StageMark {
  if (!ready) return none;
  const mark = marks[id];
  if (!isCurrent || mark.kind === "lock") return mark;
  return id === "optimize" && mark.kind !== "done"
    ? { note: "optional", detail: "Optional" }
    : none;
}

function isLinesDraft(
  draft: StudioDraft<unknown>,
): draft is StudioDraft<LinesDraft> {
  const { value } = draft.revision.get();
  return (
    typeof value === "object" &&
    value !== null &&
    "symbols" in value &&
    "strips" in value &&
    "targets" in value
  );
}

/** Undefined while it resolves, and null when it cannot. */
type Identity = RunDraftIdentity | null | undefined;

/** The math, targets and wager that some drafts share, and their identity. */
interface Inputs {
  readonly key: string;
  readonly value: LinesDraft;
  identity: Identity;
}

/** Undo and redo bring back the same value, so its mark returns at once. */
const inputsOf = new WeakMap<LinesDraft, Inputs>();
const latestInputs = new WeakMap<StudioDraft<LinesDraft>, Inputs>();
/** Outlasts the gap between two frames of a drag, whose drafts nobody keeps. */
const identityDelay = 100;

/** Shares what `previous` knows with a draft that only its looks tell apart. */
function readInputs(value: LinesDraft, previous?: Inputs): Inputs {
  const known = inputsOf.get(value);
  if (known) return known;
  const key = runDraftKey(value);
  const inputs =
    previous?.key === key ? previous : { key, value, identity: undefined };
  inputsOf.set(value, inputs);
  return inputs;
}

async function identify(inputs: Inputs) {
  if (inputs.identity !== undefined) return;
  inputs.identity = await currentRunDraft(inputs.value).catch(() => null);
}

/** Feature targets are absent from a run's identity, which Generate relies on. */
function featureTargets(value: LinesDraft) {
  return JSON.stringify(
    resolveActiveTargets(value).mix.roundTargets ?? [],
    (_key, part: unknown) =>
      typeof part === "bigint" ? part.toString() : part,
  );
}

const neverApplied = signal<readonly LinesDraft[]>([]);

type Applied = "none" | "checking" | "changed" | "current";

/** The current draft's identity, and how it compares with this session's Applies. */
function useDraftIdentity(
  draft: StudioDraft<unknown>,
  hasResult: boolean,
): { current: Identity; applied: Applied } {
  const lines = isLinesDraft(draft) ? draft : undefined;
  useStudioValue(draft.revision);
  const { labels, position } = useStudioValue(draft.history);
  const appliedDrafts = useStudioValue(
    lines ? fitSession(lines).appliedDrafts : neverApplied,
  );
  const [, showIdentities] = useReducer((count: number) => count + 1, 0);
  const inHistory = labels
    .slice(0, position + 1)
    .includes("Apply candidate fit");

  const value = lines?.revision.get().value;
  let inputs: Inputs | undefined;
  if (lines && value && (hasResult || inHistory)) {
    inputs = readInputs(value, latestInputs.get(lines));
    latestInputs.set(lines, inputs);
  }

  useEffect(() => {
    if (!inputs) return;
    const unknown = [
      inputs,
      ...(inHistory ? appliedDrafts.map((applied) => readInputs(applied)) : []),
    ].filter(({ identity }) => identity === undefined);
    if (!unknown.length) return;
    let active = true;
    const timer = setTimeout(() => {
      void Promise.all(unknown.map(identify)).then(() => {
        if (active) showIdentities();
      });
    }, identityDelay);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [appliedDrafts, inHistory, inputs]);

  if (!lines) return { current: null, applied: "none" };
  const current = inputs?.identity;
  if (!value || !inHistory) return { current, applied: "none" };
  if (!current?.payoutPlan) return { current, applied: "checking" };
  const targets = featureTargets(value);
  const matches = appliedDrafts.some((applied) => {
    const identity = inputsOf.get(applied)?.identity;
    return (
      identity?.mathHash === current.mathHash &&
      identity.payoutPlan === current.payoutPlan &&
      featureTargets(applied) === targets
    );
  });
  if (matches) return { current, applied: "current" };
  return {
    current,
    applied: appliedDrafts.some((applied) => !inputsOf.get(applied)?.identity)
      ? "checking"
      : "changed",
  };
}

function useGenerateMark(current: Identity, sandbox: boolean): StageMark {
  const selection = useGenerationSelection();
  const savedGameId = useStudioSavedGameId();
  const run = selection?.current;
  const own = useOwnRun(run?.id);
  if (!selection || (selection.settled !== false && !run)) return none;
  const { settled, frozen, report, runLink = "unknown" } = selection;
  const link = sandbox || own ? "own" : runLink;
  if (
    settled === false ||
    link === "loading" ||
    frozen === undefined ||
    current === undefined ||
    (frozen !== null && !report)
  )
    return checking;
  if (typeof link !== "string") {
    if (link.gameId === null)
      return notDone("account run", "this result is not linked to this game");
    if (link.gameId !== savedGameId)
      return notDone("other game", "this result belongs to another game");
  }
  const match = matchRun(current, frozen);
  if (match === "changed")
    return notDone(
      "earlier version",
      "the game, targets or wager changed after this result",
    );
  if (link === "unknown" || match !== "matches" || !report)
    return notDone(
      "not confirmed",
      "Studio could not confirm this result for this game",
    );
  if (report.missingKeys > 0 || report.shortfalls.length > 0)
    return notDone("shortfall", "this result has a shortfall", "attention");
  return done("the result matches this game");
}

function optimizeMark(applied: Applied, passed: boolean): StageMark {
  if (applied === "current") return done("candidate applied");
  const note = "optional";
  if (!passed) return { note, detail: "Optional" };
  const detail = {
    none: "Optional: no candidate applied in this session",
    checking: "Optional",
    changed: "Optional: changed after a candidate was applied",
  }[applied];
  return { kind: "dash", note, detail };
}

/** Drafts whose Generate tick has shown, which passes the stages before it. */
const provenDrafts = new WeakSet<StudioDraft<unknown>>();

/**
 * What each stage can prove about the committed draft. The rail and the phone
 * bar call it themselves, so a new mark renders nothing else in the shell.
 */
export function useStageMarks<Draft>({
  draft,
  registry,
  stage,
  visited,
  pendingStage,
  stageLocked,
  sandbox,
}: StageMarkInputs<Draft>): StageMarks {
  const revision = useStudioValue(draft.revision);
  const hasResult = Boolean(useGenerationSelection()?.current);
  const { current, applied } = useDraftIdentity(draft, hasResult);
  const generate = useGenerateMark(current, sandbox);

  const proven = generate.kind === "done";
  useEffect(() => {
    if (proven) provenDrafts.add(draft);
  }, [draft, proven]);
  const reached =
    proven || provenDrafts.has(draft)
      ? stageOrder.indexOf("generate")
      : Math.max(
          ...[...visited, ...(stage ? [stage] : [])].map((id) =>
            stageOrder.indexOf(id),
          ),
        );
  const passed = (id: Stage) => reached > stageOrder.indexOf(id);

  const { game, targets } = registry.editors;
  const passedGame = passed("game");
  const passedTargets = passed("targets");
  // The revision stands for the draft each stage reads.
  const gameMark = useMemo(
    () => fromEvidence(passedGame ? game?.evidence?.(draft) : undefined),
    [draft, game, passedGame, revision],
  );
  const targetsMark = useMemo(
    () => fromEvidence(passedTargets ? targets?.evidence?.(draft) : undefined),
    [draft, passedTargets, revision, targets],
  );

  const marks: Record<Stage, StageMark> = {
    game: gameMark,
    targets: targetsMark,
    optimize: optimizeMark(applied, passed("optimize")),
    generate,
    analyze: none,
    export: none,
  };
  if (pendingStage)
    marks[pendingStage] = notDone(
      "unapplied edit",
      "unapplied edit",
      "attention",
    );
  for (const id of stageOrder)
    if (stageLocked(id)) marks[id] = { kind: "lock" };
  return marks;
}
