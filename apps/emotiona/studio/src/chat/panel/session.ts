// One draft's conversation: it sends a message, judges the reply and turns an
// award edit into an undo step, and goals into a proposal. It holds no React, so typing and
// waiting re-render only what shows them.

import { signal } from "../../model/draft";
import type { StudioDraft } from "../../model/draft";
import type { LinesDraft } from "../../model/lines-draft";
import { linesMode, modeLabel } from "../../model/mode-overrides";
import {
  changedKey,
  changedOf,
  highlightOf,
  previewOf,
} from "../../model/proposal-preview";
import { withinLimit } from "../../generation/requested-budget";
import { awardEdits } from "../award-edit";
import type { AwardChange, PlannedChange } from "../award-edit";
import type {
  AwardEdit,
  Exchange,
  Goal,
  Reply,
  RetryReason,
} from "../contract";
import { buildRequest, describeGame, targets } from "../describe-game";
import { draftFingerprint } from "../draft-fingerprint";
import { checkChoice, checkEdit, choiceLabel } from "../exact-check";
import type { EditOutcome } from "../exact-check";
import { buildNewGame } from "../new-game";
import type { BuiltGame, NewGameReply, NotBuilt } from "../new-game";
import {
  isOutOfDate,
  proposeGoals,
  recalculate as recalculateProposal,
} from "../proposal";
import type { Proposal, ProposalOutcome } from "../proposal";
import { readReply } from "../validate";
import type { Route } from "./account";
import { answerQuestion, sayLines } from "./answer";
import type { Answer, Subject } from "./answer";
import { postChat } from "./client";
import * as copy from "./copy";
import type { Failure } from "./failure";
import {
  featureNames,
  newGameFigures,
  newGameName,
  newGameSummary,
  readCreationTarget,
  replacedLines,
} from "./new-game-view";
import {
  describeProposal,
  proposalDisplay,
  proposalName,
  rtpTarget,
} from "./proposal-view";
import type { ProposalDetails, ProposalDisplay } from "./proposal-view";

/** A little over the service's 75 seconds, in case no answer ever comes. */
const giveUpAfter = 80_000;
/** Stands in for what isn't typed yet, to size a message. */
const typicalMessage = "make the game more volatile and keep its RTP";

type Revision = ReturnType<StudioDraft<LinesDraft>["revision"]["get"]>;

export interface AwardRow {
  readonly name: string;
  readonly before: string;
  readonly after: string;
}

export interface Figure {
  readonly label: string;
  readonly before: string;
  readonly after: string;
}

/** Where an applied change sits in the undo history. */
export interface UndoPoint {
  readonly before: Revision;
  readonly applied: Revision;
  readonly index: number;
  /** Another change has taken its place in that history. */
  readonly replaced: boolean;
}

export interface NoteEntry {
  readonly point?: UndoPoint;
  readonly kind: "note";
  readonly id: number;
  readonly title: string;
  readonly rows: readonly AwardRow[];
  /** Empty when Studio can't measure this game instantly. */
  readonly figures: readonly Figure[];
  readonly estimate: boolean;
  readonly rtp: string | null;
  /** The instant RTP, in percent, when it is off the target. */
  readonly natural: number | null;
  readonly lock: string;
  /** The first award, for Show in paytable. */
  readonly cell: Pick<AwardChange, "symbolId" | "count" | "modeId">;
  readonly summary: string;
}

/** A complete candidate that waits for Apply, and what became of it. */
export interface ProposalEntry {
  readonly kind: "proposal";
  readonly id: number;
  readonly title: string;
  readonly proposal: Proposal;
  readonly details: ProposalDetails;
  /** Why an edit the person asked for was not applied at once. */
  readonly reasons: readonly string[];
  readonly status: "waiting" | "applied" | "discarded" | "replaced";
  readonly applied?: UndoPoint;
  readonly recalculating?: boolean;
  readonly summary: string;
}

/**
 * A whole game Studio built from a description. It isn't made from the open
 * game, so changes there never put it out of date. Once settled it keeps only
 * its name.
 */
export type NewGameEntry = {
  readonly kind: "new-game";
  readonly id: number;
  readonly name: string;
  readonly summary: string;
} & (
  | {
      readonly status: "waiting";
      readonly game: BuiltGame;
      readonly recipe?: NewGameReply;
    }
  | {
      readonly status: "created" | "created-on-home" | "replaced" | "discarded";
    }
);

/** The draft and next step at the moment it was created from Home. */
export interface CreatedGameEntry {
  readonly kind: "created-game";
  readonly id: number;
  readonly name: string;
  readonly figures: readonly Figure[];
  readonly estimate: boolean;
  readonly targetRtp: string | null;
  readonly features: readonly string[];
  readonly summary: string;
}

/** The open game was replaced by a described one, as one undo step. */
export interface ReplacedEntry {
  readonly point?: UndoPoint;
  readonly kind: "replaced";
  readonly id: number;
  /** The open game's name, which stays. */
  readonly name: string;
  readonly lines: readonly string[];
  readonly figures: readonly Figure[];
  readonly estimate: boolean;
  /** The instant RTP, in percent, when it is off the target. */
  readonly natural: number | null;
}

