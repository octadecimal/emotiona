// Each entry of a conversation, in the thread and in the compact bar.

import { CompactEntry, ThreadEntry } from "./cards";
import type { CardProps } from "./cards";
import { CompactProposal, ProposalCard } from "./proposal-card";
import type { Entry } from "./session";

export function InThread({ entry, ...props }: CardProps & { entry: Entry }) {
  return entry.kind === "proposal" ? (
    <ProposalCard {...props} card={entry} />
  ) : (
    <ThreadEntry {...props} entry={entry} />
  );
}

export function InBar({ entry, ...props }: CardProps & { entry: Entry }) {
  return entry.kind === "proposal" ? (
    <CompactProposal {...props} card={entry} />
  ) : (
    <CompactEntry {...props} entry={entry} />
  );
}
