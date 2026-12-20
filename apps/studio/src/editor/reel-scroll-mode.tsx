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
    <div className="studio-reels-mode" role="group" aria-label="Scroll mode">
      <button
        type="button"
        aria-pressed={!linked}
        disabled={disabled}
        onClick={() => view.linked.set(false)}
      >
        One reel
      </button>
      <button
        type="button"
        aria-pressed={linked}
        disabled={disabled}
        onClick={() => view.linked.set(true)}
      >
        Move together
      </button>
    </div>
  );
}