export interface InfoEntry {
  readonly kind: "info";
  readonly id: number;
  readonly text: string;
  readonly note?: string;
  /** The words to send again, when the source failed. */
  readonly again?: string;
  readonly failure?: Failure;
  /** The starter game to offer, when Studio can't build the one described. */
  readonly starter?: NotBuilt["template"];
  readonly summary?: string;
}

/** Studio's figures for a question. There is nothing to undo. */
export interface AnswerEntry extends Answer {
  readonly kind: "answer";
  readonly id: number;
  readonly summary: string;
}

/** Award values to pick from, for a request that could mean several. */
export interface ChoiceEntry {
  readonly kind: "choice";
  readonly id: number;
  readonly title: string;
  readonly choices: readonly {
    /** Studio's own words for what the choice holds. */
    readonly label: string;
    readonly edits: readonly AwardEdit[];
  }[];
  readonly symbolIds: ReadonlyMap<string, string>;
  /** The fingerprint of the draft they were offered for. */
  readonly base: string;
  readonly restored?: true;
  readonly picked: number | "none" | null;
  readonly summary: string;
}

/** A long run, which the person starts on its own stage. */
export interface HandoffEntry {
  readonly kind: "handoff";
  readonly id: number;
  readonly stage: "generate" | "optimize";
  /** Rounds for Generate's search. Null when the person gave none. */
  readonly budget: number | null;
  /** They asked for more rounds than Generate can search. */
  readonly cut: boolean;
  readonly lines: readonly string[];
  readonly summary: string;
}

export interface UserEntry {
  readonly kind: "user";
  readonly id: number;
  readonly text: string;
  /** What the model is told instead, when the text holds a game's own words. */
  readonly told?: string;
}

/** A waiting card whose executable contents must be built again in Studio. */
export interface SavedCard {
  readonly kind: "saved-card";
  readonly id: number;
  readonly title: string;
  readonly base?: string;
  readonly display?: ProposalDisplay;
  readonly reply: Extract<Reply, { kind: "goals" | "choice" | "new-game" }>;
  readonly refs: readonly (readonly [string, string])[];
  readonly reasons: readonly string[];
  readonly summary: string;
  readonly rebuilding?: boolean;
}

export interface PastProposal {
  readonly kind: "past-proposal";
  readonly id: number;
  readonly title: string;
  readonly what: string;
  readonly status: Exclude<ProposalEntry["status"], "waiting">;
  readonly figures: readonly Figure[];
  readonly estimate: boolean;
  readonly summary: string;
}

export type Entry = (
  | UserEntry
  | NoteEntry
  | ProposalEntry
  | NewGameEntry
  | CreatedGameEntry
  | ReplacedEntry
  | InfoEntry
  | AnswerEntry
  | ChoiceEntry
  | HandoffEntry
  | SavedCard
  | PastProposal
) & {
  /** What the source says it charged for this reply, in US dollars. */
  readonly cost?: number;
};

export interface Waiting {
  readonly message: string;
  readonly since: number;
  readonly source: Route["source"];
  /** A cancel may not stop the charge. */
  readonly mayCost: boolean;
}

/** A message on its way, and what its replies have cost so far. */
interface Running extends AbortController {
  cost: number;
}

export type UndoState = "undo" | "redo" | "buried" | "undone";

/** What the note's undo button can still do. */
export function undoState(
  note: UndoPoint,
  revision: Revision,
  position: number,
): UndoState {
  if (revision === note.applied) return "undo";
  if (note.replaced) return "undone";
  if (position === note.index - 1 && revision === note.before) return "redo";
  return position >= note.index ? "buried" : "undone";
}

const awardText = (award: string | null) =>
  award === null ? "Off" : `${award}×`;

export const rowsOf = (
  draft: LinesDraft,
  changes: readonly AwardChange[],
): AwardRow[] =>
  changes.map(({ symbol, count, modeId, before, after }) => ({
    name: `${modeId === linesMode.id ? "" : `${modeLabel(draft, modeId)}: `}${count} × ${symbol}`,
    before: awardText(before.award),
    after: awardText(after.award),
  }));

export function changeTitle(
  verb: string,
  draft: LinesDraft,
  changes: readonly AwardChange[],
) {
  return changes.length === 1
    ? `${verb} ${rowsOf(draft, changes)[0]?.name ?? "award"}`
    : `${verb} ${changes.length} awards`;
}

/** What the model is told later. Symbols go by reference, never by name. */
const editsText = (edits: readonly AwardEdit[]) =>
  `${edits
    .map(
      ({ symbol, count, award, mode }) =>
        `${symbol}${mode ? ` in ${mode}` : ""}: ${count} matches now pay ${award}`,
    )
    .join("; ")}.`;

const editsSummary = (verb: string, edits: readonly AwardEdit[]) =>
  `${verb} ${editsText(edits)}`;

const percent = (fraction: number) => `${(fraction * 100).toFixed(2)}%`;

