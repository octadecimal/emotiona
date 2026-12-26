import { PanelFooter } from "@slotbench/ui/panel";
import type { Analysis } from "./evidence";

type Natural = Analysis["natural"];

/** Why a run has no natural odds, or nothing when it has them. */
export function naturalReason(natural: Natural): string | undefined {
  switch (natural.method) {
    case "unavailable":
      return `${natural.combinations.toLocaleString()} possibilities exceed the enumeration limit of ${natural.limit.toLocaleString()}. Search observations do not estimate natural odds.`;
    case "unsupported":
      return "Complete-round enumeration is unavailable for this game’s evaluator.";
    default:
      return undefined;
  }
}

export function NaturalReason({
  natural,
  lead = "Natural odds are unknown.",
}: {
  natural: Natural;
  lead?: string;
}) {
  const reason = naturalReason(natural);
  return (
    reason && (
      <p>
        <b>{lead}</b> {reason}
      </p>
    )
  );
}

/** The reason as a panel's last part. */
export function NaturalFooter({ natural }: { natural: Natural }) {
  return (
    naturalReason(natural) && (
      <PanelFooter>
        <NaturalReason natural={natural} />
      </PanelFooter>
    )
  );
}
