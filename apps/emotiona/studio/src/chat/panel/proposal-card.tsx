import { Button } from "@slotbench/ui/button";
// A proposal that waits while Studio keeps working: its figures, what would
// change, and Apply, Discard, Recalculate and the preview.

import { useMemo, useState } from "react";
import { ApplyPayoutWarningDialog } from "../../fit/apply-payout-warnings";
import { useStudioValue } from "../../model/draft";
import { highlightOf, previewOf } from "../../model/proposal-preview";
import { isOutOfDate } from "../proposal";
import type { Proposal } from "../proposal";
import { estimateTag, Head, FollowUps, Status, UndoControl } from "./cards";
import type { CardProps } from "./cards";
import * as copy from "./copy";
import { EyeIcon } from "./icons";
import { proposalDisplay, proposalFigures } from "./proposal-view";
import type { DiffRow, ProposalDisplay } from "./proposal-view";
import type { Figure, ProposalEntry, SavedCard } from "./session";
import "./proposal.css";

type Card = CardProps & { card: ProposalEntry };

function Table({
  first,
  labels,
  rows,
}: {
  first: string;
  labels: readonly [string, string];
  rows: readonly Figure[];
}) {
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">{first}</th>
          <th scope="col">{labels[0]}</th>
          <th scope="col">{labels[1]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ label: name, before, after }) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <td>{before}</td>
            <td className={before === after ? "is-same" : undefined}>
              {before === after ? "Unchanged" : after}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Natural figures, the targets the payout mix asks for, or both. */
function ProposalFigures({
  figures: { natural, targets, feasible, estimate },
  applied,
}: {
  figures: ProposalDisplay["figures"];
  applied: boolean;
}) {
  const labels = applied
    ? (["Before", "After"] as const)
    : (["Now", "After Apply"] as const);
  return (
    <div className="studio-chat-figs">
      <div>
        <span className="ui-label">
          {applied ? "Studio recomputed" : "Studio’s figures"}
        </span>
        {estimate && estimateTag}
      </div>
      {natural &&
        (natural.length ? (
          <Table first="Metric" labels={labels} rows={natural} />
        ) : (
          <p className="studio-chat-note">
            Studio can't measure this game instantly. Run Optimize to check it.
          </p>
        ))}
      {targets && <Table first="Target" labels={labels} rows={targets} />}
      {!applied && feasible !== null && (
        <p className="studio-chat-feasible">
          <Status tone={feasible ? "passed" : "attention"} />
          <span>
            {!feasible ? (
              <>
                <b>Not proven yet</b> · Studio's feasibility check needs
                Optimize to find the payouts for this mix.
              </>
            ) : (
              <>
                <b>Feasible</b> · Studio's feasibility check found this mix
                reachable with the current symbols and rules.
              </>
            )}
          </span>
        </p>
      )}
    </div>
  );
}

/** A change that, pointed at, is marked in the paytable or Targets. */
function Row({
  session,
  row,
  live,
}: {
  session: Card["session"];
  row: DiffRow;
  live: boolean;
}) {
  const point = live ? row.point : undefined;
  const content = (
    <>
      <span>{row.name}</span>
      <b>
        {row.before !== null && `${row.before} → `}
        <span className="studio-chat-new">{row.after}</span>
      </b>
    </>
  );
  if (!point) return <li>{content}</li>;
  const highlight = highlightOf(session.draft);
  const on = () => highlight.set(point);
  const off = () => highlight.set(null);
  return (
    <li
      className="is-pointed"
      tabIndex={0}
      aria-label={`${row.name}, ${row.before === null ? "" : `${row.before} to `}${row.after}. ${
        point.kind === "award"
          ? "Highlights the cell in the paytable."
          : "Highlights the range in Targets."
      }`}
      onMouseEnter={on}
      onMouseLeave={off}
      onFocus={on}
      onBlur={off}
    >
      {content}
    </li>
  );
}

function Changes({
  session,
  display,
  rows,
  live,
}: {
  session: Card["session"];
  display: ProposalDisplay;
  rows: readonly DiffRow[];
  live: boolean;
}) {
  return (
    <details className="studio-chat-what" open>
      <summary>
        What would change: <b>{display.what}</b>
      </summary>
      {rows.length > 0 && (
        <ul className="studio-chat-diffs">
          {rows.map((row) => (
            <Row key={row.name} session={session} row={row} live={live} />
          ))}
        </ul>
      )}
      {display.notes.map((note) => (
        <p key={note} className="studio-chat-note">
          {note}
        </p>
      ))}
    </details>
  );
}

/** The instant RTP, in percent, when new targets leave the game off them. */
function offTarget({ targetsChanged, after }: Proposal) {
  if (!targetsChanged || !after.natural || !after.targets) return null;
  const natural = after.natural.rtp * 100;
  return copy.rtpNote(natural, Number.parseFloat(after.targets.rtp))
    ? natural
    : null;
}

/** The applied proposal keeps its figures and its undo step. */
function Applied({ session, card, actions }: Card) {
  const { proposal, details, applied } = card;
  return (
    <article className="studio-chat-reply" aria-label="Applied proposal">
      <Head
        tone="passed"
        title={`Applied: ${details.what}`}
        small={`${card.title} · one undo step.`}
      />
      <ProposalFigures figures={proposalFigures(proposal)} applied />
      {applied && (
        <>
          <div className="studio-chat-actions">
            <UndoControl session={session} note={applied} />
          </div>
          <FollowUps
            session={session}
            actions={actions}
            point={applied}
            natural={offTarget(proposal)}
            optimize
          />
        </>
      )}
    </article>
  );
}