/** Nothing when Studio can't measure the game as it is after the change. */
function figuresOf({ before, after }: PlannedChange["figures"]): Figure[] {
  if (!after) return [];
  const unmeasured = "Not measured";
  return [
    {
      label: "Natural RTP",
      before: before ? percent(before.rtp) : unmeasured,
      after: percent(after.rtp),
    },
    {
      label: "Hit rate",
      before: before ? percent(before.hitRate) : unmeasured,
      after: percent(after.hitRate),
    },
    {
      label: "Volatility σ",
      before: before ? `${before.volatility.toFixed(2)}×` : unmeasured,
      after: `${after.volatility.toFixed(2)}×`,
    },
  ];
}

const wordsOf = (reply: Exclude<Reply, { readonly kind: "edit" }>) =>
  reply.say
    .map((segment) => (segment.kind === "words" ? segment.words : "…"))
    .join(" ");

function buildChoices(
  options: readonly { readonly edits: readonly AwardEdit[] }[],
  value: LinesDraft,
  symbolIds: ReadonlyMap<string, string>,
) {
  const found = new Map<string, readonly AwardEdit[]>();
  for (const { edits } of options) {
    const { kind } = checkChoice({
      edits,
      draft: value,
      symbolIds,
      pendingEdit: false,
      changed: false,
    });
    const label = choiceLabel(edits, value, symbolIds);
    if (label !== null && (kind === "apply" || kind === "proposal"))
      found.set(label, edits);
  }
  return [...found].map(([label, edits]) => ({ label, edits }));
}
/** Whether the game is no longer the one the choices were offered for. */
export const choiceStale = (card: ChoiceEntry, draft: LinesDraft) =>
  draftFingerprint(draft) !== card.base;

type OpenDraft = StudioDraft<LinesDraft> | null;

