import { useEffect } from "react";
import { useStudioValue } from "../../model/draft";
import type { StudioDraft } from "../../model/draft";
import type { StudioRegistry } from "../../model/registry";

/** Stays mounted in Playtest, where a failed load also offers Reload. */
export function UnsavedWorkWarning<Draft>({
  draft,
}: {
  draft: StudioDraft<Draft>;
}) {
  const dirty = useStudioValue(draft.dirty);
  const pending = useStudioValue(draft.pending);
  useEffect(() => {
    if (!dirty && !pending) return;
    function warn(event: BeforeUnloadEvent) {
      if (draft.dirty.get() || draft.pending.get()) event.preventDefault();
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft, dirty, pending]);
  return null;
}

export function DraftStatus<Draft>({
  draft,
  registry,
  saved,
  sandbox = false,
}: {
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  saved: boolean;
  sandbox?: boolean;
}) {
  useStudioValue(draft.revision);
  const stale = useStudioValue(draft.estimatesStale);
  const dirty = useStudioValue(draft.dirty);
  const pending = useStudioValue(draft.pending);
  const summary = registry.footerSummary?.(draft);
  const saveStatus = sandbox
    ? undefined
    : dirty
      ? "Unsaved changes"
      : saved && (pending ? "Applied changes saved" : "All changes saved");
  return (
    <footer className="studio-preview-status">
      {summary?.targetRtp && (
        <span className="studio-preview-status-metric">
          Target RTP <strong>{summary.targetRtp}</strong>
        </span>
      )}
      {summary?.hitRate && (
        <span className="studio-preview-status-metric">
          Hit rate <strong>{summary.hitRate}</strong>
        </span>
      )}
      <div
        className="studio-preview-actions studio-preview-status-badges"
        role="status"
      >
        {sandbox && (
          <span className="studio-tour-sandbox-badge">Tour sandbox</span>
        )}
        {stale && <span>Estimates stale</span>}
        {pending && <span>Unapplied inspector changes</span>}
        {saveStatus && <span>{saveStatus}</span>}
      </div>
      <span className="studio-preview-status-source">
        {sandbox ? "Tour sandbox" : saved ? "Saved game" : "Session-only draft"}
      </span>
    </footer>
  );
}

export function useRegisteredIssueCount<Draft>(
  registry: StudioRegistry<Draft>,
  draft: StudioDraft<Draft>,
  issuesAvailable: boolean,
): number {
  useStudioValue(draft.revision);
  useStudioValue(draft.estimatesStale);
  if (!registry.panels.issues || !issuesAvailable || !registry.issueCount)
    return 0;
  const count = registry.issueCount(draft);
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}
