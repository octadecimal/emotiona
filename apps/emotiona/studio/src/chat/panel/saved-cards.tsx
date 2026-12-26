import { Button } from "@slotbench/ui/button";
import { useStudioValue } from "../../model/draft";
import { draftFingerprint } from "../draft-fingerprint";
import { Head, Figures, Status } from "./cards";
import type { CardProps } from "./cards";
import type { PastProposal, SavedCard } from "./session";

export function SavedWaitingCard({
  card,
  session,
  actions,
  compact,
}: CardProps & { card: SavedCard; compact: boolean }) {
  const choice = card.reply.kind === "choice";
  const { value } = useStudioValue(session.draft.revision);
  const changed =
    card.base !== undefined && draftFingerprint(value) !== card.base;
  const name =
    card.reply.kind === "new-game"
      ? "New game proposal"
      : choice
        ? "Question"
        : "Proposal";
  const lead = card.rebuilding
    ? "Recalculating"
    : changed
      ? "Out of date"
      : "Saved";
  if (compact) {
    return (
      <div className="studio-chat-line">
        <Status tone="attention" />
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
  return (
    <article className="studio-chat-reply is-waiting" aria-label={name}>
      <Head
        tone="attention"
        title={card.title}
        small={
          card.rebuilding
            ? "Studio is recalculating this card."
            : changed
              ? "Out of date: the game changed after Studio computed this."
              : "Recalculate to review this saved card."
        }
      />
      <div className="studio-chat-actions">
        <Button
          type="button"
          variant="secondary"
          className="studio-chat-sm"
          disabled={card.rebuilding}
          onClick={() => void session.rebuild(card.id)}
        >
          Recalculate
        </Button>
        <Button
          type="button"
          className="studio-chat-sm"
          onClick={() => {
            session.discard(card.id);
            actions.settled();
          }}
        >
          Discard
        </Button>
      </div>
    </article>
  );
}

export function PastProposalCard({
  card,
  compact,
}: {
  card: PastProposal;
  compact: boolean;
}) {
  if (card.status !== "applied") {
    return (
      <p className="studio-chat-note">
        {card.status === "replaced"
          ? "Replaced by the recalculated proposal below."
          : `Discarded “${card.title}”. Nothing changed.`}
      </p>
    );
  }
  if (compact) {
    return (
      <div className="studio-chat-line">
        <Status tone="passed" />
        <span className="studio-chat-changed">Applied: {card.title}</span>
      </div>
    );
  }
  return (
    <article className="studio-chat-reply" aria-label="Applied proposal">
      <Head tone="passed" title={`Applied: ${card.what}`} small={card.title} />
      {card.figures.length > 0 && (
        <Figures figures={card.figures} estimate={card.estimate} />
      )}
    </article>
  );
}