export function createChatSession<Draft extends OpenDraft>(
  open: Draft,
  gameName: () => string,
  /** How a message goes now. Null leaves it to the service. */
  route: () => Route | null = () => null,
  /** Told which of OpenRouter's models gave each reply. */
  answeredBy: (model: string | null) => void = () => {},
) {
  const draft: OpenDraft = open;
  const entries = signal<readonly Entry[]>([]);
  const busy = signal<Waiting | null>(null);
  const changes = signal(0);
  function publish(next: readonly Entry[], durable = true) {
    entries.set(next);
    if (durable) changes.set(changes.get() + 1);
  }
  let nextId = 1;
  let priorCost = 0;
  let running: Running | undefined;

  const preview = draft && previewOf(draft);
  const highlight = draft && highlightOf(draft);
  /** Recalculations on their way, given up with the conversation. */
  let recalculating = new AbortController();

  draft?.history.subscribe(() => {
    const revision = draft.revision.get();
    const { position } = draft.history.get();
    const gone = (point: UndoPoint) =>
      !point.replaced &&
      revision.id > point.applied.id &&
      position <= point.index;
    const mark = (entry: Entry): Entry => {
      if (
        (entry.kind === "note" || entry.kind === "replaced") &&
        entry.point &&
        gone(entry.point)
      )
        return { ...entry, point: { ...entry.point, replaced: true } };
      if (entry.kind === "proposal" && entry.applied && gone(entry.applied))
        return { ...entry, applied: { ...entry.applied, replaced: true } };
      return entry;
    };
    const next = entries.get().map(mark);
    if (next.some((entry, index) => entry !== entries.get()[index]))
      publish(next);
  });

  // A preview of a proposal the game has moved past shows nothing until it is
  // recalculated.
  draft?.revision.subscribe(() => {
    highlight?.set(null);
    const shown = preview?.get();
    if (shown) show(shown.id);
  });

  const add = (entry: Entry) => publish([...entries.get(), entry]);
  const swap = (id: number, entry: Entry, durable = true) =>
    publish(
      entries.get().map((item) => (item.id === id ? entry : item)),
      durable,
    );
  const info = (
    text: string,
    more: Omit<InfoEntry, "kind" | "id" | "text"> = {},
  ): InfoEntry => ({ kind: "info", id: nextId++, text, ...more });

  const charged = (entry: Entry, { cost }: Running): Entry =>
    cost > 0 ? { ...entry, cost } : entry;

  const waiting = (id: number) => {
    const entry = entries.get().find((item) => item.id === id);
    return entry?.kind === "proposal" && entry.status === "waiting"
      ? entry
      : undefined;
  };

  const waitingGame = (id: number) => {
    const entry = entries.get().find((item) => item.id === id);
    return entry?.kind === "new-game" && entry.status === "waiting"
      ? entry
      : undefined;
  };

  /** The described game was created, replaced this one, or was let go. */
  function settleGame(
    { id, name, summary, cost }: NewGameEntry & Pick<Entry, "cost">,
    status: Exclude<NewGameEntry["status"], "waiting">,
  ) {
    swap(id, {
      kind: "new-game",
      id,
      name,
      status,
      summary,
      ...(cost !== undefined && { cost }),
    });
  }

  function endPreview(id?: number) {
    if (id === undefined || preview?.get()?.id === id) preview?.set(null);
  }

  /** Publishes the preview of a waiting proposal, as the game now stands. */
  function show(id: number) {
    if (!draft || !preview) return;
    const card = waiting(id);
    if (!card) return endPreview(id);
    const { proposal } = card;
    // Changes to the reels alone have nothing to draw.
    if (proposal.awards.length === 0 && !proposal.targetsChanged)
      return endPreview(id);
    const stale = isOutOfDate(proposal, draft.revision.get().value);
    const shown = preview.get();
    if (shown?.id === id && shown.stale === stale) return;
    preview.set({
      id,
      title: card.title,
      stale,
      awards: proposal.awards,
      targets: proposal.targetsChanged ? proposal.candidate : null,
      payoutWarnings: proposal.payoutWarnings,
      apply: () => apply(id),
      end: () => endPreview(id),
      recalculate: () => recalculate(id),
    });
  }

  /** Where an edit just made sits in the undo history. */
  function step(
    draft: StudioDraft<LinesDraft>,
    label: string,
    next: LinesDraft,
  ): UndoPoint {
    draft.finishEdit();
    const before = draft.revision.get();
    draft.edit(label, () => next);
    return {
      before,
      applied: draft.revision.get(),
      index: draft.history.get().position,
      replaced: false,
    };
  }

  function apply(id: number) {
    const card = waiting(id);
    // Applying over an unapplied inspector edit would lose it.
    if (!draft || !card || draft.pending.get()) return;
    draft.finishEdit();
    const { proposal } = card;
    if (isOutOfDate(proposal, draft.revision.get().value)) return;
    const applied = step(draft, proposal.label, proposal.candidate);
    changedOf(draft).set({
      revision: applied.applied.id,
      awards: new Set(
        proposal.awards.map(({ modeId, symbolId, count }) =>
          changedKey(modeId, symbolId, count),
        ),
      ),
    });
    endPreview(id);
    swap(id, {
      ...card,
      status: "applied",
      applied,
      summary: card.summary.replace("Proposed, not applied:", "Applied:"),
    });
  }

  /**
   * Puts the described game in the open one's place. It needs no fresh check: it
   * doesn't build on the open game, and Undo restores that as it is now.
   */
  function replaceGame(id: number) {
    const card = waitingGame(id);
    // Replacing the game under an unapplied inspector edit would lose it.
    if (!draft || !card || draft.pending.get()) return;
    const { game } = card;
    const point = step(draft, "Chat: replaced the game", game.draft);
    // A saved game keeps its content until the person saves this one over it.
    draft.holdSaving("replaced");
    const { natural, targets: asked } = game.figures;
    const off =
      natural &&
      asked &&
      copy.rtpNote(natural.rtp * 100, Number.parseFloat(asked.rtp)) !== null;
    settleGame(
      {
        ...card,
        summary: card.summary.replace(copy.notCreated, copy.replacedWith),
      },
      "replaced",
    );
    add({
      kind: "replaced",
      id: nextId++,
      name: gameName(),
      lines: replacedLines(point.before.value, point.applied.value),
      figures: figuresOf({
        before: describeGame(point.before.value, null).game.figures,
        after: natural,
      }),
      estimate: natural?.estimate ?? false,
      natural: off ? natural.rtp * 100 : null,
      point,
    });
  }

  /** The game a reply describes, or why Studio can't build it. */
  async function describe(
    reply: NewGameReply,
    signalled: AbortSignal,
  ): Promise<Entry | undefined> {
    const outcome = await buildNewGame(reply, { signal: signalled });
    if (outcome.kind === "cancelled") return undefined;
    if (outcome.kind === "refused")
      return info(outcome.reason, {
        note: copy.nothingChanged,
        starter: outcome.template,
        summary: outcome.reason,
      });
    return {
      kind: "new-game",
      id: nextId++,
      name: newGameName(outcome),
      status: "waiting",
      game: outcome,
      recipe: { ...reply, say: [] },
      summary: `${copy.notCreated} ${newGameSummary(reply)}`,
    };
  }

  /**
   * A proposal from the game as it is now, or the words for why there is none.
   * Nothing when it was given up.
   */
  async function propose(
    make: (value: LinesDraft) => Promise<ProposalOutcome>,
    { summary, reasons = [] }: { summary: string; reasons?: string[] },
  ): Promise<Entry | undefined> {
    if (!draft) return undefined;
    const value = draft.revision.get().value;
    const outcome = await make(value);
    if (outcome.kind === "cancelled") return undefined;
    if (outcome.kind !== "proposal")
      return info(outcome.message, {
        note: copy.nothingChanged,
        summary: outcome.message,
      });
    const { title, label } = proposalName(value, outcome);
    return {
      kind: "proposal",
      id: nextId++,
      title,
      proposal: { ...outcome, label },
      details: describeProposal(value, outcome, reasons),
      reasons,
      status: "waiting",
      summary,
    };
  }

  const fromGoals = (
    goals: readonly Goal[],
    symbolIds: ReadonlyMap<string, string>,
    signalled: AbortSignal,
    more: { summary: string; reasons?: string[] },
  ) =>
    propose(
      (value) => proposeGoals(value, goals, symbolIds, { signal: signalled }),
      more,
    );

  async function recalculate(id: number) {
    const card = waiting(id);
    if (!card || card.recalculating) return;
    swap(id, { ...card, recalculating: true });
    const { signal: signalled } = recalculating;
    const next = await propose(
      (value) =>
        recalculateProposal(card.proposal, value, { signal: signalled }),
      { summary: card.summary },
    );
    const still = waiting(id);
    if (signalled.aborted || !still) return;
    // Only a new proposal takes the card's place: without one it stays, to be
    // discarded or tried again.
    if (next?.kind !== "proposal") {
      swap(id, { ...still, recalculating: false });
      if (next) add(next);
      return;
    }
    // Asked now: the preview may have ended or moved while Studio worked.
    const previewed = preview?.get()?.id === id;
    swap(id, { ...still, status: "replaced", recalculating: false });
    add(next);
    if (!previewed) return;
    endPreview(id);
    show(next.id);
  }

  /** Commits a planned change and returns the note that reports it. */
  function commit(
    id: number,
    plan: Omit<PlannedChange, "kind">,
    edits: readonly AwardEdit[],
  ): Entry {
    const [cell] = plan.changes;
    if (!draft || !cell) return info(copy.nothingChanged);
    const point = step(draft, plan.label, plan.draft);
    const { applied } = point;
    const figures = plan.figures;
    const target = targets(applied.value)?.rtp;
    const rtp =
      figures.after && target
        ? copy.rtpNote(figures.after.rtp * 100, Number.parseFloat(target))
        : null;
    return {
      kind: "note",
      id,
      title: changeTitle("Changed", applied.value, plan.changes),
      rows: rowsOf(applied.value, plan.changes),
      figures: figuresOf(figures),
      estimate: figures.after?.estimate ?? false,
      rtp,
      natural: rtp && figures.after ? figures.after.rtp * 100 : null,
      lock: copy.lockNote(
        rowsOf(applied.value, plan.changes).map(({ name }) => name),
      ),
      cell,
      point,
      summary: editsSummary("Changed", edits),
    };
  }

  /** What an award edit leads to once Studio has judged it. */
  async function settle(
    outcome: EditOutcome,
    edits: readonly AwardEdit[],
    symbolIds: ReadonlyMap<string, string>,
    signalled: AbortSignal,
  ): Promise<Entry | undefined> {
    switch (outcome.kind) {
      case "apply":
        return commit(nextId++, outcome, edits);
      case "proposal":
        return fromGoals([{ goal: "awards", edits }], symbolIds, signalled, {
          summary: editsSummary("Proposed, not applied:", edits),
          reasons: outcome.reasons.map(({ text }) => text),
        });
      default:
        return info(outcome.message, { summary: outcome.message });
    }
  }

  /**
   * The last applied proposal that is still in effect, and what it changed. A
   * described game that took this one's place is one too.
   */
  function lastApplied(): Subject["earlier"] {
    if (!draft) return null;
    const revision = draft.revision.get();
    const { position } = draft.history.get();
    for (const entry of [...entries.get()].reverse()) {
      const [title, point] =
        entry.kind === "proposal"
          ? [entry.title, entry.applied]
          : entry.kind === "replaced"
            ? [copy.replacedGame, entry.point]
            : [];
      if (!title || !point) continue;
      const state = undoState(point, revision, position);
      if (state === "undo" || state === "buried")
        return { title, draft: point.before.value };
    }
    return null;
  }

  /** The choices the game can take, or the words for why there are none. */
  function offer(
    reply: Extract<Reply, { readonly kind: "choice" }>,
    subject: Subject,
  ): Entry {
    const { draft: value, symbolIds } = subject;
    const choices = buildChoices(reply.choices, value, symbolIds);
    if (choices.length === 0)
      return info(copy.noChoice, { summary: copy.noChoice });
    return {
      kind: "choice",
      id: nextId++,
      title: sayLines(reply.say, subject).join(" ") || copy.whichOne,
      choices,
      symbolIds,
      base: draftFingerprint(value),
      picked: null,
      summary: `${wordsOf(reply)} Offered: ${choices.map(({ edits }) => editsText(edits)).join(" | ")}`,
    };
  }

  /** A reply that proposes nothing: an answer, choices, a stage or a refusal. */
  function respond(
    reply: Exclude<Reply, { readonly kind: "edit" | "goals" | "new-game" }>,
    subject: Subject,
    message: string,
  ): Entry {
    const words = wordsOf(reply);
    switch (reply.kind) {
      case "answer":
        return {
          kind: "answer",
          id: nextId++,
          ...answerQuestion(
            reply,
            subject,
            draft?.revision.get().value !== subject.draft,
            message,
          ),
          summary: words,
        };
      case "choice":
        return offer(reply, subject);
      case "handoff": {
        const { stage, budget } = reply;
        return {
          kind: "handoff",
          id: nextId++,
          stage,
          ...(stage === "generate" && budget !== null
            ? withinLimit(budget)
            : { budget: null, cut: false }),
          lines: sayLines(reply.say, subject),
          summary: `Offered to open ${stage}. Nothing started.`,
        };
      }
      default: {
        const said = sayLines(reply.say, subject).join(" ");
        return said
          ? info(said, { note: copy.nothingChanged, summary: words })
          : info(copy.nothingChanged, { summary: copy.nothingChanged });
      }
    }
  }

  function history(): Exchange[] {
    const exchanges: Exchange[] = [];
    let message: string | undefined;
    for (const entry of entries.get()) {
      if (entry.kind === "user") message = entry.told ?? entry.text;
      else if (entry.kind === "new-game" && entry.status === "created-on-home")
        continue; // The creation card below carries this exchange's summary.
      else if (message !== undefined && "summary" in entry && entry.summary) {
        exchanges.push({ message, reply: entry.summary });
        message = undefined;
      }
    }
    return exchanges;
  }

  /** The reply to one message as the entry that answers it. */
  async function ask(
    message: string,
    past: readonly Exchange[],
    turn: Running,
    sentBy: Route | null,
  ): Promise<Entry | undefined> {
    const { signal: signalled } = turn;
    const sent = draft?.revision.get().value;
    const earlier = lastApplied();
    let retry: RetryReason | null = null;
    for (;;) {
      const built = buildRequest({
        message,
        history: past,
        open: sent ? { draft: sent, name: gameName() } : null,
        source: sentBy?.source ?? null,
        retry,
      });
      if (!built.ok) return info(copy.failures[built.problem]);
      const response = await postChat(built.body, signalled);
      if (signalled.aborted) return undefined;
      if (!response) return info(copy.unreachable, { again: message });
      if (response.status === "error")
        return info(copy.failures[response.error], {
          again: message,
          failure: {
            error: response.error,
            resetsAt: response.resetsAt,
            route: sentBy,
          },
        });
      if (response.source === "openrouter") answeredBy(response.model);
      const cost = Number(response.cost);
      if (cost > 0) turn.cost += cost;
      const read = readReply(response.reply, built.request.game);
      if (!read.ok) {
        if (retry)
          return info(
            !sent && read.problem === "unknown-reference"
              ? copy.noOpenGame
              : copy.notUnderstood,
          );
        retry = read.problem;
        continue;
      }
      if (read.reply.kind === "new-game")
        return describe(read.reply, signalled);
      if (!draft || !sent) {
        const words = "say" in read.reply ? wordsOf(read.reply) : "";
        return info(words || copy.noOpenGame, {
          summary: words || copy.noOpenGame,
        });
      }
      const edits = awardEdits(read.reply);
      if (!edits) {
        if (read.reply.kind === "goals") {
          const { goals } = read.reply;
          return fromGoals(goals, built.symbolIds, signalled, {
            summary: `Proposed, not applied: ${goals.map((goal) => JSON.stringify(goal)).join(" ")}`,
          });
        }
        const reply = read.reply as Exclude<
          Reply,
          { readonly kind: "edit" | "goals" | "new-game" }
        >;
        return respond(
          reply,
          {
            draft: sent,
            symbolIds: built.symbolIds,
            earlier,
          },
          message,
        );
      }
      const outcome = checkEdit({
        message,
        edits,
        draft: draft.revision.get().value,
        symbolIds: built.symbolIds,
        pendingEdit: draft.pending.get(),
        changed: draft.revision.get().value !== sent,
      });
      return settle(outcome, edits, built.symbolIds, signalled);
    }
  }

  /** Takes one message and answers it. False while another is running. */
  async function run(
    message: string,
    answer: (turn: Running) => Promise<Entry | undefined>,
    { sentBy = null, told }: { sentBy?: Route | null; told?: string } = {},
  ): Promise<boolean> {
    if (!message || running) return false;
    const abort: Running = Object.assign(new AbortController(), { cost: 0 });
    running = abort;
    add({
      kind: "user",
      id: nextId++,
      text: message,
      ...(told !== undefined && { told }),
    });
    busy.set({
      message,
      since: Date.now(),
      source: sentBy?.source ?? null,
      mayCost: sentBy?.source === "openrouter" && sentBy.free !== true,
    });
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      abort.abort();
    }, giveUpAfter);
    try {
      const entry = await answer(abort);
      if (entry && !abort.signal.aborted) add(charged(entry, abort));
      else if (late && running === abort)
        add(
          charged(info(copy.failures["timed-out"], { again: message }), abort),
        );
    } catch {
      if (running === abort) add(info(copy.nothingChanged));
    } finally {
      clearTimeout(timer);
      if (running === abort) {
        running = undefined;
        busy.set(null);
      }
    }
    return true;
  }

  /** False when the message wasn't taken: empty, or one is still running. */
  function send(text: string): Promise<boolean> {
    const message = text.trim();
    const past = history();
    const sentBy = route();
    return run(message, (turn) => ask(message, past, turn, sentBy), {
      sentBy,
    });
  }

  /** The person gave the message up, for a reason that `text` says. */
  function giveUp(text: string) {
    if (!running) return;
    const turn = running;
    stop();
    add(charged(info(text), turn));
  }

  function decline(card: ChoiceEntry & Pick<Entry, "cost">) {
    if (card.picked !== null || running) return;
    publish([
      ...entries
        .get()
        .map((entry): Entry =>
          entry.id === card.id ? { ...card, picked: "none" } : entry,
        ),
      { kind: "user", id: nextId++, text: copy.declined },
      info(copy.nothingChanged, { summary: copy.nothingChanged }),
    ]);
  }

  /**
   * Takes one of a card's choices, once, and only for the game it was offered
   * for. It then goes the way of a typed edit.
   */
  async function choose(id: number, pick: number | "none") {
    if (!draft) return;
    const card = entries.get().find((entry) => entry.id === id);
    if (card?.kind !== "choice" || card.picked !== null || running) return;
    if (pick === "none") return decline(card);
    const chosen = card.choices[pick];
    if (!chosen || choiceStale(card, draft.revision.get().value)) return;
    const { label, edits } = chosen;
    const { symbolIds } = card;
    swap(id, { ...card, picked: pick });
    await run(
      label,
      ({ signal: signalled }) =>
        settle(
          checkChoice({
            edits,
            draft: draft.revision.get().value,
            symbolIds,
            pendingEdit: draft.pending.get(),
            changed: false,
          }),
          edits,
          symbolIds,
          signalled,
        ),
      { told: `Chose: ${editsText(edits)}` },
    );
  }

  function stop() {
    running?.abort();
    running = undefined;
    busy.set(null);
  }

  /** The conversation ends, and with it everything that waits on it. */
  function end() {
    stop();
    recalculating.abort();
    recalculating = new AbortController();
    endPreview();
    highlight?.set(null);
  }

  /** Rebuild a saved card. Loading never applies an edit. */
  async function rebuild(id: number, automatic = false) {
    if (!draft) return;
    const card = entries.get().find((entry) => entry.id === id);
    if (!card) return;
    const saved = recoveryRecipe(card);
    if (!saved || saved.rebuilding) return;
    const value = draft.revision.get().value;
    const fingerprint = draftFingerprint(value);
    const { reply } = saved;
    const usesOpenGame = reply.kind !== "new-game";
    if (automatic && usesOpenGame && saved.base !== fingerprint) return;
    const symbolIds = new Map(saved.refs);
    const { signal } = recalculating;
    swap(id, { ...saved, rebuilding: true }, false);
    let next: Entry | undefined;
    if (reply.kind === "goals") {
      next = await fromGoals(reply.goals, symbolIds, signal, {
        summary: saved.summary,
        reasons: [...saved.reasons],
      });
    } else if (reply.kind === "new-game") {
      next = await describe(reply, signal);
    } else {
      const choices = buildChoices(reply.choices, value, symbolIds);
      if (choices.length > 0) {
        next = {
          kind: "choice",
          id,
          title: saved.title,
          choices,
          symbolIds,
          base: fingerprint,
          picked: null,
          restored: true,
          summary: saved.summary,
        };
      }
    }
    if (
      signal.aborted ||
      !entries
        .get()
        .some(
          (entry) =>
            entry.id === id && entry.kind === "saved-card" && entry.rebuilding,
        )
    )
      return;
    if (
      (usesOpenGame &&
        draftFingerprint(draft.revision.get().value) !== fingerprint) ||
      !next ||
      next.kind === "info"
    ) {
      swap(id, card, false);
      if (!automatic)
        add(
          next?.kind === "info"
            ? next
            : info("Studio could not recalculate this card."),
        );
      return;
    }
    swap(
      id,
      { ...next, id, ...(card.cost !== undefined && { cost: card.cost }) },
      !automatic,
    );
  }

  function acceptConversation(
    incoming: readonly Entry[],
    spentBefore = 0,
    durable = true,
  ) {
    end();
    priorCost = spentBefore;
    nextId = incoming.reduce((max, { id }) => Math.max(max, id), 0) + 1;
    publish(incoming, durable);
  }

  return {
    draft: open,
    entries,
    changes,
    busy,
    send,
    cancel() {
      giveUp(busy.get()?.mayCost ? copy.cancelledPaid : copy.cancelled);
    },
    /** The account disconnected OpenRouter, so nothing more is asked of it. */
    disconnected() {
      if (busy.get()?.source === "openrouter")
        giveUp(copy.cancelledByDisconnect);
    },
    /** Something Studio says by itself. The model isn't told. */
    tell(text: string) {
      add(info(text));
    },
    /** What the source says this conversation cost so far, in US dollars. */
    spent: () =>
      entries.get().reduce((sum, { cost = 0 }) => sum + cost, priorCost),
    spentBefore: () => priorCost,
    /** How long the next message is, all told. Null when it can't be sent. */
    characters(): number | null {
      const built = buildRequest({
        message: typicalMessage,
        history: history(),
        open: draft
          ? { draft: draft.revision.get().value, name: gameName() }
          : null,
        source: null,
        retry: null,
      });
      return built.ok ? built.body.length : null;
    },
    /** The game closed: whatever is still on its way is ignored. */
    dispose: end,
    acceptConversation,
    rebuild,
    newChat() {
      end();
      priorCost = 0;
      publish([]);
    },
    apply,
    choose,
    recalculate,
    /** The Targets panel's Rebalance, as a proposal. The model isn't asked. */
    rebalance() {
      if (!draft) return Promise.resolve(false);
      const value = draft.revision.get().value;
      const { game, symbolIds } = describeGame(value, null);
      const target = game.targets ? rtpTarget(game.targets.rtp) : "target";
      return run(`Rebalance to ${target}`, ({ signal: signalled }) =>
        fromGoals([{ goal: "rebalance" }], symbolIds, signalled, {
          summary: "Proposed, not applied: a rebalance.",
        }),
      );
    },
    togglePreview(id: number) {
      if (preview?.get()?.id === id) endPreview(id);
      else show(id);
    },
    replaceGame,
    /** The host opened the described game as a new one. */
    markCreated(id: number) {
      const card = waitingGame(id);
      if (!card) return;
      settleGame(
        {
          ...card,
          summary: card.summary.replace(copy.notCreated, copy.createdFrom),
        },
        draft ? "created" : "created-on-home",
      );
    },
    discard(id: number) {
      const saved = entries.get().find((entry) => entry.id === id);
      if (saved?.kind === "choice") return decline(saved);
      if (saved?.kind === "saved-card") {
        const next: Entry =
          saved.reply.kind === "new-game"
            ? {
                kind: "new-game",
                id,
                name: saved.title,
                status: "discarded",
                summary: saved.summary,
              }
            : {
                kind: "past-proposal",
                id,
                title: saved.title,
                what: saved.title,
                status: "discarded",
                figures: [],
                estimate: false,
                summary: saved.summary,
              };
        swap(id, {
          ...next,
          ...(saved.cost !== undefined && { cost: saved.cost }),
        });
        return;
      }
      const described = waitingGame(id);
      if (described) settleGame(described, "discarded");
      const card = waiting(id);
      if (!card) return;
      endPreview(id);
      highlight?.set(null);
      swap(id, { ...card, status: "discarded" });
    },
  };
}