function useStale(session: Card["session"], proposal: Proposal | undefined) {
  const { value } = useStudioValue(session.draft.revision);
  return useMemo(
    () => !proposal || isOutOfDate(proposal, value),
    [proposal, value],
  );
}

export function WaitingProposal({
  session,
  card,
  actions,
}: CardProps & { card: ProposalEntry | SavedCard }) {
  const { reasons, id } = card;
  const proposal = card.kind === "proposal" ? card.proposal : undefined;
  const display =
    card.kind === "proposal"
      ? proposalDisplay(card.proposal, card.details)
      : card.display;
  const recalculating =
    card.kind === "proposal" ? card.recalculating : card.rebuilding;
  const rows =
    card.kind === "proposal"
      ? [...card.details.targets, ...card.details.awards]
      : (display?.changes ?? []);
  const warnings = proposal?.payoutWarnings ?? [];

  const stale = useStale(session, proposal);
  const pending = useStudioValue(session.draft.pending);
  const previewing = useStudioValue(previewOf(session.draft))?.id === id;
  const [asking, setAsking] = useState(false);
  const apply = () => {
    setAsking(false);
    session.apply(id);
    actions.settled();
  };
  const place = display?.place;
  return (
    <article className="studio-chat-reply is-waiting" aria-label="Proposal">
      <Head
        tone={stale ? "attention" : "skipped"}
        title={card.title}
        small={
          card.kind === "saved-card" && card.rebuilding
            ? "Studio is recalculating this card."
            : stale
              ? "Out of date: the game changed after Studio computed this."
              : place
                ? "Nothing changes until you apply. Point at a change to find it, or preview it."
                : "Nothing changes until you apply."
        }
      />
      {reasons.length > 0 && (
        <ul className="studio-chat-reasons">
          {reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {display && (
        <>
          <ProposalFigures figures={display.figures} applied={false} />
          <Changes
            session={session}
            display={display}
            rows={rows}
            live={!stale}
          />
          {display.kept && <p className="studio-chat-kept">{display.kept}</p>}
          {[...display.rules, ...display.warnings].map((line, index) => (
            <p key={`${index}:${line}`} className="studio-chat-note">
              {line}
            </p>
          ))}
        </>
      )}
      {pending && <p className="studio-chat-note">{copy.pendingFirst}</p>}
      <div className="studio-chat-actions">
        {stale ? (
          <Button
            type="button"
            variant="secondary"
            className="studio-chat-sm"
            disabled={recalculating}
            onClick={() =>
              void (card.kind === "proposal"
                ? session.recalculate(id)
                : session.rebuild(id))
            }
          >
            Recalculate
          </Button>
        ) : (
          <Button
            type="button"
            variant="secondary"
            className="studio-chat-sm"
            disabled={pending}
            onClick={() => {
              if (warnings.length > 0) setAsking(true);
              else apply();
            }}
          >
            Apply
          </Button>
        )}
        <Button
          type="button"
          className="studio-chat-sm"
          onClick={() => {
            session.discard(id);
            actions.settled();
          }}
        >
          Discard
        </Button>
        {place && actions.showPreview && (
          <Button
            type="button"
            className="studio-chat-sm studio-chat-peek"
            aria-pressed={previewing}
            aria-disabled={stale || undefined}
            onClick={() => {
              if (stale) return;
              session.togglePreview(id);
              if (!previewing) actions.showPreview?.(place);
            }}
          >
            <EyeIcon />
            Preview in {place === "targets" ? "Targets" : "paytable"}
          </Button>
        )}
      </div>
      {stale && previewing && (
        <p className="studio-chat-note">
          Preview paused until you recalculate.
        </p>
      )}
      <ApplyPayoutWarningDialog
        warnings={asking && !stale ? warnings : []}
        applying={false}
        onConfirm={apply}
        onCancel={() => setAsking(false)}
      />
    </article>
  );
}

export function ProposalCard(props: Card) {
  const { card } = props;
  if (card.status === "waiting") return <WaitingProposal {...props} />;
  if (card.status === "applied") return <Applied {...props} />;
  return (
    <div className="studio-chat-reply is-quiet">
      <p>
        {card.status === "replaced"
          ? "Replaced by the recalculated proposal below."
          : `Discarded “${card.title}”. Nothing changed.`}
      </p>
    </div>
  );
}

function CompactWaiting({ session, card, actions }: Card) {
  const stale = useStale(session, card.proposal);
  const previewing = useStudioValue(previewOf(session.draft))?.id === card.id;
  const lead = stale ? "Out of date" : previewing ? "Previewing" : "Waiting";
  return (
    <div className="studio-chat-line">
      <Status tone={stale ? "attention" : "skipped"} />
      <span className="studio-chat-changed">
        {lead}: {card.title}
      </span>
      <Button
        type="button"
        variant="secondary"
        className="studio-chat-sm"
        onClick={actions.review}
      >
        Review
      </Button>
    </div>
  );
}

export function CompactProposal(props: Card) {
  const { session, card, actions } = props;
  const { status, proposal, applied } = card;
  if (status === "waiting") return <CompactWaiting {...props} />;
  if (status === "replaced") return null;
  if (status === "discarded")
    return <p className="studio-chat-note">{copy.discarded}</p>;
  const { after } = proposal;
  const off = offTarget(proposal);
  return (
    <>
      <div className="studio-chat-line">
        <Status tone="passed" />
        <span className="studio-chat-changed">Applied: {card.title}</span>
        {after.natural?.estimate && estimateTag}
      </div>
      <div className="studio-chat-actions">
        {applied && <UndoControl session={session} note={applied} />}
      </div>
      {applied && off !== null && (
        <FollowUps
          session={session}
          actions={actions}
          point={applied}
          natural={off}
          optimize
        />
      )}
    </>
  );
}
