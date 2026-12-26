import type { ChatDockProps } from "../../chat/panel/dock";
import { useStudioValue } from "../../model/draft";
import { LazyBoundary } from "../lazy-boundary";
import { onDemand } from "../on-demand";

const chatDock = onDemand(
  async () => (await import("../../chat/panel/dock")).default,
);

/** Loads Ask Studio when it is first opened and keeps it from then on. */
export function ChatSlot(props: ChatDockProps) {
  const open = useStudioValue(props.surface.open);
  if (!open && !props.surface.session) return null;
  return (
    <LazyBoundary
      view={chatDock}
      loading={null}
      failure={(retry) => (
        <div className="studio-preview-notice studio-preview-card">
          <p role="alert">Ask Studio couldn't load.</p>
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
      {(ChatDock) => <ChatDock {...props} />}
    </LazyBoundary>
  );
}