export type ChatSession = ReturnType<
  typeof createChatSession<StudioDraft<LinesDraft>>
>;
export type HomeChatSession = ReturnType<typeof createChatSession<null>>;
export type Conversation = ChatSession | HomeChatSession;

/** Executable cards keep only the inputs Studio needs to compute them again. */
export function recoveryRecipe(
  entry: Entry,
): (SavedCard & Pick<Entry, "cost">) | undefined {
  const { id, cost } = entry;
  const common = {
    kind: "saved-card" as const,
    id,
    ...(cost !== undefined && { cost }),
  };
  if (entry.kind === "saved-card") return entry;
  if (entry.kind === "choice" && entry.picked === null)
    return {
      ...common,
      title: entry.title,
      base: entry.base,
      refs: [...entry.symbolIds],
      reasons: [],
      summary: entry.summary,
      reply: {
        kind: "choice",
        say: [],
        choices: entry.choices.map(({ edits }) => ({ edits })),
      },
    };
  if (entry.kind === "new-game" && entry.status === "waiting" && entry.recipe)
    return {
      ...common,
      title: entry.name,
      refs: [],
      reasons: [],
      summary: entry.summary,
      reply: entry.recipe,
    };
  if (entry.kind === "proposal" && entry.status === "waiting") {
    const { base, symbolIds, goals, impliedRebalance } = entry.proposal;
    return {
      ...common,
      title: entry.title,
      base,
      display: proposalDisplay(entry.proposal, entry.details),
      refs: [...symbolIds],
      reasons: entry.reasons,
      summary: entry.summary,
      reply: {
        kind: "goals",
        say: [],
        goals: impliedRebalance ? goals.slice(0, -1) : goals,
      },
    };
  }
}

/** Move a completed transcript to the session for the game created from Home. */
export function handOverConversation(from: Conversation, to: ChatSession) {
  const entries = from.entries.get();
  const spentBefore = from.spentBefore();
  const created = entries.find(
    (entry) => entry.kind === "new-game" && entry.status === "created-on-home",
  );
  if (created?.kind === "new-game") {
    const draft = to.draft.revision.get().value;
    const { figures, targets } = describeGame(draft, null).game;
    const receipt: CreatedGameEntry = {
      kind: "created-game",
      id: entries.reduce((max, { id }) => Math.max(max, id), 0) + 1,
      name: created.name,
      figures: newGameFigures(figures, targets).map(
        ([label, before, after]) => ({
          label,
          before,
          after,
        }),
      ),
      estimate: figures?.estimate ?? false,
      targetRtp: readCreationTarget(targets?.rtp) ?? null,
      features: featureNames(draft),
      summary: created.summary,
    };
    from.newChat();
    to.acceptConversation(
      entries.flatMap((entry) =>
        entry === created ? [entry, receipt] : [entry],
      ),
      spentBefore,
    );
    return;
  }
  from.newChat();
  to.acceptConversation(entries, spentBefore);
}
