import { menuClassName, menuKeyClassName } from "@slotbench/ui/menu";
import { IconButton } from "@slotbench/ui/button";
import { Fragment, useEffect, useId, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { stageOrder, stages } from "../../model/registry";
import type {
  PlaytestLaunchOptions,
  Stage,
  StudioFooterSummary,
  StudioStageSection,
  StudioStageSections,
} from "../../model/registry";
import {
  ShellCheckIcon,
  ShellDashIcon,
  ShellLockIcon,
  ShellPanelIcon,
  ShellPlayIcon,
} from "./icons";
import {
  readStageMark,
  useStageMarks,
  type StageMark,
  type StageMarkInputs,
} from "./stage-marks";
import { formatCompactPercent, LOCKED_STAGE_REASON } from "./stage-state";
import { preloadOnIntent } from "./view-slot";

const figuresTipKey = "figures";

/** What a stage's mark means, in words. */
function markText({ kind, detail }: StageMark) {
  return kind === "lock" ? LOCKED_STAGE_REASON : detail;
}

/** At most two decimals, which is what an open footer column holds. */
function shortPercent(full: string) {
  const match = /^(\d+(?:\.\d+)?)%$/u.exec(full);
  return match ? `${Number(Number(match[1]).toFixed(2))}%` : full;
}

/** Draws the short text and reads out the full one. */
function Spoken({ shown, full }: { shown: string; full: string }) {
  if (shown === full) return full;
  return (
    <>
      <span aria-hidden="true">{shown}</span>
      <span className="studio-preview-sr-only">{full}</span>
    </>
  );
}

export function DesktopRail<Draft>({
  slim,
  held = false,
  onToggleSlim,
  available,
  pending,
  playtestOpen,
  stageButtons,
  currentSections,
  activeSectionId,
  sectionLocked,
  summary,
  onOpenStage,
  onSelectSection,
  onLockedAttempt,
  onOpenPlaytest,
  ...inputs
}: StageMarkInputs<Draft> & {
  slim: boolean;
  /** The pinned chat keeps the rail to icons. */
  held?: boolean;
  onToggleSlim: () => void;
  available: readonly Stage[];
  pending: boolean;
  playtestOpen: boolean;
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
  const { stage, registry, draft } = inputs;
  const lockedReasonId = useId();
  const marks = useStageMarks(inputs);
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
    // Back can hide the rail under the pointer, which then never leaves it.
    window.addEventListener("popstate", clear);
    return () => {
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("resize", clear);
      window.removeEventListener("popstate", clear);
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
    if (hoveredTip.key === figuresTipKey) {
      // Beside the rail, level with the labels.
      const rail = hoveredTip.anchor.closest(".studio-shell-rail");
      return rail
        ? {
            top: Math.round(rect.top),
            left: Math.round(rail.getBoundingClientRect().right + 4),
          }
        : undefined;
    }
    if (rect.width === 0 && rect.height === 0) return undefined;
    const centerY = Math.round(rect.top + rect.height / 2);
    const top = Math.max(20, Math.min(window.innerHeight - 20, centerY));
    const left = Math.round(rect.right + 8);
    return { top, left };
  }

  const figures = summary && [
    {
      label: "Target RTP",
      short: "RTP",
      full: summary.targetRtp ?? "—",
    },
    { label: "Hit rate", short: "Hit", full: summary.hitRate ?? "—" },
  ];
  // The footer says it all unless it is collapsed or has rounded a figure.
  const figuresNeedTip = Boolean(
    figures?.some(({ full }) => slim || shortPercent(full) !== full),
  );
  if (figuresNeedTip && hoveredTip?.key === figuresTipKey) {
    tooltipContent = figures?.map(({ label, full }) => (
      <span key={label}>
        {label} <b>{full}</b>
      </span>
    ));
  }
  const showFiguresTip = (anchor: Element | null | undefined) => {
    if (anchor instanceof HTMLElement) showTooltip(figuresTipKey, anchor);
  };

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
          const mark = readStageMark(marks, id, ready, isCurrent);
          const { kind, note, tone, detail } = mark;
          const isLocked = kind === "lock";
          const says = markText(mark);
          const tipKey = `stage:${id}`;
          const hasTip = slim || says !== undefined;
          if (hasTip && hoveredTip?.key === tipKey) {
            tooltipContent = slim ? (
              <>
                <b>{stages[id]}</b>
                <span>
                  {!ready
                    ? "unavailable"
                    : isCurrent
                      ? "current"
                      : (says ?? "ready")}
                </span>
                <span className={menuKeyClassName()}>G</span>
                <span className={menuKeyClassName()}>{index + 1}</span>
              </>
            ) : (
              <span>{says}</span>
            );
          }

          const badge =
            isCurrent || !kind ? (
              index + 1
            ) : kind === "done" ? (
              <ShellCheckIcon size={14} />
            ) : kind === "dash" ? (
              <ShellDashIcon size={14} />
            ) : (
              <ShellLockIcon size={14} />
            );

          const stageClass = [
            "studio-shell-stage",
            isCurrent ? "is-cur" : "",
            kind === "done" ? "is-done" : "",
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
                aria-description={detail}
                aria-describedby={isLocked ? lockedReasonId : undefined}
                disabled={!ready}
                onPointerEnter={(event) => {
                  preload?.onPointerEnter();
                  showTooltip(tipKey, event.currentTarget);
                }}
                onPointerLeave={() => hideTooltip(tipKey)}
                onFocus={(event) => {
                  preload?.onFocus();
                  if (event.currentTarget.matches(":focus-visible"))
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
                    {note && (
                      <span
                        className={`studio-shell-stage-meta${tone ? " is-attention" : ""}`}
                        aria-hidden="true"
                      >
                        {note}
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
                      tooltipContent = <span>{LOCKED_STAGE_REASON}</span>;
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
                        <span className={menuKeyClassName()}>P</span>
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
            <span>rail tool</span>
            <span className={menuKeyClassName()}>P</span>
          </>
        )),
        null)}
      {tooltipContent &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="tooltip"
            className={menuClassName(
              `studio-preview studio-shell-rail-tooltip${hoveredTip?.key === figuresTipKey ? " is-figures" : ""}`,
            )}
            style={tooltipStyle()}
          >
            {tooltipContent}
          </div>,
          document.body,
        )}
      <div className={`studio-shell-rail-foot${slim ? " is-slim" : ""}`}>
        {figures && (
          <dl
            onPointerEnter={(event) =>
              showFiguresTip(event.currentTarget.firstElementChild)
            }
            onPointerLeave={() => hideTooltip(figuresTipKey)}
          >
            {figures.map(({ label, short, full }) => (
              <div key={label}>
                <dt>
                  <Spoken shown={slim ? short : label} full={label} />
                </dt>
                <dd>
                  <Spoken
                    shown={
                      slim
                        ? (formatCompactPercent(full) ?? full)
                        : shortPercent(full)
                    }
                    full={full}
                  />
                </dd>
              </div>
            ))}
          </dl>
        )}
        <IconButton
          type="button"
          className="studio-shell-rail-toggle"
          label={
            held
              ? "Expand rail (unpin the chat first)"
              : slim
                ? "Expand rail"
                : "Collapse rail"
          }
          title={
            held
              ? "Unpin the chat to expand the rail"
              : slim
                ? "Expand rail"
                : "Collapse rail"
          }
          aria-expanded={!slim}
          aria-disabled={held || undefined}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible"))
              showFiguresTip(
                event.currentTarget.parentElement?.querySelector("dl > div"),
              );
          }}
          onBlur={() => hideTooltip(figuresTipKey)}
          onClick={onToggleSlim}
        >
          <ShellPanelIcon size={14} />
        </IconButton>
      </div>
    </div>
  );
}
