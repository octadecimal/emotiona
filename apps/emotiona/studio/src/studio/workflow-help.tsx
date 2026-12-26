import { menuItemClassName, menuClassName } from "@slotbench/ui/menu";
import { dialogClassName } from "@slotbench/ui/dialog";
import { Chip } from "@slotbench/ui/chip";
import { buttonClassName, Button, IconButton } from "@slotbench/ui/button";
import * as Dialog from "@radix-ui/react-dialog";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { sectionTour, tourMenu, tourName } from "../tour/menu";
import { useTourHost } from "../stage-kit/signals";
import type { TourHostContextValue, TourLaunchId } from "../stage-kit/signals";
import { ChevronDownIcon, CloseIcon, LiveTourIcon } from "../stage-kit/icons";
import type { Stage } from "../model/registry";
import { keepTourPopoverPlaced } from "./tour-popover-position";
import "./workflow-help.css";

function handleArrowKeys(event: KeyboardEvent<HTMLDivElement>) {
  if (
    event.key !== "ArrowDown" &&
    event.key !== "ArrowUp" &&
    event.key !== "Home" &&
    event.key !== "End"
  )
    return;
  const buttons = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(
      "button:not(:disabled)",
    ),
  );
  if (buttons.length === 0) return;
  event.preventDefault();
  const current = buttons.findIndex(
    (button) => button === document.activeElement,
  );
  const last = buttons.length - 1;
  const next = {
    Home: 0,
    End: last,
    ArrowDown: current >= last ? 0 : current + 1,
    ArrowUp: current <= 0 ? last : current - 1,
  }[event.key];
  buttons[next]?.focus();
}

