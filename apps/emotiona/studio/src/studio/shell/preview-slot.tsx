// The preview strip's place on a stage. The strip loads with the first preview,
// so a visit without one carries none of it.

import type { StudioDraft } from "../../model/draft";
import { useStudioValue } from "../../model/draft";
import { previewOf } from "../../model/proposal-preview";
import { LazyBoundary } from "../lazy-boundary";
import { onDemand } from "../on-demand";
import type { PreviewStripProps } from "./preview-strip";

const previewStrip = onDemand(
  async () => (await import("./preview-strip")).PreviewStrip,
);

export function PreviewSlot<Draft>({
  draft,
  ...props
}: Omit<PreviewStripProps, "preview" | "pending"> & {
  draft: StudioDraft<Draft>;
}) {
  const preview = useStudioValue(previewOf(draft));
  const pending = useStudioValue(draft.pending);
  if (!preview) return null;
  return (
    <LazyBoundary
      view={previewStrip}
      loading={null}
      failure={(retry) => (
        <div className="studio-preview-notice studio-preview-card">
          <p role="alert">The preview strip couldn't load.</p>
          <button
            type="button"
            className="button button-secondary"
            onClick={retry}
          >
            Try again
          </button>
        </div>
      )}
    >
      {(PreviewStrip) => (
        <PreviewStrip {...props} preview={preview} pending={pending} />
      )}
    </LazyBoundary>
  );
}
