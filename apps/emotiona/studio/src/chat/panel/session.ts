// One draft's conversation: it sends a message, judges the reply and turns an
// award edit into an undo step or a card. It holds no React, so typing and
// waiting re-render only what shows them.

import { signal } from "../../model/draft";
import type { StudioDraft } from "../../model/draft";
import type { LinesDraft } from "../../model/lines-draft";
import { linesMode, modeLabel } from "../../model/mode-overrides";
import { awardEdits, planAwards } from "../award-edit";
import type { AwardChange, PlannedChange } from "../award-edit";
import type { AwardEdit, Exchange, Reply, RetryReason } from "../contract";
import { buildRequest, describeGame } from "../describe-game";
import { checkEdit } from "../exact-check";
import type { EditOutcome } from "../exact-check";
import { readReply } from "../validate";
import { postChat } from "./client";
import * as copy from "./copy";

/** A little over the service's 75 seconds, in case no answer ever comes. */
const giveUpAfter = 80_000;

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

export interface NoteEntry {
  readonly kind: "note";
  readonly id: number;
  readonly title: string;
  readonly rows: readonly AwardRow[];
  /** Empty when Studio can't measure this game instantly. */
  readonly figures: readonly Figure[];
  readonly estimate: boolean;
  readonly rtp: string | null;
  readonly lock: string;
  /** The first award, for Show in paytable. */
  readonly cell: AwardChange;
  readonly before: Revision;
  readonly applied: Revision;
  /** Where the edit sits in the undo history. */
  readonly index: number;
  /** Another change has taken its place in that history. */
  readonly replaced: boolean;
  readonly summary: string;
}

export interface ProposalEntry {
  readonly kind: "proposal";
  readonly id: number;
  readonly message: string;
  readonly edits: readonly AwardEdit[];
  readonly symbolIds: ReadonlyMap<string, string>;
  /** The draft the model saw. */
  readonly sent: LinesDraft;
  readonly summary: string;
}

export interface InfoEntry {
  readonly kind: "info";
  readonly id: number;
  readonly text: string;
  readonly note?: string;
  /** The words to send again, when the source failed. */
  readonly again?: string;
  readonly summary?: string;
}

export interface UserEntry {
  readonly kind: "user";
  readonly id: number;
  readonly text: string;
}

export type Entry = UserEntry | NoteEntry | ProposalEntry | InfoEntry;

export interface Waiting {
  readonly message: string;
  readonly since: number;
}

export type UndoState = "undo" | "redo" | "buried" | "undone";

/** What the note's undo button can still do. */
export function undoState(
  note: NoteEntry,
  revision: Revision,
  position: number,
): UndoState {
  if (revision === note.applied) return "undo";
  if (note.replaced) return "undone";
  if (position === note.index - 1 && revision === note.before) return "redo";
  return position >= note.index ? "buried" : "undone";
}

