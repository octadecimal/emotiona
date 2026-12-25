import { useEffect, useState } from "react";
import { useStudioValue } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import type { EditorProps } from "../model/registry";
import { currentRunDraft, type RunDraftIdentity } from "./draft-identity";

function comparison(
  current: RunDraftIdentity | null,
  frozen: RunDraftIdentity | null,
) {
  const mathChanged =
    current !== null && frozen !== null && current.mathHash !== frozen.mathHash;
  const comparable = current?.payoutPlan != null && frozen?.payoutPlan != null;
  const planChanged = comparable && current.payoutPlan !== frozen.payoutPlan;
  const changed =
    mathChanged && planChanged
      ? "game and payout plan"
      : mathChanged
        ? "game"
        : planChanged
          ? "payout plan"
          : null;
  if (changed) {
    return {
      message:
        "This run’s frozen evidence differs from the current draft’s " +
        changed +
        ".",
      changed: true,
      matches: false,
    };
  }
  return {
    message: comparable
      ? "This run matches the current game and payout plan."
      : "Studio could not confirm whether this run matches the current draft.",
    changed: false,
    matches: comparable,
  };
}

export function useRunDraftStatus(
  draft: EditorProps<LinesDraft>["draft"],
  frozen: RunDraftIdentity | null,
) {
  const { value } = useStudioValue(draft.revision);
  const [checked, setChecked] = useState<{
    value: LinesDraft;
    identity: RunDraftIdentity | null;
  }>();
  useEffect(() => {
    let active = true;
    function finish(identity: RunDraftIdentity | null) {
      if (active) setChecked({ value, identity });
    }
    void currentRunDraft(value).then(finish, () => finish(null));
    return () => {
      active = false;
    };
  }, [value]);
  return checked?.value === value
    ? comparison(checked.identity, frozen)
    : {
        message: "Checking this run against the current draft…",
        changed: false,
        matches: false,
      };
}

export type RunMatch = "checking" | "matches" | "changed" | "unconfirmed";

export type RunChange = "math" | "plan";

/** Compares two known drafts. A payout plan nobody could read confirms nothing. */
export function matchRun(
  current: RunDraftIdentity | null,
  frozen: RunDraftIdentity | null,
): Exclude<RunMatch, "checking"> {
  const { changed, matches } = comparison(current, frozen);
  if (changed) return "changed";
  return matches ? "matches" : "unconfirmed";
}

/**
 * How a run's frozen draft compares with every committed edit since. `frozen`
 * is undefined until the run is read, and null when it cannot be read. While a
 * new edit resolves, the previous one stands, so controls do not flicker.
 */
export function useRunComparison(
  value: LinesDraft | null | undefined,
  frozen: RunDraftIdentity | null | undefined,
): { match: RunMatch; change?: RunChange } {
  const [current, setCurrent] = useState<{
    identity: RunDraftIdentity | null;
  }>();
  const wanted = frozen ? value : undefined;
  // A draft that stopped being followed says nothing about the next comparison.
  if (!wanted && current) setCurrent(undefined);
  useEffect(() => {
    if (!wanted) return;
    let active = true;
    function finish(identity: RunDraftIdentity | null) {
      if (!active) return;
      setCurrent((previous) =>
        previous &&
        previous.identity?.mathHash === identity?.mathHash &&
        previous.identity?.payoutPlan === identity?.payoutPlan
          ? previous
          : { identity },
      );
    }
    void currentRunDraft(wanted).then(finish, () => finish(null));
    return () => {
      active = false;
    };
  }, [wanted]);
  if (frozen === null) return { match: "unconfirmed" };
  if (!frozen || !current) return { match: "checking" };
  const match = matchRun(current.identity, frozen);
  if (match !== "changed") return { match };
  const math = current.identity?.mathHash !== frozen.mathHash;
  return { match: "changed", change: math ? "math" : "plan" };
}

export function useRunMatch(
  value: LinesDraft | null | undefined,
  frozen: RunDraftIdentity | null | undefined,
): RunMatch {
  return useRunComparison(value, frozen).match;
}
