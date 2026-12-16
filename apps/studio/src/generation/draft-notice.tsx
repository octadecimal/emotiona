import { useEffect, useState } from "react";
import { useStudioValue } from "../studio-preview/draft";
import type { LinesDraft } from "../studio-preview/lines-draft";
import type { EditorProps } from "../studio-preview/registry";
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
    };
  }
  return {
    message: comparable
      ? "This run matches the current game and payout plan."
      : "Studio could not confirm whether this run matches the current draft.",
    changed: false,
  };
}

export function DraftNotice({
  draft,
  frozen,
}: {
  draft: EditorProps<LinesDraft>["draft"];
  frozen: RunDraftIdentity | null;
}) {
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
  const result =
    checked?.value === value
      ? comparison(checked.identity, frozen)
      : {
          message: "Checking this run against the current draft…",
          changed: false,
        };
  return (
    <p className="studio-preview-card" role="status">
      {result.message}
      {result.changed &&
        " Review and replay use the frozen run. Generate again to use the current draft."}
    </p>
  );
}
