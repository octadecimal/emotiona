import { showToast } from "@slotbench/ui/toast";
import type { StudioDraft } from "../model/draft";

/** Offers Undo only for the revision created by the completed edit. */
export function showDraftEditToast<Draft>(
  draft: StudioDraft<Draft>,
  before: ReturnType<StudioDraft<Draft>["revision"]["get"]>,
  message: string,
) {
  const applied = draft.revision.get();
  if (before === applied) return;
  const history = draft.history.get();
  showToast({
    message,
    action: {
      label: "Undo",
      onClick: () => {
        if (
          !draft.pending.get() &&
          draft.revision.get() === applied &&
          draft.history.get() === history
        )
          draft.undo();
      },
    },
  });
}
