import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { tourMenu } from "../tour/menu";
import { useTourHost } from "../stage-kit/signals";
import type { TourLaunchId } from "../stage-kit/signals";
import {
  ChevronDownIcon,
  CloseIcon,
  HelpIcon,
  LiveTourIcon,
} from "../stage-kit/icons";
import type { Stage } from "../model/registry";
import "./workflow-help.css";

function enabledButtons(container: HTMLElement | null): HTMLButtonElement[] {
  if (!container) return [];
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
  );
}

export function WorkflowHelp({
  stage,
  pendingBlocked = false,
  pendingMessage = "Apply or discard your pending inspector edit before starting a tour.",
  phone = false,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  returnFocusRef,
}: {
  stage: Stage;
  pendingBlocked?: boolean;
  pendingMessage?: string | undefined;
  phone?: boolean;
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  hideTrigger?: boolean;
  returnFocusRef?: RefObject<HTMLElement | null> | undefined;
}) {
  const tourHost = useTourHost();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );
  const [expanded, setExpanded] = useState<Partial<Record<Stage, boolean>>>(
    () => ({ [stage]: true }),
  );
  const contentRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const focusTarget = returnFocusRef ?? triggerRef;

  useEffect(() => {
    if (open) {
      setExpanded({ [stage]: true });
    }
  }, [open, stage]);

  const tourActive = tourHost?.active === true;
  const tourLoading = tourHost?.loading === true;
  const canLaunch = Boolean(tourHost) && !pendingBlocked;

  function launch(id: TourLaunchId) {
    if (!tourHost || pendingBlocked) return;
    setOpen(false);
    // The phone shell is still inert until the Help sheet finishes closing.
    tourHost.startTour(id, focusTarget.current);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.key !== "ArrowDown" &&
      event.key !== "ArrowUp" &&
      event.key !== "Home" &&
      event.key !== "End"
    )
      return;
    const buttons = enabledButtons(contentRef.current);
    if (buttons.length === 0) return;
    event.preventDefault();
    const currentIndex = buttons.findIndex(
      (button) => button === document.activeElement,
    );
    if (event.key === "Home") {
      buttons[0]?.focus();
      return;
    }
    if (event.key === "End") {
      buttons[buttons.length - 1]?.focus();
      return;
    }
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const nextIndex =
      currentIndex < 0
        ? delta > 0
          ? 0
          : buttons.length - 1
        : (currentIndex + delta + buttons.length) % buttons.length;
    buttons[nextIndex]?.focus();
  }

  const body = (
    <>
      <div className="studio-help-popover-head">
        {phone ? (
          <Dialog.Title asChild>
            <h2 className="ui-heading studio-help-popover-title">Live tour</h2>
          </Dialog.Title>
        ) : (
          <h2 className="ui-heading studio-help-popover-title">Live tour</h2>
        )}
        {tourActive && (
          <span className="ui-chip ui-chip-good studio-help-active-pill">
            Tour active
          </span>
        )}
        {phone && (
          <button
            type="button"
            className="button button-icon studio-help-close"
            aria-label="Close help"
            title="Close help"
            onClick={() => setOpen(false)}
          >
            <CloseIcon />
          </button>
        )}
      </div>

      {tourActive ? (
        <>
          <div className="studio-help-tour-actions">
            <button
              type="button"
              className="button button-primary studio-help-quick-btn"
              onClick={() => launch("quick")}
            >
              <span className="studio-help-quick-label">
                <LiveTourIcon size={13} />
                <span>
                  {tourHost?.launchId === "quick"
                    ? "Restart live tour"
                    : "Start live tour"}
                </span>
              </span>{" "}
              <span className="studio-help-duration-pill studio-help-duration-pill-accent">
                Hands-free · ~2m
              </span>
            </button>
          </div>
          <p className="ui-eyebrow studio-help-section-label">
            Jump to a stage
          </p>
          <ul className="studio-help-stage-list" aria-label="Switch tour">
            {tourMenu
              .filter((node) => node.available)
              .map((node) => (
                <li key={node.id}>
                  <div className="studio-help-stage-row">
                    <button
                      type="button"
                      className="ui-menu-item studio-help-stage-btn"
                      onClick={() => launch(node.id)}
                    >
                      <span>{node.label}</span>
                      {node.id === stage && (
                        <>
                          {" "}
                          <span className="ui-chip ui-chip-good studio-help-current-badge">
                            Current
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                  {node.children.some((leaf) => leaf.available) && (
                    <ul className="studio-help-leaf-list">
                      {node.children
                        .filter((leaf) => leaf.available)
                        .map((leaf) => (
                          <li key={leaf.id}>
                            <button
                              type="button"
                              className="ui-menu-item studio-help-leaf-btn"
                              onClick={() => launch(leaf.id)}
                            >
                              <span>{leaf.label}</span>
                            </button>
                          </li>
                        ))}
                    </ul>
                  )}
                </li>
              ))}
          </ul>
          <div className="studio-help-popover-footer">
            <button
              type="button"
              className="button button-secondary studio-help-end-btn"
              onClick={() => {
                setOpen(false);
                tourHost?.endTour();
              }}
            >
              End tour
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="studio-help-tour-actions">
            <button
              type="button"
              className="button button-primary studio-help-quick-btn"
              disabled={!canLaunch}
              onClick={() => launch("quick")}
            >
              <span className="studio-help-quick-label">
                <LiveTourIcon size={13} />
                <span>Start live tour</span>
              </span>{" "}
              <span className="studio-help-duration-pill studio-help-duration-pill-accent">
                Hands-free · ~2m
              </span>
            </button>
            <p className="ui-label studio-help-subnote">
              Drives all 6 stages inside Studio. Pause or take over anytime.
            </p>
          </div>
          {pendingBlocked && (
            <p className="studio-help-notice" role="status">
              {pendingMessage}
            </p>
          )}
          <p className="ui-eyebrow studio-help-section-label">
            Jump to a stage
          </p>
          <ul className="studio-help-stage-list" aria-label="Stage tours">
            {tourMenu.map((stageNode) => {
              const hasChildren = stageNode.children.length > 0;
              const isCurrent = stageNode.id === stage;
              const isOpen = Boolean(expanded[stageNode.id]);
              const stageLaunchDisabled = !canLaunch || !stageNode.available;
              return (
                <li key={stageNode.id}>
                  <div className="studio-help-stage-row">
                    <button
                      type="button"
                      className="ui-menu-item studio-help-stage-btn"
                      aria-current={isCurrent ? "location" : undefined}
                      disabled={stageLaunchDisabled}
                      onClick={() => launch(stageNode.id)}
                    >
                      <span>{stageNode.label}</span>
                      {isCurrent ? (
                        <>
                          {" "}
                          <span className="ui-chip ui-chip-good studio-help-current-badge">
                            Current
                          </span>
                        </>
                      ) : !stageNode.available ? (
                        <>
                          {" "}
                          <span className="studio-help-soon-badge">Soon</span>
                        </>
                      ) : null}
                    </button>
                    {hasChildren && (
                      <button
                        type="button"
                        className="button button-icon studio-help-chevron-btn"
                        aria-expanded={isOpen}
                        aria-label={`${stageNode.label} subsections`}
                        onClick={() =>
                          setExpanded((previous) => ({
                            ...previous,
                            [stageNode.id]: !previous[stageNode.id],
                          }))
                        }
                      >
                        <ChevronDownIcon />
                      </button>
                    )}
                  </div>
                  {hasChildren && isOpen && (
                    <ul
                      className="studio-help-leaf-list"
                      aria-label={`${stageNode.label} tours`}
                    >
                      {stageNode.children.map((leaf) => {
                        const leafDisabled = !canLaunch || !leaf.available;
                        return (
                          <li key={leaf.id}>
                            <button
                              type="button"
                              className="ui-menu-item studio-help-leaf-btn"
                              disabled={leafDisabled}
                              onClick={() => launch(leaf.id)}
                            >
                              <span>{leaf.label}</span>
                              {!leaf.available && (
                                <>
                                  {" "}
                                  <span className="studio-help-soon-badge">
                                    Soon
                                  </span>
                                </>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );

  if (phone) {
    return (
      <>
        {!hideTrigger && (
          <button
            ref={triggerRef}
            type="button"
            className="button button-icon"
            aria-busy={tourLoading || undefined}
            aria-label="Help"
            title="Help"
            data-tour="help-trigger"
            onClick={() => setOpen(!open)}
          >
            <HelpIcon />
          </button>
        )}
        <Dialog.Root open={open} modal onOpenChange={setOpen}>
          <Dialog.Portal>
            <Dialog.Overlay className="ui-scrim studio-preview-sheet-scrim" />
            <Dialog.Content
              ref={contentRef}
              className="studio-preview ui-sheet studio-help-sheet"
              data-studio-dialog=""
              aria-label="Live tour"
              aria-describedby={undefined}
              onKeyDown={handleKeyDown}
              onCloseAutoFocus={(event) => {
                if (focusTarget.current?.isConnected) {
                  event.preventDefault();
                  focusTarget.current.focus();
                }
              }}
            >
              {body}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          ref={triggerRef}
          type="button"
          className="button button-icon studio-help-trigger"
          aria-busy={tourLoading || undefined}
          aria-label="Help"
          title={tourLoading ? "Loading tour…" : "Help"}
          data-tour="help-trigger"
        >
          <HelpIcon />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          ref={contentRef}
          align="end"
          sideOffset={8}
          collisionPadding={12}
          role="dialog"
          data-studio-dialog=""
          aria-label="Live tour"
          className="studio-preview ui-menu studio-help-popover"
          onKeyDown={handleKeyDown}
        >
          {body}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