function TourLauncher({
  tourHost,
  stage,
  activeSectionId,
  pendingBlocked,
  pendingMessage,
  phone,
  onLaunch,
  onEnd,
  onClose,
}: {
  tourHost: TourHostContextValue | null;
  stage: Stage | undefined;
  activeSectionId: string | undefined;
  pendingBlocked: boolean;
  pendingMessage: string;
  phone: boolean;
  onLaunch: (id: TourLaunchId) => void;
  onEnd: () => void;
  onClose: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const listId = useId();
  const running = tourHost?.active === true;
  const blocked = !tourHost || pendingBlocked;
  const offered = stage ? sectionTour(stage, activeSectionId) : undefined;

  const item = (
    node: { readonly id: TourLaunchId; readonly available: boolean },
    kind: "stage" | "leaf",
  ) => {
    const current = !running && node.id === offered;
    return (
      <button
        type="button"
        className={menuItemClassName(
          `studio-help-item studio-help-item-${kind}`,
        )}
        aria-current={current ? "location" : undefined}
        data-launch={node.id}
        disabled={blocked || !node.available}
        onClick={() => onLaunch(node.id)}
      >
        <span>{tourName(node.id)}</span>
        {current && (
          <>
            {" "}
            <Chip variant="good">Current</Chip>
          </>
        )}
      </button>
    );
  };

  return (
    <>
      <div className="studio-help-head">
        <Dialog.Title asChild>
          <h2 className="ui-heading studio-help-title">Tour</h2>
        </Dialog.Title>
        {running && <Chip variant="good">Tour active</Chip>}
        {phone && (
          <IconButton
            type="button"
            className="studio-help-close"
            label="Close"
            title="Close"
            onClick={onClose}
          >
            <CloseIcon />
          </IconButton>
        )}
      </div>

      {running && tourHost.launchId && (
        <p className="studio-help-small">
          {tourName(tourHost.launchId)} is running.
        </p>
      )}

      <div className="studio-help-group">
        <Button
          type="button"
          variant="secondary"
          className="studio-help-split"
          data-launch="quick"
          disabled={blocked}
          onClick={() => onLaunch("quick")}
        >
          <span className="studio-help-split-label">
            <LiveTourIcon size={13} />
            {running && tourHost.launchId === "quick"
              ? "Restart live tour"
              : "Start live tour"}
          </span>{" "}
          <span className="studio-help-duration">Hands-free · ~2m</span>
        </Button>
        <p className="studio-help-small">
          Drives all 6 stages inside Studio. Pause or take over anytime.
        </p>
      </div>

      {running && (
        <Button type="button" className="studio-help-end" onClick={onEnd}>
          End tour
        </Button>
      )}

      {pendingBlocked && (
        <p className="studio-help-notice" role="status">
          {pendingMessage}
        </p>
      )}

      {offered && !running && (
        <div className="studio-help-group">
          <span className="ui-eyebrow studio-help-eyebrow">
            {offered === stage ? "This stage" : "This section"}
          </span>
          <Button
            type="button"
            variant="secondary"
            className="studio-help-split"
            data-launch={offered}
            disabled={blocked}
            onClick={() => onLaunch(offered)}
          >
            Start {tourName(offered)}
          </Button>
        </div>
      )}

      <div className="studio-help-all">
        <Button
          type="button"
          className="studio-help-split studio-help-all-toggle"
          aria-expanded={showAll}
          aria-controls={listId}
          onClick={() => setShowAll((shown) => !shown)}
        >
          All tours
          <ChevronDownIcon />
        </Button>
        <ul
          id={listId}
          className="studio-help-list"
          aria-label="All tours"
          hidden={!showAll}
        >
          {showAll &&
            tourMenu.map((node) => (
              <li key={node.id}>
                {item(node, "stage")}
                {node.children.length > 0 && (
                  <ul className="studio-help-leaves">
                    {node.children.map((leaf) => (
                      <li key={leaf.id}>{item(leaf, "leaf")}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
        </ul>
      </div>
    </>
  );
}

/** The Tour button and its popover, or the sheet on phones. */
export function WorkflowHelp({
  stage,
  activeSectionId,
  pendingBlocked = false,
  pendingMessage = "Apply or discard your pending inspector edit before starting a tour.",
  phone = false,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  returnFocusRef,
}: {
  stage?: Stage | undefined;
  activeSectionId?: string | undefined;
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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const focusTarget = returnFocusRef ?? triggerRef;
  const clickedOutside = useRef(false);
  const contentId = useId();
  const [popover, setPopover] = useState<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    if (!phone && popover && trigger)
      return keepTourPopoverPlaced(popover, trigger);
    return undefined;
  }, [phone, popover]);

  const tourLoading = tourHost?.loading === true;

  function launch(id: TourLaunchId) {
    if (!tourHost || pendingBlocked) return;
    setOpen(false);
    // The phone shell is still inert until the Tour sheet finishes closing.
    tourHost.startTour(id, focusTarget.current);
  }

  const launcher = (
    <TourLauncher
      tourHost={tourHost}
      stage={stage}
      activeSectionId={activeSectionId}
      pendingBlocked={pendingBlocked}
      pendingMessage={pendingMessage}
      phone={phone}
      onLaunch={launch}
      onEnd={() => {
        setOpen(false);
        tourHost?.endTour();
      }}
      onClose={() => setOpen(false)}
    />
  );

  // A click on the trigger toggles, and dialogs above keep this one open.
  const keepOpenFor = (event: Event) => {
    const { target } = event;
    if (!(target instanceof Element)) return;
    if (
      triggerRef.current?.contains(target) ||
      target.closest("[data-studio-dialog]")
    )
      event.preventDefault();
    else clickedOutside.current = true;
  };

  return (
    <>
      {!hideTrigger && (
        <button
          ref={triggerRef}
          type="button"
          className={
            phone
              ? buttonClassName({ icon: true })
              : buttonClassName({ className: "studio-help-trigger" })
          }
          aria-busy={tourLoading || undefined}
          aria-label="Tour"
          title={tourLoading ? "Loading tour…" : "Tour"}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? contentId : undefined}
          data-tour="help-trigger"
          onClick={() => setOpen(!open)}
        >
          <LiveTourIcon size={phone ? 18 : 16} />
          {!phone && <span>Tour</span>}
        </button>
      )}
      <Dialog.Root open={open} modal={phone} onOpenChange={setOpen}>
        <Dialog.Portal>
          {phone && (
            <Dialog.Overlay
              className={dialogClassName({
                part: "backdrop",
                className: "studio-preview-sheet-scrim",
              })}
            />
          )}
          <Dialog.Content
            id={contentId}
            ref={setPopover}
            className={
              phone
                ? "studio-preview ui-sheet studio-help-sheet"
                : menuClassName("studio-preview studio-help-popover")
            }
            data-studio-dialog=""
            aria-describedby={undefined}
            onKeyDown={handleArrowKeys}
            onOpenAutoFocus={(event) => {
              clickedOutside.current = false;
              if (!phone) return;
              // Start on the first tour rather than on Close.
              event.preventDefault();
              (event.currentTarget as HTMLElement)
                .querySelector<HTMLElement>(
                  "button:not(:disabled):not(.studio-help-close)",
                )
                ?.focus();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              // A click elsewhere keeps the focus it moved.
              if (!clickedOutside.current && focusTarget.current?.isConnected)
                focusTarget.current.focus();
            }}
            onPointerDownOutside={phone ? undefined : keepOpenFor}
            onInteractOutside={phone ? undefined : keepOpenFor}
          >
            {launcher}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
