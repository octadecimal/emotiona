import { Segmented as SegmentedRadioGroup } from "@slotbench/ui/segmented";
import { useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import { reelViewing } from "../model/reel-viewing";

export function ReelScrollMode({
  draft,
  disabled,
}: {
  draft: StudioDraft<LinesDraft>;
  disabled: boolean;
}) {
  const view = reelViewing(draft);
  const linked = useStudioValue(view.linked);
  return (
    <SegmentedRadioGroup
      ariaLabel="Scroll mode"
      className="studio-reels-mode"
      value={linked ? "linked" : "single"}
      options={[
        { value: "single", label: "One reel", disabled },
        { value: "linked", label: "Move together", disabled },
      ]}
      onChange={(next) => view.linked.set(next === "linked")}
    />
  );
}
