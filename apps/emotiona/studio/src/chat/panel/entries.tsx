// Each entry of a conversation, in the thread and in the compact bar.

import type { ReactNode } from "react";
import type { ChatAccount } from "./account";
import { CompactEntry, ThreadEntry } from "./cards";
import type { CardProps } from "./cards";
import { useNeedsConnection } from "./connect-panel";
import { FailureCard } from "./failure-card";
import { dollars } from "./price";
import { CompactProposal, ProposalCard } from "./proposal-card";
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

export function InThread(props: Props) {
  const { entry, session, actions } = props;
  const connecting = useNeedsConnection(props.account);
  const rest = { session, actions };
  return (
    <>
      {failureCard(props) ??
        (entry.kind === "proposal" ? (
          <ProposalCard {...rest} card={entry} />
        ) : (
          <ThreadEntry {...rest} entry={entry} canSend={!connecting} />
        ))}
      <Cost entry={entry} />
    </>
  );
}

export function InBar(props: Props) {
  const { entry, session, actions } = props;
  const rest = { session, actions };
  return (
    <>
      {failureCard(props) ??
        (entry.kind === "proposal" ? (
          <CompactProposal {...rest} card={entry} />
        ) : (
          <CompactEntry {...rest} entry={entry} />
        ))}
      <Cost entry={entry} />
    </>
  );
}
