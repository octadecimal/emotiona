import { Chip } from "@slotbench/ui/chip";
import { Button } from "@slotbench/ui/button";
// Replies that change nothing by themselves: an answer with Studio's figures,
// choices to press, and a long run handed to its own stage.

import { useMemo } from "react";
import type { ReactNode } from "react";
import { useStudioValue } from "../../model/draft";
import { targets } from "../describe-game";
import type { WinTable } from "./answer";
import { estimateTag, Head, OptimizeButton, Status, Unmeasured } from "./cards";
import type { CardActions, CardProps } from "./cards";
import * as copy from "./copy";
import { ArrowIcon } from "./icons";
import { rtpTarget } from "./proposal-view";
import { choiceStale, recoveryRecipe } from "./session";
import { SavedWaitingCard } from "./saved-cards";
import type {
  AnswerEntry,
  ChatSession,
  ChoiceEntry,
  HandoffEntry,
} from "./session";

const noChange = <Chip>No change</Chip>;

function Wins({
  table,
  estimate,
}: Pick<AnswerEntry, "estimate"> & { table: WinTable }) {
  return (
    <div className="studio-chat-figs">
      <div>
        <span className="ui-label">Where wins come from</span>
        {estimate && estimateTag}
      </div>
      <table>
        <thead>
          <tr>
            <th scope="col">Source</th>
            <th scope="col">
              {table.measure === "rtp" ? "Part of RTP" : "Share of spins"}
            </th>
            {table.compared && <th scope="col">Before last proposal</th>}
          </tr>
        </thead>
        <tbody>
          {table.rows.map(({ name, now, before }) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{now}</td>
              {before !== null && <td>{before}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Lines({ lines }: { lines: readonly string[] }) {
  return lines.length === 0 ? null : (
    <ul className="studio-chat-reasons">
      {lines.map((line, index) => (
        <li key={index}>{line}</li>
      ))}
    </ul>
  );
}

const Note = ({ children }: { children: ReactNode }) =>
  children ? <p className="studio-chat-note">{children}</p> : null;

export function AnswerCard({
  card,
  actions,
}: CardProps & { card: AnswerEntry }) {
  return (
    <article className="studio-chat-reply" aria-label="Answer">
      <Head
        tone="info"
        title={card.title}
        small={`${card.table || card.note ? "From Studio’s figures. " : ""}Nothing changed, so there is nothing to undo.`}
      >
        {noChange}
      </Head>
      {card.table ? (
        <Wins table={card.table} estimate={card.estimate} />
      ) : (
        card.estimate && <div className="studio-chat-follow">{estimateTag}</div>
      )}
      {card.unmeasured && <Unmeasured actions={actions} />}
      <Lines lines={card.lines} />
      <Note>{card.comparison}</Note>
      <Note>{card.note}</Note>
    </article>
  );
}

export function CompactAnswer({
  card,
  actions,
}: CardProps & { card: AnswerEntry }) {
  return (
    <div className="studio-chat-line">
      <Status tone="info" />
      <span className="studio-chat-changed">{card.brief}</span>
      {noChange}
      <Button type="button" className="studio-chat-sm" onClick={actions.review}>
        Read answer
      </Button>
    </div>
  );
}

export function ChoiceCard({
  session,
  card,
  actions,
}: CardProps & { card: ChoiceEntry }) {
  const { value } = useStudioValue(session.draft.revision);
  const waiting = useStudioValue(session.busy) !== null;
  const { picked } = card;
  // Taking a choice changes the game, so an answered card is never stale.
  const stale = useMemo(
    () => picked === null && choiceStale(card, value),
    [card, picked, value],
  );
  const saved = stale && card.restored && recoveryRecipe(card);
  if (saved)
    return (
      <SavedWaitingCard
        session={session}
        actions={actions}
        card={saved}
        compact={false}
      />
    );
  const button = (pick: number | "none", label: string, off: boolean) => (
    <button
      key={pick}
      type="button"
      className="studio-chat-chip"
      aria-pressed={picked === pick}
      disabled={picked === null ? off || waiting : picked !== pick}
      onClick={() => void session.choose(card.id, pick)}
    >
      {label}
    </button>
  );
  return (
    <article className="studio-chat-reply" aria-label="Question">
      <Head
        tone={stale ? "attention" : "skipped"}
        title={card.title}
        small={
          stale
            ? "The game changed after Studio offered these. Ask again, or type the exact value."
            : picked === null
              ? "Nothing has changed. Pick one, or type the exact value."
              : undefined
        }
      />
      <div className="studio-chat-follow">
        {card.choices.map(({ label }, index) => button(index, label, stale))}
        {button("none", copy.declined, false)}
      </div>
    </article>
  );
}

const rounds = (budget: number) => `${budget.toLocaleString("en-US")} rounds`;

/** The stage's button, or nothing when that stage can't be opened. */
function HandoffButton({
  session,
  card: { stage, budget },
  actions,
  arrow,
}: {
  session: ChatSession;
  card: HandoffEntry;
  actions: CardActions;
  arrow: boolean;
}) {
  const { value } = useStudioValue(session.draft.revision);
  const rtp = useMemo(() => targets(value)?.rtp, [value]);
  if (stage === "optimize" && rtp && actions.optimizeUntilTarget)
    return <OptimizeButton actions={actions} target={rtpTarget(rtp)} />;
  const open =
    stage === "optimize"
      ? actions.openOptimize
      : actions.openGenerate && (() => actions.openGenerate?.(budget));
  if (!open) return null;
  return (
    <Button
      type="button"
      variant="secondary"
      className="studio-chat-sm"
      onClick={open}
    >
      Open {stage === "optimize" ? "Optimize" : "Generate"}
      {budget !== null && ` with ${rounds(budget)}`}
      {arrow && (
        <>
          {" "}
          <ArrowIcon />
        </>
      )}
    </Button>
  );
}

const limitNote = ({ cut, budget }: HandoffEntry) =>
  cut && budget !== null
    ? `Generate searches at most ${rounds(budget)}, so that is what the button sets.`
    : null;

export function HandoffCard({
  session,
  card,
  actions,
}: CardProps & { card: HandoffEntry }) {
  const { stage, budget } = card;
  return (
    <article className="studio-chat-reply" aria-label="Hand-off">
      <Head
        tone="skipped"
        title={
          stage === "generate"
            ? "Generating runs are started from Generate"
            : "Optimizing runs are started from Optimize"
        }
        small={`Long runs stay yours to start, so nothing has started. The button opens ${
          stage === "optimize"
            ? "Optimize, set to run until your target"
            : budget === null
              ? "Generate"
              : `Generate with ${rounds(budget)} set`
        }; press Start there.`}
      />
      <Note>{limitNote(card)}</Note>
      <Lines lines={card.lines} />
      <div className="studio-chat-actions">
        <HandoffButton session={session} card={card} actions={actions} arrow />
      </div>
    </article>
  );
}

export function CompactHandoff({
  session,
  card,
  actions,
}: CardProps & { card: HandoffEntry }) {
  return (
    <>
      <div className="studio-chat-line">
        <Status tone="skipped" />
        <span className="studio-chat-changed">
          Nothing started. Long runs are yours to start.
        </span>
        <HandoffButton
          session={session}
          card={card}
          actions={actions}
          arrow={false}
        />
      </div>
      <Note>{limitNote(card)}</Note>
    </>
  );
}
