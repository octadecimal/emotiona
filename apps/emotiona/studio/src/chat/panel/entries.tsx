import { Button } from "@slotbench/ui/button";
// Each entry of a conversation, in the thread and in the compact bar.

import { use } from "react";
import type { ReactNode } from "react";
import type { ChatAccount } from "./account";
import {
  AnswerCard,
  ChoiceCard,
  CompactAnswer,
  CompactHandoff,
  HandoffCard,
} from "./answer-cards";
import { CompactEntry, InfoCard, ThreadEntry } from "./cards";
import type { CardProps } from "./cards";
import { useNeedsConnection } from "./connect-panel";
import { FailureCard } from "./failure-card";
import { dollars } from "./price";
import { featureNames, readCreationTarget } from "./new-game-view";
import {
  CompactNewGame,
  CompactReplaced,
  CreatedGameCard,
  CreationSteps,
  NewGameCard,
  NewGameReply,
  ReplacedCard,
} from "./new-game-card";
import {
  CompactProposal,
  ProposalCard,
  WaitingProposal,
} from "./proposal-card";
import { PastProposalCard, SavedWaitingCard } from "./saved-cards";
import { GameOpenerContext } from "./open-game";
import type { Conversation, Entry, HomeChatSession } from "./session";

type Props = CardProps & {
  readonly entry: Entry;
  readonly account: ChatAccount;
};

/** A source's failure looks the same in both. */
function failureCard({
  entry,
  session,
  account,
}: Omit<Props, "session" | "actions"> & { session: Conversation }): ReactNode {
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
    case "created-game":
      return <CreatedGameCard {...props} card={entry} />;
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
    case "created-game":
      return <CreatedGameCard {...props} card={entry} compact />;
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

/** Home can report failures and build a game without an open draft. */
export function HomeEntry({
  entry,
  session,
  account,
  actions,
  compact = false,
}: Omit<Props, "session"> & { session: HomeChatSession; compact?: boolean }) {
  const opener = use(GameOpenerContext);
  const connecting = useNeedsConnection(account);
  const failure = failureCard({ entry, session, account });
  let content: ReactNode = failure;
  if (!failure) {
    if (entry.kind === "user" && !compact)
      content = <p className="studio-chat-user">{entry.text}</p>;
    if (entry.kind === "info")
      content = (
        <InfoCard entry={entry} session={session} canSend={!connecting} />
      );
    if (entry.kind === "new-game") {
      if (entry.status === "waiting")
        content = compact ? (
          <CompactNewGame card={entry} actions={actions} />
        ) : (
          <NewGameCard name={entry.name} game={entry.game}>
            <CreationSteps
              targetRtp={
                readCreationTarget(entry.game.figures.targets?.rtp) ?? null
              }
              features={featureNames(entry.game.draft)}
            />
            <div className="studio-chat-actions">
              {opener && (
                <Button
                  type="button"
                  variant="secondary"
                  className="studio-chat-sm"
                  onClick={({ currentTarget }) => {
                    const { name, game, id } = entry;
                    opener.open(
                      {
                        id: "described-game",
                        name,
                        label: name,
                        kind: "custom",
                        input: () => game.draft,
                      },
                      currentTarget,
                      () => session.markCreated(id),
                      session,
                    );
                  }}
                >
                  Create game
                </Button>
              )}
              <Button
                type="button"
                className="studio-chat-sm"
                onClick={() => {
                  session.discard(entry.id);
                  actions.settled();
                }}
              >
                Discard
              </Button>
            </div>
          </NewGameCard>
        );
      else if (entry.status === "discarded")
        content = (
          <p className="studio-chat-note">Discarded the new game proposal.</p>
        );
    }
  }
  return (
    <>
      {content}
      <Cost entry={entry} />
    </>
  );
}
