import { Button } from "@slotbench/ui/button";
import { Chip } from "@slotbench/ui/chip";
// How each reply looks, in the thread and in the compact bar. Every word from a
// model or a game is plain text.

import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useStudioValue } from "../../model/draft";
import { targets } from "../describe-game";
import * as copy from "./copy";
import {
  ArrowIcon,
  AttentionIcon,
  CheckIcon,
  DashIcon,
  InfoIcon,
  RedoIcon,
  UndoIcon,
} from "./icons";
import { rtpTarget } from "./proposal-view";
import { StarterOffer } from "./starter-offer";
import { undoState } from "./session";
import type {
  AwardRow,
  ChatSession,
  Conversation,
  Figure,
  InfoEntry,
  NoteEntry,
  UndoPoint,
  UserEntry,
} from "./session";

export interface CardActions {
  /** Absent when the paytable can't be opened. */
  readonly showAward?: (cell: NoteEntry["cell"]) => void;
  /** Absent when Optimize can't be opened. */
  readonly openOptimize?: () => void;
  /** Opens Generate with this search budget filled in. It starts nothing. */
  readonly openGenerate?: (rounds: number | null) => void;
  /** Opens Optimize set to run until the target. It starts nothing. */
  readonly optimizeUntilTarget?: () => void;
  /** Brings the stage a preview shows on into view. */
  readonly showPreview?: (place: "paytable" | "targets") => void;
  /** A proposal was applied or discarded. */
  readonly settled: () => void;
  readonly review: () => void;
}

export interface CardProps {
  readonly session: ChatSession;
  readonly actions: CardActions;
}

export const Arrow = ({ before, after }: { before: string; after: string }) => (
  <>
    {before} → <span className="studio-chat-new">{after}</span>
  </>
);

type Tone = "passed" | "attention" | "skipped" | "info";

const glyphs = {
  passed: CheckIcon,
  attention: AttentionIcon,
  skipped: DashIcon,
  info: InfoIcon,
};

export function Status({ tone }: { tone: Tone }) {
  const Glyph = glyphs[tone];
  return (
    <span className={`studio-chat-status is-${tone}`} aria-hidden="true">
      <Glyph />
    </span>
  );
}

