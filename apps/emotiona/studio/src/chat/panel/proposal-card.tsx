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
import { profileName } from "./proposal-view";
import type { DiffRow } from "./proposal-view";
import type { ProposalEntry } from "./session";
import "./proposal.css";

type Card = CardProps & { card: ProposalEntry };

const share = (fraction: number) => `${(fraction * 100).toFixed(2)}%`;
const sigma = (value: number) => `${value.toFixed(2)}×`;

function Table({
  first,
  labels,
  rows,
}: {
  first: string;
  labels: readonly [string, string];
  rows: readonly (readonly [string, string, string])[];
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
        {rows.map(([name, before, after]) => (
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
  proposal,
  applied,
}: {
  proposal: Proposal;
  applied: boolean;
}) {
  const { before, after, targetsChanged, gameChanged, feasibility } = proposal;
  const labels = applied
    ? (["Before", "After"] as const)
    : (["Now", "After Apply"] as const);
  const natural = gameChanged || !targetsChanged;
  const now = before.natural;
  const next = after.natural;
  return (
    <div className="studio-chat-figs">
      <div>
        <span className="ui-label">
          {applied ? "Studio recomputed" : "Studio’s figures"}
        </span>
        {(now?.estimate || next?.estimate) && estimateTag}
      </div>
      {natural &&
        (now && next ? (
          <Table
            first="Metric"
            labels={labels}
            rows={[
              ["Natural RTP", share(now.rtp), share(next.rtp)],
              ["Hit rate", share(now.hitRate), share(next.hitRate)],
              ["Volatility σ", sigma(now.volatility), sigma(next.volatility)],
            ]}
          />
        ) : (
          <p className="studio-chat-note">
            Studio can't measure this game instantly. Run Optimize to check it.
          </p>
        ))}
      {targetsChanged && before.targets && after.targets && (
        <Table
          first="Target"
          labels={labels}
          rows={[
            ["RTP", before.targets.rtp, after.targets.rtp],
            ["Hit rate", before.targets.hitRate, after.targets.hitRate],
            [
              "Volatility profile",
              profileName(before.targets.volatility),
              profileName(after.targets.volatility),
            ],
          ]}
        />
      )}
      {!applied && feasibility && (
        <p className="studio-chat-feasible">
          <Status tone={feasibility.blockers.length ? "attention" : "passed"} />
          <span>
            {feasibility.blockers.length ? (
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

function Changes({ session, card, live }: Card & { live: boolean }) {
  const { details, proposal } = card;
  const rows = [...details.targets, ...details.awards];
  return (
    <details className="studio-chat-what" open>
      <summary>
        What would change: <b>{details.what}</b>
      </summary>
      {rows.length > 0 && (
        <ul className="studio-chat-diffs">
          {rows.map((row) => (
            <Row key={row.name} session={session} row={row} live={live} />
          ))}
        </ul>
      )}
      {details.reels && <p className="studio-chat-note">{details.reels}</p>}
      {proposal.rebalanceReason !== null && (
        <p className="studio-chat-note">{proposal.rebalanceReason}</p>
      )}
      {proposal.notes.map((note) => (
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
      <ProposalFigures proposal={proposal} applied />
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

function useStale(session: Card["session"], proposal: Proposal) {
  const { value } = useStudioValue(session.draft.revision);
  return useMemo(() => isOutOfDate(proposal, value), [proposal, value]);
}

function Waiting({ session, card, actions }: Card) {
  const { proposal, reasons, id } = card;
  const stale = useStale(session, proposal);
  const pending = useStudioValue(session.draft.pending);
  const previewing = useStudioValue(previewOf(session.draft))?.id === id;
  const [asking, setAsking] = useState(false);
  const apply = () => {
    setAsking(false);
    session.apply(id);
    actions.settled();
  };
  const place =
    proposal.awards.length > 0
      ? "paytable"
      : proposal.targetsChanged
        ? "targets"
        : null;
  return (
    <article className="studio-chat-reply is-waiting" aria-label="Proposal">
      <Head
        tone={stale ? "attention" : "skipped"}
        title={card.title}
        small={
          stale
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
      <ProposalFigures proposal={proposal} applied={false} />
      <Changes session={session} card={card} actions={actions} live={!stale} />
      {card.details.kept && (
        <p className="studio-chat-kept">{card.details.kept}</p>
      )}
      {card.details.rules.map((line) => (
        <p key={line} className="studio-chat-note">
          {line}
        </p>
      ))}
      {proposal.warnings.map((warning) => (
        <p key={warning} className="studio-chat-note">
          {warning}
        </p>
      ))}
      {pending && (
        <p className="studio-chat-note">
          Apply or discard your unapplied edit first.
        </p>
      )}
      <div className="studio-chat-actions">
        {stale ? (
          <button
            type="button"
            className="button button-secondary studio-chat-sm"
            disabled={card.recalculating}
            onClick={() => void session.recalculate(id)}
          >
            Recalculate
          </button>
        ) : (
          <button
            type="button"
            className="button button-secondary studio-chat-sm"
            disabled={pending}
            onClick={() => {
              if (proposal.payoutWarnings.length > 0) setAsking(true);
              else apply();
            }}
          >
            Apply
          </button>
        )}
        <button
          type="button"
          className="button studio-chat-sm"
          onClick={() => {
            session.discard(id);
            actions.settled();
          }}
        >
          Discard
        </button>
        {place && actions.showPreview && (
          <button
            type="button"
            className="button studio-chat-sm studio-chat-peek"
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
          </button>
        )}
      </div>
      {stale && previewing && (
        <p className="studio-chat-note">
          Preview paused until you recalculate.
        </p>
      )}
      <ApplyPayoutWarningDialog
        warnings={asking && !stale ? proposal.payoutWarnings : []}
        applying={false}
        onConfirm={apply}
        onCancel={() => setAsking(false)}
      />
    </article>
  );
}

export function ProposalCard(props: Card) {
  const { card } = props;
  if (card.status === "waiting") return <Waiting {...props} />;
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
