import { Fragment, useEffect, useId, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import type { StudioDraft } from "../../model/draft";
import { stageOrder, stages } from "../../model/registry";
import type {
  PlaytestLaunchOptions,
  Stage,
  StudioFooterSummary,
  StudioRegistry,
  StudioStageSection,
  StudioStageSections,
} from "../../model/registry";
import {
  ShellCheckIcon,
  ShellLockIcon,
  ShellPanelIcon,
  ShellPlayIcon,
} from "./icons";
import { LOCKED_STAGE_REASON, type StageMark } from "./stage-state";
import { preloadOnIntent } from "./view-slot";

function stageTooltipStatus(
  id: Stage,
  isCurrent: boolean,
  ready: boolean,
  mark: StageMark,
  meta: string | undefined,
): string {
  if (!ready) return "unavailable";
  if (isCurrent) return "current";
  if (mark === "done") return "done";
  if (mark === "lock") return LOCKED_STAGE_REASON;
  if (mark === "optional") return "optional";
  return meta ? `target ${meta}` : "ready";
}

export function DesktopRail<Draft>({
  slim,
  onToggleSlim,
  stage,
  available,
  registry,
  draft,
  pending,
  playtestOpen,
  stageMarks,
  stageMetas,
  stageButtons,
  currentSections,
  activeSectionId,
  sectionLocked,
  summary,
  onOpenStage,
  onSelectSection,
  onLockedAttempt,
  onOpenPlaytest,
}: {
  slim: boolean;
  onToggleSlim: () => void;
  stage: Stage | undefined;
  available: readonly Stage[];
  registry: StudioRegistry<Draft>;
  draft: StudioDraft<Draft>;
  pending: boolean;
  playtestOpen: boolean;
  stageMarks: Record<Stage, StageMark>;
  stageMetas: Partial<Record<Stage, string>>;
  stageButtons: RefObject<Partial<Record<Stage, HTMLButtonElement | null>>>;
  currentSections: StudioStageSections<Draft> | undefined;
  activeSectionId: string;
  sectionLocked: (section: StudioStageSection) => boolean;
  summary: StudioFooterSummary | undefined;
  onOpenStage: (next: Stage) => void;
  onSelectSection: (section: StudioStageSection) => void;
  onLockedAttempt: () => void;
  onOpenPlaytest: (options?: PlaytestLaunchOptions) => void;
}) {
  const lockedReasonId = useId();
  const [hoveredTip, setHoveredTip] = useState<{
    readonly key: string;
    readonly anchor: HTMLElement;
  } | null>(null);
  const PlaytestView = registry.playtest;

  useEffect(() => {
    if (!hoveredTip) return;
    const clear = () => setHoveredTip(null);
    window.addEventListener("scroll", clear, true);
    window.addEventListener("resize", clear);
    return () => {
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("resize", clear);
    };
  }, [hoveredTip]);

  let lastGroup: string | undefined;
  let tooltipContent: ReactNode = null;

  function showTooltip(key: string, anchor: HTMLElement) {
    setHoveredTip({ key, anchor });
  }

  function hideTooltip(key: string) {
    setHoveredTip((cur) => (cur?.key === key ? null : cur));
  }

  function tooltipStyle(): CSSProperties | undefined {
    if (!hoveredTip || !hoveredTip.anchor.isConnected) return undefined;
    const rect = hoveredTip.anchor.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return undefined;
    const centerY = Math.round(rect.top + rect.height / 2);
    const top = Math.max(20, Math.min(window.innerHeight - 20, centerY));
    const left = Math.round(rect.right + 8);
    return { top, left };
  }

  return (
    <div className={`studio-shell-rail${slim ? " is-slim" : ""}`}>
      <span id={lockedReasonId} className="studio-preview-sr-only">
        {LOCKED_STAGE_REASON}
      </span>
      {!slim && (
        <div className="ui-eyebrow studio-shell-rail-eyebrow">Workflow</div>
      )}
      <nav className="studio-shell-stages" aria-label="Studio stages">
        {stageOrder.map((id, index) => {
          const ready = available.includes(id);
          const isCurrent = !playtestOpen && stage === id;
          const mark = ready ? stageMarks[id] : "";
          const isDone = !isCurrent && mark === "done";
          const isLocked = ready && mark === "lock";
          const meta = stageMetas[id];
          const tipKey = `stage:${id}`;
          const showTip = hoveredTip?.key === tipKey && (slim || isLocked);
          if (showTip) {
            tooltipContent = slim ? (
              <>
                <b>{stages[id]}</b>
                <span className="ui-label">
                  {stageTooltipStatus(id, isCurrent, ready, mark, meta)}
                </span>
                <span className="ui-key">G</span>
                <span className="ui-key">{index + 1}</span>
              </>
            ) : (
              <span className="ui-label">{LOCKED_STAGE_REASON}</span>
            );
          }

          const badge = isCurrent ? (
            index + 1
          ) : isDone ? (
            <ShellCheckIcon size={14} />
          ) : isLocked ? (
            <ShellLockIcon size={14} />
          ) : (
            index + 1
          );

          const stageClass = [
            "studio-shell-stage",
            isCurrent ? "is-cur" : "",
            isDone ? "is-done" : "",
            isLocked ? "is-lock" : "",
          ]
            .filter(Boolean)
            .join(" ");

          const preload = ready
            ? preloadOnIntent(registry.editors[id]?.View)
            : undefined;

          return (
            <div key={id} className="studio-shell-stage-wrap">
              <button
                ref={(element) => {
                  stageButtons.current[id] = element;
                }}
                type="button"
                className={stageClass}
                data-stage={id}
                data-tour={`stage-${id}`}
                aria-current={isCurrent ? "page" : undefined}
                aria-label={
                  slim
                    ? ready
                      ? stages[id]
                      : `${stages[id]} Unavailable`
                    : undefined
                }
                aria-description={meta}
                aria-describedby={isLocked ? lockedReasonId : undefined}
                disabled={!ready}
                onPointerEnter={(event) => {
                  preload?.onPointerEnter();
                  if (slim || isLocked)
                    showTooltip(tipKey, event.currentTarget);
                }}
                onPointerLeave={() => hideTooltip(tipKey)}
                onFocus={(event) => {
                  preload?.onFocus();
                  if (slim || isLocked)
                    showTooltip(tipKey, event.currentTarget);
                }}
                onBlur={() => hideTooltip(tipKey)}
                onClick={() => onOpenStage(id)}
              >
                <span className="studio-shell-stage-badge" aria-hidden="true">
                  {badge}
                </span>
                {!slim && (
                  <>
                    <span className="studio-shell-stage-label">
                      {stages[id]}
                    </span>
                    {!ready && (
                      <span className="studio-preview-sr-only">
                        {" "}
                        Unavailable
                      </span>
                    )}
                    {meta && (
                      <span
                        className="studio-shell-stage-meta"
                        aria-hidden="true"
                      >
                        {meta}
                      </span>
                    )}
                  </>
                )}
              </button>
              {!slim && isCurrent && currentSections && (
                <div
                  className="studio-shell-kids"
                  role={currentSections.navRole ?? "group"}
                  aria-label={currentSections.navLabel}
                >
                  {currentSections.items.map((section) => {
                    const groupHeader =
                      section.group && section.group !== lastGroup
                        ? section.group
                        : undefined;
                    lastGroup = section.group;
                    const locked = sectionLocked(section);
                    const active = !locked && activeSectionId === section.id;
                    const secTipKey = `sec:${id}:${section.id}`;
                    const showSecTip = locked && hoveredTip?.key === secTipKey;
                    if (showSecTip) {
                      tooltipContent = (
                        <span className="ui-label">{LOCKED_STAGE_REASON}</span>
                      );
                    }
                    return (
                      <Fragment key={section.id}>
                        {groupHeader && (
                          <div className="ui-eyebrow studio-shell-kid-group">
                            {groupHeader}
                          </div>
                        )}
                        <div className="studio-shell-kid-wrap">
                          <button
                            type="button"
                            className={`studio-shell-kid${active ? " is-cur" : ""}${locked ? " is-lock" : ""}`}
                            data-tour={section.tourId}
                            aria-current={active ? "page" : undefined}
                            aria-pressed={active}
                            aria-disabled={
                              locked || pending ? "true" : undefined
                            }
                            aria-describedby={
                              locked ? lockedReasonId : undefined
                            }
                            onPointerEnter={(event) => {
                              if (locked) {
                                showTooltip(secTipKey, event.currentTarget);
                              }
                            }}
                            onPointerLeave={() => hideTooltip(secTipKey)}
                            onFocus={(event) => {
                              if (locked) {
                                showTooltip(secTipKey, event.currentTarget);
                              }
                            }}
                            onBlur={() => hideTooltip(secTipKey)}
                            onClick={() => {
                              if (locked) {
                                onLockedAttempt();
                                return;
                              }
                              if (draft.pending.get()) return;
                              onSelectSection(section);
                            }}
                          >
                            <span className="studio-shell-kid-label">
                              {section.label}
                            </span>
                            {locked && (
                              <span
                                className="studio-shell-kid-lock"
                                aria-hidden="true"
                              >
                                <ShellLockIcon size={12} />
                              </span>
                            )}
                          </button>
                        </div>
                      </Fragment>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>
      {PlaytestView &&
        (() => {
          const playtestPreload = preloadOnIntent(PlaytestView);
          return (
            <>
              <div className="studio-shell-tool-sep" aria-hidden="true" />
              <div className="studio-shell-stage-wrap">
                <button
                  type="button"
                  className={`studio-shell-stage studio-shell-playtest-rail${playtestOpen ? " is-cur" : ""}`}
                  aria-label={slim ? "Playtest" : undefined}
                  aria-pressed={playtestOpen}
                  disabled={pending}
                  onPointerEnter={(event) => {
                    playtestPreload?.onPointerEnter();
                    if (slim) showTooltip("tool:playtest", event.currentTarget);
                  }}
                  onPointerLeave={() => hideTooltip("tool:playtest")}
                  onFocus={(event) => {
                    playtestPreload?.onFocus();
                    if (slim) showTooltip("tool:playtest", event.currentTarget);
                  }}
                  onBlur={() => hideTooltip("tool:playtest")}
                  onClick={() => onOpenPlaytest()}
                >
                  <span
                    className="studio-shell-stage-badge studio-shell-stage-badge-plain"
                    aria-hidden="true"
                  >
                    <ShellPlayIcon size={14} />
                  </span>
                  {!slim && (
                    <>
                      <span className="studio-shell-stage-label">Playtest</span>
                      <span
                        className="studio-shell-stage-meta"
                        aria-hidden="true"
                      >
                        <span className="ui-key">P</span>
                      </span>
                    </>
                  )}
                </button>
              </div>
            </>
          );
        })()}
      {slim &&
        hoveredTip?.key === "tool:playtest" &&
        ((tooltipContent = (
          <>
            <b>Playtest</b>
            <span className="ui-label">rail tool</span>
            <span className="ui-key">P</span>
          </>
        )),
        null)}
      {tooltipContent &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="tooltip"
            className="studio-preview ui-menu studio-shell-rail-tooltip"
            style={tooltipStyle()}
          >
            {tooltipContent}
          </div>,
          document.body,
        )}
      <div className={`studio-shell-rail-foot${slim ? " is-slim" : ""}`}>
        {!slim && summary && (
          <>
            <span className="ui-label">Target RTP</span>
            <span className="ui-label">Hit rate</span>
            <span />
            <b>{summary.targetRtp ?? "—"}</b>
            <b>{summary.hitRate ?? "—"}</b>
          </>
        )}
        <button
          type="button"
          className="button button-icon studio-shell-rail-toggle"
          aria-label={slim ? "Expand rail" : "Collapse rail"}
          title={slim ? "Expand rail" : "Collapse rail"}
          aria-expanded={!slim}
          onClick={onToggleSlim}
        >
          <ShellPanelIcon size={14} />
        </button>
      </div>
    </div>
  );
}
