import { Fragment, useId, useState } from "react";
import type { RefObject } from "react";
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
  const [hoveredTip, setHoveredTip] = useState<string | null>(null);
  const PlaytestView = registry.playtest;

  let lastGroup: string | undefined;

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
          const showTip = hoveredTip === tipKey && (slim || isLocked);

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
                onPointerEnter={() => {
                  preload?.onPointerEnter();
                  setHoveredTip(tipKey);
                }}
                onPointerLeave={() =>
                  setHoveredTip((cur) => (cur === tipKey ? null : cur))
                }
                onFocus={() => {
                  preload?.onFocus();
                  setHoveredTip(tipKey);
                }}
                onBlur={() =>
                  setHoveredTip((cur) => (cur === tipKey ? null : cur))
                }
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
              {showTip && (
                <div
                  role="tooltip"
                  className="ui-menu studio-shell-rail-tooltip"
                >
                  {slim ? (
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
                  )}
                </div>
              )}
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
                    const showSecTip = locked && hoveredTip === secTipKey;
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
                            onPointerEnter={() => {
                              if (locked) setHoveredTip(secTipKey);
                            }}
                            onPointerLeave={() =>
                              setHoveredTip((cur) =>
                                cur === secTipKey ? null : cur,
                              )
                            }
                            onFocus={() => {
                              if (locked) setHoveredTip(secTipKey);
                            }}
                            onBlur={() =>
                              setHoveredTip((cur) =>
                                cur === secTipKey ? null : cur,
                              )
                            }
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
                          {showSecTip && (
                            <div
                              role="tooltip"
                              className="ui-menu studio-shell-rail-tooltip"
                            >
                              <span className="ui-label">
                                {LOCKED_STAGE_REASON}
                              </span>
                            </div>
                          )}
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
                  onPointerEnter={() => {
                    playtestPreload?.onPointerEnter();
                    setHoveredTip("tool:playtest");
                  }}
                  onPointerLeave={() =>
                    setHoveredTip((cur) =>
                      cur === "tool:playtest" ? null : cur,
                    )
                  }
                  onFocus={() => {
                    playtestPreload?.onFocus();
                    setHoveredTip("tool:playtest");
                  }}
                  onBlur={() =>
                    setHoveredTip((cur) =>
                      cur === "tool:playtest" ? null : cur,
                    )
                  }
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
                {slim && hoveredTip === "tool:playtest" && (
                  <div
                    role="tooltip"
                    className="ui-menu studio-shell-rail-tooltip"
                  >
                    <b>Playtest</b>
                    <span className="ui-label">rail tool</span>
                    <span className="ui-key">P</span>
                  </div>
                )}
              </div>
            </>
          );
        })()}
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
