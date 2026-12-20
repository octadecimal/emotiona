import { useId } from "react";
import {
  maximumReturnLabels,
  readMaximumReturnPolicy,
} from "../round-contract/maximum-return";
import { useStudioValue, type StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import { resolveActiveTargets } from "../model/active-targets";
import { multiplier } from "../model/live-mix-display";

const descriptions = {
  "hard-stop": "Credit up to the threshold and end the round immediately.",
  "capped-continuation":
    "Finish the round. Awards after the threshold receive zero additional credit.",
  "natural-limit":
    "Finish the round and credit every award. A natural maximum requires mathematical evidence.",
  "pool-exclusion":
    "Finish the round and retain its natural return in the search statistics. Exclude the entire seed from the weighted pool if its return exceeds the threshold.",
};

export function MaximumReturnControl({
  draft,
  disabled = false,
}: {
  draft: StudioDraft<LinesDraft>;
  disabled?: boolean;
}) {
  const { value } = useStudioValue(draft.revision);
  const kind = value.maximumReturnPolicy?.kind ?? "hard-stop";
  const id = useId();
  return (
    <section className="studio-preview-card studio-maximum-return">
      <label htmlFor={id}>Maximum return policy</label>
      <select
        id={id}
        aria-describedby={`${id}-description`}
        disabled={disabled}
        value={kind}
        onChange={(event) => {
          const selected = event.currentTarget.value;
          const maximumReturnPolicy =
            selected === "hard-stop"
              ? undefined
              : readMaximumReturnPolicy({ version: 1, kind: selected });
          draft.edit("Change maximum return policy", (value) => ({
            ...value,
            maximumReturnPolicy,
          }));
        }}
      >
        {Object.entries(maximumReturnLabels).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <p id={`${id}-description`}>
        Threshold {multiplier(resolveActiveTargets(value).mix.cap)}.{" "}
        {descriptions[kind]}
      </p>
    </section>
  );
}