/** A waiting card as it stands now: the game may have changed under it. */
export function reviewProposal(
  card: ProposalEntry,
  draft: LinesDraft,
  pendingEdit: boolean,
): EditOutcome {
  return checkEdit({
    message: card.message,
    edits: card.edits,
    draft,
    symbolIds: card.symbolIds,
    pendingEdit,
    changed: draft !== card.sent,
  });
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
const editsSummary = (verb: string, edits: readonly AwardEdit[]) =>
  `${verb} ${edits
    .map(
      ({ symbol, count, award, mode }) =>
        `${symbol}${mode ? ` in ${mode}` : ""}: ${count} matches now pay ${award}`,
    )
    .join("; ")}.`;

const percent = (fraction: number) => `${(fraction * 100).toFixed(2)}%`;

function figuresOf({ before, after }: PlannedChange["figures"]): Figure[] {
  if (!before || !after) return [];
  return [
    {
      label: "Natural RTP",
      before: percent(before.rtp),
      after: percent(after.rtp),
    },
    {
      label: "Hit rate",
      before: percent(before.hitRate),
      after: percent(after.hitRate),
    },
    {
      label: "Volatility σ",
      before: `${before.volatility.toFixed(2)}×`,
      after: `${after.volatility.toFixed(2)}×`,
    },
  ];
}

const wordsOf = (reply: Exclude<Reply, { readonly kind: "edit" }>) =>
  reply.say
    .map((segment) => (segment.kind === "words" ? segment.words : "…"))
    .join(" ");

export function createChatSession(
  draft: StudioDraft<LinesDraft>,
  gameName: () => string,
) {
  const entries = signal<readonly Entry[]>([]);
  const busy = signal<Waiting | null>(null);
  let nextId = 1;
  let running: AbortController | undefined;

  draft.history.subscribe(() => {
    const revision = draft.revision.get();
    const { position } = draft.history.get();
    const replaced = (entry: Entry) =>
      entry.kind === "note" &&
      !entry.replaced &&
      revision.id > entry.applied.id &&
      position <= entry.index;
    if (entries.get().some(replaced))
      entries.set(
        entries
          .get()
          .map((entry) =>
            replaced(entry) ? { ...entry, replaced: true } : entry,
          ),
      );
  });

  const add = (entry: Entry) => entries.set([...entries.get(), entry]);
  const swap = (id: number, entry: Entry) =>
    entries.set(entries.get().map((item) => (item.id === id ? entry : item)));
  const info = (
    text: string,
    more: Omit<InfoEntry, "kind" | "id" | "text"> = {},
  ): InfoEntry => ({ kind: "info", id: nextId++, text, ...more });

  /** Commits a planned change and returns the note that reports it. */
  function commit(
    id: number,
    plan: Omit<PlannedChange, "kind">,
    edits: readonly AwardEdit[],
  ): Entry {
    const [cell] = plan.changes;
    if (!cell) return info(copy.nothingChanged);
    draft.finishEdit();
    const before = draft.revision.get();
    draft.edit(plan.label, () => plan.draft);
    const applied = draft.revision.get();
    const figures = plan.figures;
    const target = describeGame(applied.value, null).game.targets?.rtp;
    return {
      kind: "note",
      id,
      title: changeTitle("Changed", applied.value, plan.changes),
      rows: rowsOf(applied.value, plan.changes),
      figures: figuresOf(figures),
      estimate: figures.after?.estimate ?? false,
      rtp:
        figures.after && target
          ? copy.rtpNote(figures.after.rtp * 100, Number.parseFloat(target))
          : null,
      lock: copy.lockNote(
        rowsOf(applied.value, plan.changes).map(({ name }) => name),
      ),
      cell,
      before,
      applied,
      index: draft.history.get().position,
      replaced: false,
      summary: editsSummary("Changed", edits),
    };
  }

  function history(): Exchange[] {
    const exchanges: Exchange[] = [];
    let message: string | undefined;
    for (const entry of entries.get()) {
      if (entry.kind === "user") message = entry.text;
      else if (message !== undefined && entry.summary) {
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
    signalled: AbortSignal,
  ): Promise<Entry | undefined> {
    const sent = draft.revision.get().value;
    let retry: RetryReason | null = null;
    for (;;) {
      const built = buildRequest({
        message,
        history: past,
        open: { draft: sent, name: gameName() },
        source: null,
        retry,
      });
      if (!built.ok) return info(copy.failures[built.problem]);
      const response = await postChat(built.body, signalled);
      if (signalled.aborted) return undefined;
      if (!response) return info(copy.unreachable, { again: message });
      if (response.status === "error")
        return info(copy.failures[response.error], { again: message });
      const read = readReply(response.reply, built.request.game);
      if (!read.ok) {
        if (retry) return info(copy.notUnderstood);
        retry = read.problem;
        continue;
      }
      const edits = awardEdits(read.reply);
      if (!edits) {
        const reply = read.reply as Exclude<Reply, { readonly kind: "edit" }>;
        const words = wordsOf(reply);
        const note = reply.kind === "cant" ? copy.nothingChanged : copy.later;
        return words
          ? info(words, { note, summary: words })
          : info(note, { summary: note });
      }
      const outcome = checkEdit({
        message,
        edits,
        draft: draft.revision.get().value,
        symbolIds: built.symbolIds,
        pendingEdit: draft.pending.get(),
        changed: draft.revision.get().value !== sent,
      });
      switch (outcome.kind) {
        case "apply":
          return commit(nextId++, outcome, edits);
        case "proposal":
          return {
            kind: "proposal",
            id: nextId++,
            message,
            edits,
            symbolIds: built.symbolIds,
            sent,
            summary: editsSummary("Proposed, not applied:", edits),
          };
        default:
          return info(outcome.message, { summary: outcome.message });
      }
    }
  }

  /** False when the message wasn't taken: empty, or one is still running. */
  async function send(text: string): Promise<boolean> {
    const message = text.trim();
    if (!message || running) return false;
    const abort = new AbortController();
    running = abort;
    const past = history();
    add({ kind: "user", id: nextId++, text: message });
    busy.set({ message, since: Date.now() });
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      abort.abort();
    }, giveUpAfter);
    try {
      const entry = await ask(message, past, abort.signal);
      if (entry) add(entry);
      else if (late) add(info(copy.failures["timed-out"], { again: message }));
    } catch {
      add(info(copy.nothingChanged));
    } finally {
      clearTimeout(timer);
      if (running === abort) {
        running = undefined;
        busy.set(null);
      }
    }
    return true;
  }

  function stop() {
    running?.abort();
    running = undefined;
    busy.set(null);
  }

  return {
    draft,
    entries,
    busy,
    send,
    cancel() {
      if (!running) return;
      stop();
      add(info(copy.cancelled));
    },
    /** The game closed: whatever is still on its way is ignored. */
    dispose: stop,
    newChat() {
      stop();
      entries.set([]);
    },
    apply(id: number) {
      const card = entries.get().find((entry) => entry.id === id);
      // Applying over an unapplied inspector edit would lose it.
      if (card?.kind !== "proposal" || draft.pending.get()) return;
      const plan = planAwards(
        draft.revision.get().value,
        card.edits,
        card.symbolIds,
      );
      swap(
        id,
        plan.kind === "change"
          ? commit(id, plan, card.edits)
          : { ...info(plan.message), id },
      );
    },
    discard(id: number) {
      swap(id, { ...info(copy.discarded), id });
    },
  };
}

export type ChatSession = ReturnType<typeof createChatSession>;
