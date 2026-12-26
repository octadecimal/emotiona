import { Button } from "@slotbench/ui/button";
import { useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import {
  detachAllSections,
  modeTransitionLabel,
  overrideSection,
  revertAllSections,
  revertSection,
} from "../model/mode-overrides";
import type {
  ModeOverrideSection,
  ResolvedModeDraft,
} from "../model/mode-overrides";
import "./mode-inheritance-bar.css";

const overviewSections: readonly {
  readonly key: ModeOverrideSection;
  readonly label: string;
}[] = [
  { key: "reels", label: "Reels" },
  { key: "paytable", label: "Paytable" },
  { key: "lines", label: "Paylines" },
  { key: "winRules", label: "Win Rules" },
];

export function ModeInheritanceBar({
  draft,
  resolved,
  section,
  onTransition,
}: {
  draft: StudioDraft<LinesDraft>;
  resolved: ResolvedModeDraft;
  section: ModeOverrideSection | "overview";
  onTransition?: () => void;
}) {
  const pending = useStudioValue(draft.pending);
  if (!resolved.isChild) return null;

  const { modeId, modeLabel, overridden } = resolved;

  function runEdit(label: string, change: (current: LinesDraft) => LinesDraft) {
    if (draft.pending.get()) return;
    draft.edit(label, change);
    onTransition?.();
  }

  if (section === "overview") {
    const overriddenNames = overviewSections
      .filter(({ key }) => overridden[key])
      .map(({ label }) => label);
    const anyOverridden = overriddenNames.length > 0;
    const allOverridden = overriddenNames.length === overviewSections.length;
    return (
      <div
        className={`studio-mode-bar${anyOverridden ? " is-overridden" : ""}`}
        role="region"
        aria-label={`${modeLabel} inheritance`}
        data-mode-bar="overview"
        data-inheritance={anyOverridden ? "overridden" : "inherited"}
      >
        <span className="studio-mode-bar-status">
          <span className="studio-mode-bar-dot" aria-hidden="true" />
          {anyOverridden
            ? allOverridden
              ? `Overridden in ${modeLabel}`
              : `Overridden in ${modeLabel} · ${overriddenNames.join(", ")}`
            : "Inherited from Base game"}
        </span>
        <div className="studio-mode-bar-actions">
          {!allOverridden && (
            <Button
              type="button"
              variant="secondary"
              wrap
              disabled={pending}
              onClick={() =>
                runEdit(
                  modeTransitionLabel(modeLabel, "detach-all"),
                  (current) => detachAllSections(current, modeId),
                )
              }
            >
              Detach all
            </Button>
          )}
          {anyOverridden && (
            <Button
              type="button"
              variant="secondary"
              wrap
              disabled={pending}
              onClick={() =>
                runEdit(
                  modeTransitionLabel(modeLabel, "revert-all"),
                  (current) => revertAllSections(current, modeId),
                )
              }
            >
              Revert to Base
            </Button>
          )}
        </div>
      </div>
    );
  }

  const isOverridden = overridden[section];
  return (
    <div
      className={`studio-mode-bar${isOverridden ? " is-overridden" : ""}`}
      role="region"
      aria-label={`${modeLabel} inheritance`}
      data-mode-bar={section}
      data-inheritance={isOverridden ? "overridden" : "inherited"}
    >
      <span className="studio-mode-bar-status">
        <span className="studio-mode-bar-dot" aria-hidden="true" />
        {isOverridden
          ? `Overridden in ${modeLabel}`
          : "Inherited from Base game"}
      </span>
      <div className="studio-mode-bar-actions">
        {isOverridden ? (
          <Button
            type="button"
            variant="secondary"
            wrap
            disabled={pending}
            onClick={() =>
              runEdit(
                modeTransitionLabel(modeLabel, "revert", section),
                (current) => revertSection(current, modeId, section),
              )
            }
          >
            Revert to Base
          </Button>
        ) : (
          <>
            <Button
              type="button"
              wrap
              disabled={pending}
              onClick={() =>
                runEdit(
                  modeTransitionLabel(modeLabel, "override", section),
                  (current) => overrideSection(current, modeId, section),
                )
              }
            >
              Override
            </Button>
            <Button
              type="button"
              variant="secondary"
              wrap
              disabled={pending}
              onClick={() =>
                runEdit(
                  modeTransitionLabel(modeLabel, "detach-all"),
                  (current) => detachAllSections(current, modeId),
                )
              }
            >
              Detach all
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
