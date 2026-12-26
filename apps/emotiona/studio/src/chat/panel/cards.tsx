// How each reply looks, in the thread and in the compact bar. Every word from a
// model or a game is plain text.

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useStudioValue } from "../../model/draft";
import {
  AttentionIcon,
  CheckIcon,
  DashIcon,
  RedoIcon,
  UndoIcon,
} from "./icons";
import { changeTitle, reviewProposal, rowsOf, undoState } from "./session";
import type {
  AwardRow,
  ChatSession,
  Entry,
  Figure,
  InfoEntry,
  NoteEntry,
  ProposalEntry,
} from "./session";

export interface CardActions {
  /** Absent when the paytable can't be opened. */
  readonly showAward?: (cell: NoteEntry["cell"]) => void;
  /** Absent when Optimize can't be opened. */
  readonly openOptimize?: () => void;
  readonly review: () => void;
}

interface CardProps {
  readonly session: ChatSession;
  readonly actions: CardActions;
}

const Arrow = ({ before, after }: { before: string; after: string }) => (
  <>
    {before} → <span className="studio-chat-new">{after}</span>
  </>
);

function Status({ tone }: { tone: "passed" | "attention" | "skipped" }) {
  const Glyph =
    tone === "passed"
      ? CheckIcon
      : tone === "attention"
        ? AttentionIcon
        : DashIcon;
  return (
    <span className={`studio-chat-status is-${tone}`} aria-hidden="true">
      <Glyph />
    </span>
  );
}

function Head({
  tone,
  title,
  small,
}: {
  tone: "passed" | "attention" | "skipped";
  title: string;
  small?: string | undefined;
}) {
  return (
    <div className="studio-chat-rhead">
      <Status tone={tone} />
      <p>
        {title}
        {small && <small>{small}</small>}
      </p>
    </div>
  );
}

function Diffs({ rows }: { rows: readonly AwardRow[] }) {
  return (
    <ul className="studio-chat-diffs">
      {rows.map((row) => (
        <li key={row.name}>
          <span>{row.name}</span>
          <b>
            <Arrow before={row.before} after={row.after} />
          </b>
        </li>
      ))}
    </ul>
  );
}

const estimateTag = <span className="studio-chat-tag">Base-game estimate</span>;

