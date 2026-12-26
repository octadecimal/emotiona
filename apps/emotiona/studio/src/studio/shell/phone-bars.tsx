import { buttonClassName } from "@slotbench/ui/button";
import { useId, useLayoutEffect, useRef } from "react";
import type { ReactNode, RefObject } from "react";
import type { StudioDraft } from "../../model/draft";
import { stageOrder, stages } from "../../model/registry";
import type {
  PlaytestLaunchOptions,
  Stage,
  StudioRegistry,
  StudioStageSection,
  StudioStageSections,
} from "../../model/registry";
import {
  ShellCheckIcon,
  ShellDashIcon,
  ShellLockIcon,
  ShellMoreIcon,
  ShellPlayIcon,
  ShellStageIcon,
} from "./icons";
import {
  readStageMark,
  useStageMarks,
  type StageMarkInputs,
} from "./stage-marks";
import { LOCKED_STAGE_REASON } from "./stage-state";
import { preloadOnIntent } from "./view-slot";
import { StudioHome } from "./studio-home";

export function PhoneTopBar<Draft>({
  gameName,
  saveLabel,
  saveAttention,
  pending,
  jumpButton,
  PlaytestView,
  playtestToggle,
  moreButtonRef,
  moreOpen,
  onOpenPlaytest,
  onToggleMore,
  onGoToWelcome,
}: {
  gameName: string;
  saveLabel: string;
  saveAttention: boolean;
  pending: boolean;
  jumpButton: ReactNode;
  playtestToggle: RefObject<HTMLButtonElement | null>;
  PlaytestView: StudioRegistry<Draft>["playtest"];
  moreButtonRef: RefObject<HTMLButtonElement | null>;
  moreOpen: boolean;
  onOpenPlaytest: (options?: PlaytestLaunchOptions) => void;
  onToggleMore: () => void;
  onGoToWelcome: ((trigger: HTMLButtonElement) => void) | undefined;
}) {
  return (
    <header className="studio-shell-ptop">
      <StudioHome iconOnly onGoToWelcome={onGoToWelcome} />
      <div className="studio-shell-ptop-title">
        <div className="studio-shell-ptop-name">{gameName}</div>
        <div
          className={`ui-label studio-shell-ptop-state${saveAttention ? " is-warn" : ""}`}
        >
          {saveLabel}
        </div>
      </div>
      {jumpButton}
      {PlaytestView && (
        <button
          type="button"
          className={buttonClassName({
            icon: true,
            className: "studio-shell-ptop-btn",
          })}
          ref={playtestToggle}
          aria-label="Playtest"
          title="Playtest"
          disabled={pending}
          {...preloadOnIntent(PlaytestView)}
          onClick={() => onOpenPlaytest()}
        >
          <ShellPlayIcon size={18} />
        </button>
      )}
      <button
        ref={moreButtonRef}
        type="button"
        className={buttonClassName({
          icon: true,
          className: "studio-shell-ptop-btn",
        })}
        aria-label="More"
        title="More"
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        aria-controls="studio-more-sheet"
        onClick={onToggleMore}
      >
        <ShellMoreIcon size={18} />
      </button>
    </header>
  );
}

export function PhoneSectionStrip<Draft>({
  sections,
  activeSectionId,
  draft,
  pending,
  sectionLocked,
  onSelectSection,
  onLockedAttempt,
}: {
  sections: StudioStageSections<Draft>;
  activeSectionId: string;
  draft: StudioDraft<Draft>;
  pending: boolean;
  sectionLocked: (section: StudioStageSection) => boolean;
  onSelectSection: (section: StudioStageSection) => void;
  onLockedAttempt: () => void;
}) {
  const lockedReasonId = useId();
  const stripRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const strip = stripRef.current;
    const current = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!strip || !current || strip.scrollWidth <= strip.clientWidth) return;
    const stripBox = strip.getBoundingClientRect();
    const box = current.getBoundingClientRect();
    const start = box.left - stripBox.left + strip.scrollLeft;
    const end = start + box.width;
    if (start < strip.scrollLeft) strip.scrollLeft = Math.max(0, start - 14);
    else if (end > strip.scrollLeft + strip.clientWidth) {
      strip.scrollLeft = end - strip.clientWidth + 14;
    }
  }, [activeSectionId]);

  return (
    <div
      ref={stripRef}
      className="ui-strip studio-shell-strip"
      role={sections.navRole ?? "group"}
      aria-label={sections.navLabel}
    >
      <span id={lockedReasonId} className="studio-preview-sr-only">
        {LOCKED_STAGE_REASON}
      </span>
      {sections.items.map((section) => {
        const locked = sectionLocked(section);
        const active = !locked && activeSectionId === section.id;
        return (
          <button
            key={section.id}
            type="button"
            className={`studio-shell-strip-pill${locked ? " is-lock" : ""}`}
            data-tour={section.tourId}
            aria-current={active ? "page" : undefined}
            aria-pressed={active}
            aria-disabled={locked || pending ? "true" : undefined}
            aria-describedby={locked ? lockedReasonId : undefined}
            onClick={() => {
              if (locked) {
                onLockedAttempt();
                return;
              }
              if (draft.pending.get()) return;
              onSelectSection(section);
            }}
          >
            {locked && <ShellLockIcon size={12} />}
            <span>{section.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function PhoneStageBar<Draft>({
  available,
  playtestOpen,
  stageButtons,
  onOpenStage,
  ...inputs
}: StageMarkInputs<Draft> & {
  available: readonly Stage[];
  playtestOpen: boolean;
  stageButtons: RefObject<Partial<Record<Stage, HTMLButtonElement | null>>>;
  onOpenStage: (next: Stage) => void;
}) {
  const { stage, registry } = inputs;
  const lockedReasonId = useId();
  const marks = useStageMarks(inputs);
  return (
    <nav className="studio-shell-bnav" aria-label="Studio stages">
      <span id={lockedReasonId} className="studio-preview-sr-only">
        {LOCKED_STAGE_REASON}
      </span>
      {stageOrder.map((id) => {
        const ready = available.includes(id);
        const isCurrent = !playtestOpen && stage === id;
        const { kind, detail } = readStageMark(marks, id, ready, isCurrent);
        const isLocked = kind === "lock";
        const cls = [
          "studio-shell-bnav-btn",
          isCurrent ? "is-cur" : "",
          isLocked ? "is-lock" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <button
            key={id}
            ref={(element) => {
              stageButtons.current[id] = element;
            }}
            type="button"
            className={cls}
            data-stage={id}
            data-tour={`stage-${id}`}
            aria-current={isCurrent ? "page" : undefined}
            aria-description={detail}
            aria-describedby={isLocked ? lockedReasonId : undefined}
            disabled={!ready}
            {...(ready && preloadOnIntent(registry.editors[id]?.View))}
            onClick={() => onOpenStage(id)}
          >
            <ShellStageIcon stage={id} size={18} />
            {(kind === "done" || kind === "dash") && (
              <span
                className={`studio-shell-bnav-mark is-${kind}`}
                aria-hidden="true"
              >
                {kind === "done" ? (
                  <ShellCheckIcon size={10} />
                ) : (
                  <ShellDashIcon size={10} />
                )}
              </span>
            )}
            <span className="studio-shell-bnav-label">{stages[id]}</span>
            {!ready && (
              <span className="studio-preview-sr-only"> Unavailable</span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