export function Head({
  tone,
  title,
  small,
  children,
}: {
  tone: Tone;
  title: string;
  small?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <div className="studio-chat-rhead">
      <Status tone={tone} />
      <p>
        {title}
        {small && <small>{small}</small>}
      </p>
      {children}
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

export const estimateTag = (
  <span className="studio-chat-tag">Base-game estimate</span>
);

export function Figures({
  figures,
  estimate,
  target = false,
}: {
  figures: readonly Figure[];
  estimate: boolean;
  target?: boolean;
}) {
  return (
    <div className="studio-chat-figs">
      <div>
        <span className="ui-label">
          {target ? "Studio’s figures" : "Studio recomputed"}
        </span>
        {estimate && estimateTag}
      </div>
      <table>
        <thead>
          <tr>
            <th scope="col">Metric</th>
            <th scope="col">{target ? "Now" : "Before"}</th>
            <th scope="col">{target ? "Target" : "After"}</th>
          </tr>
        </thead>
        <tbody>
          {figures.map(({ label, before, after }) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{before}</td>
              <td
                className={!target && before === after ? "is-same" : undefined}
              >
                {!target && before === after ? "Unchanged" : after}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CompactFigures({
  note,
}: {
  note: Pick<NoteEntry, "figures" | "estimate">;
}) {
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

export function Unmeasured({ actions }: { actions: CardActions }) {
  return (
    <div className="studio-chat-follow">
      <p className="studio-chat-note">
        Studio can't measure this game instantly. Run Optimize to check it.
      </p>
      {actions.openOptimize && (
        <Button
          type="button"
          variant="secondary"
          className="studio-chat-sm"
          onClick={actions.openOptimize}
        >
          Open Optimize
        </Button>
      )}
    </div>
  );
}

export function UndoControl({
  session,
  note,
}: {
  session: ChatSession;
  note: UndoPoint;
}) {
  const { draft } = session;
  const revision = useStudioValue(draft.revision);
  const { position } = useStudioValue(draft.history);
  const pending = useStudioValue(draft.pending);
  const state = undoState(note, revision, position);
  if (state === "undo")
    return (
      <Button
        type="button"
        variant="secondary"
        className="studio-chat-sm"
        disabled={pending}
        onClick={() => {
          if (!draft.pending.get()) draft.undo();
        }}
      >
        <UndoIcon />
        Undo
      </Button>
    );
  if (state === "buried")
    return (
      <span className="studio-chat-note">
        Later changes sit above this one in Undo.
      </span>
    );
  return (
    <>
      <Chip>Undone</Chip>
      {state === "redo" && (
        <Button
          type="button"
          className="studio-chat-sm"
          disabled={pending}
          onClick={() => {
            if (!draft.pending.get()) draft.redo();
          }}
        >
          <RedoIcon />
          Redo
        </Button>
      )}
    </>
  );
}

/**
 * What can be done after an applied change, while it is in effect: Undo takes
 * these away and Redo brings them back. They name the game's target as it is
 * now, which is what their buttons act on.
 */
export function FollowUps({
  session,
  actions,
  point,
  natural,
  optimize = false,
}: CardProps & {
  point: UndoPoint;
  /** The instant RTP, in percent, when it was off the target. */
  natural: number | null;
  optimize?: boolean;
}) {
  const { draft } = session;
  const revision = useStudioValue(draft.revision);
  const { position } = useStudioValue(draft.history);
  const pending = useStudioValue(draft.pending);
  const waiting = useStudioValue(session.busy) !== null;
  const rtp = useMemo(() => targets(revision.value)?.rtp, [revision]);
  const state = undoState(point, revision, position);
  if ((state !== "undo" && state !== "buried") || !rtp) return null;
  const target = rtpTarget(rtp);
  const optimizeButton = optimize && actions.optimizeUntilTarget && (
    <OptimizeButton actions={actions} target={target} />
  );
  if (natural === null)
    return (
      optimizeButton && (
        <div className="studio-chat-follow">{optimizeButton}</div>
      )
    );
  const note = copy.rtpNote(natural, Number.parseFloat(rtp));
  return (
    <>
      {note && <p className="studio-chat-note">{note}</p>}
      <div className="studio-chat-follow">
        <button
          type="button"
          className="studio-chat-chip"
          disabled={pending || waiting}
          onClick={() => void session.rebalance()}
        >
          Rebalance to {target}
        </button>
        {optimizeButton || (
          <span className="studio-chat-note">
            Studio proposes; nothing changes until you apply.
          </span>
        )}
      </div>
    </>
  );
}

export function OptimizeButton({
  actions,
  target,
}: {
  actions: CardActions;
  target: string;
}) {
  return (
    <Button
      type="button"
      variant="secondary"
      className="studio-chat-sm"
      onClick={actions.optimizeUntilTarget}
    >
      Run Optimize until {target} <ArrowIcon />
    </Button>
  );
}

function NoteNotes({
  session,
  note,
  actions,
}: CardProps & { note: NoteEntry }) {
  return (
    <>
      {note.point && note.natural !== null && (
        <FollowUps
          session={session}
          actions={actions}
          natural={note.natural}
          point={note.point}
        />
      )}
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
        {note.point && <UndoControl session={session} note={note.point} />}
        {actions.showAward && (
          <Button
            type="button"
            className="studio-chat-sm"
            onClick={() => actions.showAward?.(note.cell)}
          >
            Show in paytable
          </Button>
        )}
      </div>
      <NoteNotes session={session} note={note} actions={actions} />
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
        {note.point && <UndoControl session={session} note={note.point} />}
      </div>
      <NoteNotes session={session} note={note} actions={actions} />
    </>
  );
}

export function SendAgain({
  session,
  words,
}: {
  session: Conversation;
  words: string;
}) {
  const waiting = useStudioValue(session.busy);
  return (
    <Button
      type="button"
      variant="secondary"
      className="studio-chat-sm"
      disabled={waiting !== null}
      onClick={() => void session.send(words)}
    >
      Send again
    </Button>
  );
}

export function InfoCard({
  session,
  entry,
  canSend = true,
}: {
  session: Conversation;
  entry: InfoEntry;
  canSend?: boolean;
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
      {entry.starter && <StarterOffer starter={entry.starter} />}
      {entry.again && canSend && (
        <div className="studio-chat-actions">
          <SendAgain session={session} words={entry.again} />
        </div>
      )}
    </div>
  );
}

type PlainEntry = UserEntry | NoteEntry | InfoEntry;

export function ThreadEntry({
  entry,
  canSend,
  ...props
}: CardProps & {
  entry: PlainEntry;
  /** False while the panel asks the person to connect. */
  canSend: boolean;
}): ReactNode {
  switch (entry.kind) {
    case "user":
      return <p className="studio-chat-user">{entry.text}</p>;
    case "note":
      return <NoteCard {...props} note={entry} />;
    default:
      return (
        <InfoCard session={props.session} entry={entry} canSend={canSend} />
      );
  }
}

export function CompactEntry({
  entry,
  ...props
}: CardProps & { entry: PlainEntry }): ReactNode {
  switch (entry.kind) {
    case "user":
      return null;
    case "note":
      return <CompactNote {...props} note={entry} />;
    default:
      return <InfoCard session={props.session} entry={entry} />;
  }
}

/** The wait for a reply: how long it has been, and the way out. */
export function WaitingLine({ session }: { session: Conversation }) {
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
      <Button
        type="button"
        variant="secondary"
        className="studio-chat-sm"
        onClick={cancel}
      >
        Cancel
      </Button>
    </div>
  );
}