function Figures({
  figures,
  estimate,
}: {
  figures: readonly Figure[];
  estimate: boolean;
}) {
  return (
    <div className="studio-chat-figs">
      <div>
        <span className="ui-label">Studio recomputed</span>
        {estimate && estimateTag}
      </div>
      <table>
        <thead>
          <tr>
            <th scope="col">Metric</th>
            <th scope="col">Before</th>
            <th scope="col">After</th>
          </tr>
        </thead>
        <tbody>
          {figures.map(({ label, before, after }) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{before}</td>
              <td className={before === after ? "is-same" : undefined}>
                {before === after ? "Unchanged" : after}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CompactFigures({ note }: { note: NoteEntry }) {
  return (
    <div className="studio-chat-cfigs">
      {note.figures.map(({ label, before, after }, index) => (
        <span key={label}>
          {label === "Volatility σ" ? "Volatility" : label}{" "}
          <b>
            {index === 1 && before === after
              ? "unchanged"
              : index === 2 || before === after
                ? after
                : `${before} → ${after}`}
          </b>
        </span>
      ))}
      {note.estimate && estimateTag}
    </div>
  );
}

function Unmeasured({ actions }: { actions: CardActions }) {
  return (
    <div className="studio-chat-follow">
      <p className="studio-chat-note">
        Studio can't measure this game instantly. Run Optimize to check it.
      </p>
      {actions.openOptimize && (
        <button
          type="button"
          className="button button-secondary studio-chat-sm"
          onClick={actions.openOptimize}
        >
          Open Optimize
        </button>
      )}
    </div>
  );
}

function UndoControl({
  session,
  note,
}: {
  session: ChatSession;
  note: NoteEntry;
}) {
  const { draft } = session;
  const revision = useStudioValue(draft.revision);
  const { position } = useStudioValue(draft.history);
  const pending = useStudioValue(draft.pending);
  const state = undoState(note, revision, position);
  if (state === "undo")
    return (
      <button
        type="button"
        className="button button-secondary studio-chat-sm"
        disabled={pending}
        onClick={() => {
          if (!draft.pending.get()) draft.undo();
        }}
      >
        <UndoIcon />
        Undo
      </button>
    );
  if (state === "buried")
    return (
      <span className="studio-chat-note">
        Later changes sit above this one in Undo.
      </span>
    );
  return (
    <>
      <span className="ui-chip">Undone</span>
      {state === "redo" && (
        <button
          type="button"
          className="button studio-chat-sm"
          disabled={pending}
          onClick={() => {
            if (!draft.pending.get()) draft.redo();
          }}
        >
          <RedoIcon />
          Redo
        </button>
      )}
    </>
  );
}

function NoteNotes({ note }: { note: NoteEntry }) {
  return (
    <>
      {note.rtp && <p className="studio-chat-note">{note.rtp}</p>}
      <p className="studio-chat-note">{note.lock}</p>
    </>
  );
}

function NoteCard({ session, note, actions }: CardProps & { note: NoteEntry }) {
  return (
    <article className="studio-chat-reply" aria-label="Applied change">
      <Head
        tone="passed"
        title={note.title}
        small="Applied as one undo step."
      />
      <Diffs rows={note.rows} />
      {note.figures.length > 0 ? (
        <Figures figures={note.figures} estimate={note.estimate} />
      ) : (
        <Unmeasured actions={actions} />
      )}
      <div className="studio-chat-actions">
        <UndoControl session={session} note={note} />
        {actions.showAward && (
          <button
            type="button"
            className="button studio-chat-sm"
            onClick={() => actions.showAward?.(note.cell)}
          >
            Show in paytable
          </button>
        )}
      </div>
      <NoteNotes note={note} />
    </article>
  );
}

function CompactNote({
  session,
  note,
  actions,
}: CardProps & { note: NoteEntry }) {
  const [row] = note.rows;
  return (
    <>
      <div className="studio-chat-line">
        <Status tone="passed" />
        <span className="studio-chat-changed">
          {note.rows.length === 1 && row ? (
            <>
              {note.title}: <Arrow before={row.before} after={row.after} />
            </>
          ) : (
            note.title
          )}
        </span>
      </div>
      {note.figures.length > 0 ? (
        <CompactFigures note={note} />
      ) : (
        <Unmeasured actions={actions} />
      )}
      <div className="studio-chat-actions">
        <UndoControl session={session} note={note} />
      </div>
      <NoteNotes note={note} />
    </>
  );
}

/** A waiting edit, worked out again from the game as it is now. */
function useReview(session: ChatSession, card: ProposalEntry) {
  const { value } = useStudioValue(session.draft.revision);
  const pending = useStudioValue(session.draft.pending);
  const outcome = reviewProposal(card, value, pending);
  const change =
    outcome.kind === "apply" || outcome.kind === "proposal"
      ? outcome
      : undefined;
  return {
    pending,
    title: change
      ? changeTitle("Change", value, change.changes)
      : "Proposed change",
    rows: change ? rowsOf(value, change.changes) : [],
    reasons: outcome.kind === "proposal" ? outcome.reasons : [],
    message: change ? undefined : "message" in outcome ? outcome.message : "",
  };
}

function ProposalCard({
  session,
  card,
}: {
  session: ChatSession;
  card: ProposalEntry;
}) {
  const { pending, title, rows, reasons, message } = useReview(session, card);
  return (
    <article className="studio-chat-reply is-waiting" aria-label="Proposal">
      <Head
        tone="skipped"
        title={title}
        small="Nothing changes until you apply."
      />
      {message ? (
        <p className="studio-chat-note">{message}</p>
      ) : (
        <Diffs rows={rows} />
      )}
      {reasons.length > 0 && (
        <ul className="studio-chat-reasons">
          {reasons.map(({ code, text }) => (
            <li key={text} data-code={code}>
              {text}
            </li>
          ))}
        </ul>
      )}
      <div className="studio-chat-actions">
        {!message && (
          <button
            type="button"
            className="button button-secondary studio-chat-sm"
            disabled={pending}
            onClick={() => session.apply(card.id)}
          >
            Apply
          </button>
        )}
        <button
          type="button"
          className="button studio-chat-sm"
          onClick={() => session.discard(card.id)}
        >
          Discard
        </button>
      </div>
    </article>
  );
}

function CompactProposal({
  session,
  card,
  actions,
}: CardProps & { card: ProposalEntry }) {
  const { title } = useReview(session, card);
  return (
    <div className="studio-chat-line">
      <Status tone="skipped" />
      <span className="studio-chat-changed">Waiting: {title}</span>
      <button
        type="button"
        className="button button-secondary studio-chat-sm"
        onClick={actions.review}
      >
        Review
      </button>
    </div>
  );
}

function SendAgain({
  session,
  words,
}: {
  session: ChatSession;
  words: string;
}) {
  const waiting = useStudioValue(session.busy);
  return (
    <button
      type="button"
      className="button button-secondary studio-chat-sm"
      disabled={waiting !== null}
      onClick={() => void session.send(words)}
    >
      Send again
    </button>
  );
}

function InfoCard({
  session,
  entry,
}: {
  session: ChatSession;
  entry: InfoEntry;
}) {
  return (
    <div
      className={`studio-chat-reply is-quiet${entry.again ? " is-waiting" : ""}`}
    >
      {entry.again ? (
        <Head tone="attention" title={entry.text} small="Nothing changed." />
      ) : (
        <p>{entry.text}</p>
      )}
      {entry.note && entry.note !== entry.text && (
        <p className="studio-chat-note">{entry.note}</p>
      )}
      {entry.again && (
        <div className="studio-chat-actions">
          <SendAgain session={session} words={entry.again} />
        </div>
      )}
    </div>
  );
}

export function ThreadEntry({
  entry,
  ...props
}: CardProps & { entry: Entry }): ReactNode {
  switch (entry.kind) {
    case "user":
      return <p className="studio-chat-user">{entry.text}</p>;
    case "note":
      return <NoteCard {...props} note={entry} />;
    case "proposal":
      return <ProposalCard session={props.session} card={entry} />;
    default:
      return <InfoCard session={props.session} entry={entry} />;
  }
}

export function CompactEntry({
  entry,
  ...props
}: CardProps & { entry: Entry }): ReactNode {
  switch (entry.kind) {
    case "user":
      return null;
    case "note":
      return <CompactNote {...props} note={entry} />;
    case "proposal":
      return <CompactProposal {...props} card={entry} />;
    default:
      return <InfoCard session={props.session} entry={entry} />;
  }
}

/** The wait for a reply: how long it has been, and the way out. */
export function WaitingLine({ session }: { session: ChatSession }) {
  const waiting = useStudioValue(session.busy);
  if (!waiting) return null;
  return <Elapsed since={waiting.since} cancel={() => session.cancel()} />;
}

function Elapsed({ since, cancel }: { since: number; cancel: () => void }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="studio-chat-line studio-chat-waiting">
      <span role="status">Asking Studio…</span>
      <span aria-hidden="true">
        {Math.max(0, Math.floor((now - since) / 1000))}s
      </span>
      <button
        type="button"
        className="button button-secondary studio-chat-sm"
        onClick={cancel}
      >
        Cancel
      </button>
    </div>
  );
}
