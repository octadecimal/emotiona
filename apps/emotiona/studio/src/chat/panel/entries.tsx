// Each entry of a conversation, in the thread and in the compact bar.

import type { ReactNode } from "react";
import type { ChatAccount } from "./account";
import {
  AnswerCard,
  ChoiceCard,
  CompactAnswer,
  CompactHandoff,
  HandoffCard,
} from "./answer-cards";
import { CompactEntry, ThreadEntry } from "./cards";
import type { CardProps } from "./cards";
import { useNeedsConnection } from "./connect-panel";
import { FailureCard } from "./failure-card";
import { dollars } from "./price";
import {
  CompactNewGame,
  CompactReplaced,
  NewGameReply,
  ReplacedCard,
} from "./new-game-card";
import {
  CompactProposal,
  ProposalCard,
  WaitingProposal,
} from "./proposal-card";
import { PastProposalCard, SavedWaitingCard } from "./saved-cards";
import type { Entry } from "./session";

type Props = CardProps & {
  readonly entry: Entry;
  readonly account: ChatAccount;
};

/** A source's failure looks the same in both. */
function failureCard({ entry, session, account }: Props): ReactNode {
  return entry.kind === "info" && entry.failure && entry.again ? (
    <FailureCard
      failure={entry.failure}
      words={entry.again}
      session={session}
      account={account}
    />
  ) : null;
}

function Cost({ entry }: { entry: Entry }) {
  return entry.cost ? (
    <p className="studio-chat-note studio-chat-cost">
      OpenRouter charged {dollars(entry.cost, 3)} for this reply.
    </p>
  ) : null;
}

function FullCard({ entry, account, ...props }: Props) {
  const connecting = useNeedsConnection(account);
  switch (entry.kind) {
    case "saved-card":
      return entry.reply.kind === "goals" ? (
        <WaitingProposal {...props} card={entry} />
      ) : (
        <SavedWaitingCard {...props} card={entry} compact={false} />
      );
    case "past-proposal":
      return <PastProposalCard card={entry} compact={false} />;
    case "proposal":
      return <ProposalCard {...props} card={entry} />;
    case "answer":
      return <AnswerCard {...props} card={entry} />;
    case "choice":
      return <ChoiceCard {...props} card={entry} />;
    case "handoff":
      return <HandoffCard {...props} card={entry} />;
    case "new-game":
      return <NewGameReply {...props} card={entry} />;
    case "replaced":
      return <ReplacedCard {...props} note={entry} />;
    default:
      return <ThreadEntry {...props} entry={entry} canSend={!connecting} />;
  }
}

function CompactCard({ entry, session, actions }: Props) {
  const props = { session, actions };
  switch (entry.kind) {
    case "saved-card":
      return <SavedWaitingCard {...props} card={entry} compact />;
    case "past-proposal":
      return <PastProposalCard card={entry} compact />;
    case "proposal":
      return <CompactProposal {...props} card={entry} />;
    case "answer":
      return <CompactAnswer {...props} card={entry} />;
    case "choice":
      return <ChoiceCard {...props} card={entry} />;
    case "handoff":
      return <CompactHandoff {...props} card={entry} />;
    case "new-game":
      return <CompactNewGame {...props} card={entry} />;
    case "replaced":
      return <CompactReplaced {...props} note={entry} />;
    default:
      return <CompactEntry {...props} entry={entry} />;
  }
}

export function InThread(props: Props) {
  return (
    <>
      {failureCard(props) ?? <FullCard {...props} />}
      <Cost entry={props.entry} />
    </>
  );
}

export function InBar(props: Props) {
  return (
    <>
      {failureCard(props) ?? <CompactCard {...props} />}
      <Cost entry={props.entry} />
    </>
  );
}
