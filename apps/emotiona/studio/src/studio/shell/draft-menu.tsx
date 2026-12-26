import {
  menuClassName,
  menuItemClassName,
  menuDividerClassName,
} from "@slotbench/ui/menu";
import { dialogClassName } from "@slotbench/ui/dialog";
import { Button, IconButton } from "@slotbench/ui/button";
import { chipClassName, dotClassName, Chip } from "@slotbench/ui/chip";
import type { DraftSaveOutcome } from "../../model/registry";
import * as Dialog from "@radix-ui/react-dialog";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { useStudioValue } from "../../model/draft";
import type { StudioDraft } from "../../model/draft";
import { CloseIcon, LiveTourIcon, PanelsIcon } from "../../stage-kit/icons";
import { useTourHost } from "../../stage-kit/signals";
import type { ShellAccountActions } from "./account-menu";
import {
  ShellPanelIcon,
  ShellRedoIcon,
  ShellRightIcon,
  ShellToolsIcon,
  ShellUndoIcon,
} from "./icons";

/** The Share dialog, which Saved history renders and the shell opens. */
export interface ShareBridge {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  /** Leaves the dialog for the pending edit that blocks it. */
  readonly reviewEdit: () => void;
  /** Leaves the dialog for the save conflict in the game menu. */
  readonly reviewConflict: () => void;
  readonly restoreFocus: () => void;
}

interface DraftMenuBridgeValue {
  readonly share?: ShareBridge | undefined;
  readonly open: boolean;
  readonly phone: boolean;
  readonly headerSaveSlot: HTMLDivElement | null;
  readonly historyNode: ReactNode;
  readonly shortcutSave: RefObject<(() => void) | null>;
  readonly draftSaveRequest?: RefObject<DraftSaveRequest | null>;
  readonly registerHistorySlot: (mounted: boolean) => void;
  readonly registerHistoryControl: (controlled: boolean) => void;
  readonly reportConflict: (
    conflict: boolean,
    message: string,
    gone?: "archived" | "deleted",
  ) => void;
}

const DraftMenuBridgeContext = createContext<DraftMenuBridgeValue | null>(null);

export function useDraftMenuOpen() {
  return useContext(DraftMenuBridgeContext)?.open ?? true;
}

export function useDraftMenuLayout() {
  const bridge = useContext(DraftMenuBridgeContext);
  const registerHistoryControl = bridge?.registerHistoryControl;
  useLayoutEffect(() => {
    registerHistoryControl?.(true);
    return () => {
      registerHistoryControl?.(false);
    };
  }, [registerHistoryControl]);
  return {
    inMenu: bridge !== null,
    phone: bridge?.phone ?? false,
    headerSaveSlot: bridge?.headerSaveSlot ?? null,
    shortcutSave: bridge?.shortcutSave,
    draftSaveRequest: bridge?.draftSaveRequest,
    share: bridge?.share,
  };
}

export function DraftHistorySlot() {
  const bridge = useContext(DraftMenuBridgeContext);
  useLayoutEffect(() => {
    bridge?.registerHistorySlot(true);
    return () => {
      bridge?.registerHistorySlot(false);
    };
  }, [bridge]);
  return bridge?.historyNode ?? null;
}

/** Saves for a stage that needs the outcome; `onReview` asks for the game menu. */
export type DraftSaveRequest = (
  onReview: () => void,
) => Promise<DraftSaveOutcome>;

export function useReportDraftConflict(
  conflict: boolean,
  message: string,
  gone?: "archived" | "deleted",
) {
  const bridge = useContext(DraftMenuBridgeContext);
  useEffect(() => {
    bridge?.reportConflict(conflict, message, gone);
    return () => {
      bridge?.reportConflict(false, "");
    };
  }, [bridge, conflict, message, gone]);
}

function DraftHistoryList<Draft>({
  draft,
  saved,
  dirty,
  conflict,
  phone,
}: {
  draft: StudioDraft<Draft>;
  saved: boolean;
  dirty: boolean;
  conflict: boolean;
  phone: boolean;
}) {
  const history = useStudioValue(draft.history);
  const stepCount = history.labels.length;
  return (
    <div className="studio-preview-line studio-preview-history">
      <div className="studio-preview-pop-row">
        <span className="ui-eyebrow">
          {phone ? "History" : "Draft history"}
        </span>
        {phone && (dirty || conflict || saved) ? (
          <span
            className={chipClassName({
              variant: saved && !dirty && !conflict ? "neutral" : "attention",
            })}
          >
            <span className={dotClassName()} aria-hidden="true" />
            {conflict ? "Save conflict" : dirty ? "Unsaved" : "Saved"}
          </span>
        ) : (
          <span className="ui-label">
            {stepCount} {stepCount === 1 ? "step" : "steps"}
          </span>
        )}
      </div>
      <ol
        id="studio-draft-history"
        className="studio-preview-hist-list"
        aria-label="Draft revisions"
      >
        {history.labels.map((label, index) => (
          <li
            key={index}
            aria-current={index === history.position ? "step" : undefined}
          >
            <span>
              {label}
              {index > history.position ? " (undone)" : ""}
            </span>
            {index === history.position && (
              <span className="studio-preview-hist-current">Current</span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function DraftMenu<Draft>({
  share,
  draftSaveRequest,
  open,
  phone,
  sandbox,
  gameName,
  saveLabel,
  saveAttention,
  draft,
  saved,
  dirty,
  pending,
  conflict,
  savedHistory,
  shortcutSave,
  triggerRef,
  wideToggleAvailable,
  wideLayout,
  onToggleWideLayout,
  onOpenPreferences,
  hasHelp,
  onOpenHelp,
  inspectorLabel,
  canRecoverPending = false,
  issueCount,
  onOpenInspector,
  onExit,
  exitLabel,
  exitButton,
  account,
  releaseVersion,
  onRequestSignOut,
  reportConflict,
  onClose,
}: {
  share?: ShareBridge | undefined;
  draftSaveRequest: RefObject<DraftSaveRequest | null>;
  open: boolean;
  phone: boolean;
  sandbox: boolean;
  gameName: string;
  saveLabel: string;
  saveAttention: boolean;
  draft: StudioDraft<Draft>;
  saved: boolean;
  dirty: boolean;
  pending: boolean;
  conflict: boolean;
  savedHistory: ReactNode;
  shortcutSave: RefObject<(() => void) | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
  wideToggleAvailable: boolean;
  wideLayout: boolean;
  onToggleWideLayout: () => void;
  onOpenPreferences: () => void;
  hasHelp: boolean;
  onOpenHelp: () => void;
  inspectorLabel: string | undefined;
  canRecoverPending?: boolean;
  issueCount: number;
  onOpenInspector: () => void;
  onExit?: (() => void) | undefined;
  exitLabel?: string | undefined;
  exitButton?: ReactNode;
  account?: ShellAccountActions | undefined;
  releaseVersion?: ReactNode;
  onRequestSignOut?: (() => void) | undefined;
  reportConflict: DraftMenuBridgeValue["reportConflict"];
  onClose: () => void;
}) {
  const tourHost = useTourHost();
  const history = useStudioValue(draft.history);
  const [anchorStyle, setAnchorStyle] = useState<CSSProperties | undefined>();
  const [persistentHost] = useState<HTMLDivElement | null>(() =>
    typeof document === "undefined" ? null : document.createElement("div"),
  );
  const [hiddenSlot, setHiddenSlot] = useState<HTMLDivElement | null>(null);
  const [openSlot, setOpenSlot] = useState<HTMLDivElement | null>(null);
  const [headerSaveSlot, setHeaderSaveSlot] = useState<HTMLDivElement | null>(
    null,
  );
  const [hasInlineHistorySlot, setHasInlineHistorySlot] = useState(false);
  const [hasControlledHistory, setHasControlledHistory] = useState(false);
  const [sheetDockNode, setSheetDockNode] = useState<HTMLDivElement | null>(
    null,
  );

  useEffect(() => {
    if (!sandbox || !phone || !open || !sheetDockNode || !tourHost) return;
    tourHost.setSheetDock(sheetDockNode);
    return () => {
      tourHost.setSheetDock(null);
    };
  }, [open, phone, sandbox, sheetDockNode, tourHost]);

  const registerHistorySlot = useCallback((mounted: boolean) => {
    setHasInlineHistorySlot(mounted);
  }, []);

  const registerHistoryControl = useCallback((controlled: boolean) => {
    setHasControlledHistory(controlled);
  }, []);

  useLayoutEffect(() => {
    if (!persistentHost) return;
    const target = open && openSlot ? openSlot : hiddenSlot;
    if (target && persistentHost.parentNode !== target) {
      target.appendChild(persistentHost);
    }
  }, [persistentHost, open, openSlot, hiddenSlot]);

  useEffect(() => {
    return () => {
      persistentHost?.remove();
    };
  }, [persistentHost]);

  useLayoutEffect(() => {
    if (!open || phone) {
      setAnchorStyle(undefined);
      return;
    }
    function positionPopover() {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        setAnchorStyle(undefined);
        return;
      }
      const top = Math.max(8, Math.round(rect.bottom + 6));
      const left = Math.max(
        12,
        Math.min(Math.round(rect.left), Math.max(12, window.innerWidth - 332)),
      );
      const maxHeight = Math.max(
        220,
        Math.round(window.innerHeight - top - 16),
      );
      setAnchorStyle({ top, left, maxHeight });
    }
    positionPopover();
    window.addEventListener("resize", positionPopover);
    window.addEventListener("scroll", positionPopover, { passive: true });
    return () => {
      window.removeEventListener("resize", positionPopover);
      window.removeEventListener("scroll", positionPopover);
    };
  }, [open, phone, triggerRef]);

  const historyNode = useMemo(
    () => (
      <DraftHistoryList
        draft={draft}
        saved={saved}
        dirty={dirty}
        conflict={conflict}
        phone={phone}
      />
    ),
    [draft, saved, dirty, conflict, phone],
  );

  const bridgeValue = useMemo<DraftMenuBridgeValue>(
    () => ({
      share,
      open,
      phone,
      headerSaveSlot,
      historyNode,
      shortcutSave,
      draftSaveRequest,
      registerHistorySlot,
      registerHistoryControl,
      reportConflict,
    }),
    [
      share,
      open,
      phone,
      headerSaveSlot,
      historyNode,
      shortcutSave,
      draftSaveRequest,
      registerHistorySlot,
      registerHistoryControl,
      reportConflict,
    ],
  );

  const accountInitial =
    account?.username.trim().charAt(0).toUpperCase() || "A";
  const resolvedExitLabel = exitLabel ?? "Studio home";

  return (
    <>
      {savedHistory && (
        <div
          ref={setHiddenSlot}
          className="studio-preview-draft-hidden"
          hidden
          inert
        />
      )}
      {savedHistory &&
        persistentHost &&
        createPortal(
          <DraftMenuBridgeContext.Provider value={bridgeValue}>
            {savedHistory}
          </DraftMenuBridgeContext.Provider>,
          persistentHost,
        )}
      <Dialog.Root
        open={open}
        modal={phone}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) onClose();
        }}
      >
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
            id={phone ? "studio-more-sheet" : "studio-game-menu"}
            style={!phone ? anchorStyle : undefined}
            className={
              phone
                ? "studio-preview ui-sheet studio-shell-more-sheet"
                : menuClassName("studio-preview studio-shell-game-menu")
            }
            aria-label={phone ? "More" : "Game menu"}
            aria-describedby={undefined}
            onEscapeKeyDown={(event) => {
              // An open release confirmation cancels only itself.
              if (
                event.target instanceof Element &&
                event.target.closest("[data-run-release]")
              )
                event.preventDefault();
            }}
            onCloseAutoFocus={(event) => {
              if (triggerRef.current?.isConnected) {
                event.preventDefault();
                triggerRef.current.focus();
              }
            }}
            onPointerDownOutside={(event) => {
              if (
                !phone &&
                event.target instanceof Element &&
                (triggerRef.current?.contains(event.target) ||
                  event.target.closest("[data-studio-dialog]"))
              ) {
                event.preventDefault();
              }
            }}
            onInteractOutside={(event) => {
              // Saved history and lifecycle/changelog dialogs are separate portals.
              // Keep this menu from closing wrongly when interacting with them.
              if (
                event.target instanceof Element &&
                (triggerRef.current?.contains(event.target) ||
                  event.target.closest("[data-studio-dialog]"))
              ) {
                event.preventDefault();
              }
            }}
          >
            {phone ? (
              <>
                <div className="studio-shell-more-head">
                  <div className="studio-shell-more-title-col">
                    <Dialog.Title asChild>
                      <h2 className="ui-heading">{gameName}</h2>
                    </Dialog.Title>
                    <span
                      className={`ui-label${saveAttention ? " studio-shell-warn-text" : ""}`}
                    >
                      {saveLabel}
                    </span>
                  </div>
                  <div
                    ref={setHeaderSaveSlot}
                    className="studio-shell-more-save-slot"
                  />
                  <IconButton
                    type="button"
                    className="studio-shell-more-close"
                    label="Close menu"
                    title="Close menu"
                    onClick={onClose}
                  >
                    <CloseIcon />
                  </IconButton>
                </div>
                <div className="studio-shell-more-undo-row">
                  <Button
                    type="button"
                    variant="secondary"
                    className="studio-shell-more-undo-btn"
                    data-tour="draft-undo"
                    disabled={pending || history.position === 0}
                    onClick={draft.undo}
                  >
                    <ShellUndoIcon size={18} />
                    <span>Undo</span>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="studio-shell-more-undo-btn"
                    disabled={
                      pending || history.position + 1 === history.labels.length
                    }
                    onClick={draft.redo}
                  >
                    <ShellRedoIcon size={18} />
                    <span>Redo</span>
                  </Button>
                </div>
                {sandbox && (
                  <div
                    ref={setSheetDockNode}
                    className="studio-tour-sheet-dock"
                  />
                )}
                {savedHistory ? (
                  <div className="studio-shell-menu-saved studio-shell-menu-saved-phone">
                    <div ref={setOpenSlot} />
                    {!hasControlledHistory &&
                      !hasInlineHistorySlot &&
                      historyNode}
                  </div>
                ) : sandbox ? (
                  <p className="ui-label studio-shell-sandbox-note">
                    Tour sandbox: changes stay temporary and are never saved.
                  </p>
                ) : (
                  <div className="studio-shell-menu-saved">{historyNode}</div>
                )}
                <div className="studio-shell-more-list">
                  {inspectorLabel && (
                    <button
                      type="button"
                      className={menuItemClassName("studio-shell-more-row")}
                      data-inspector-trigger=""
                      aria-label={
                        issueCount > 0
                          ? `${inspectorLabel}, ${issueCount} ${issueCount === 1 ? "issue" : "issues"}`
                          : inspectorLabel
                      }
                      disabled={pending && !canRecoverPending}
                      onClick={() => {
                        onClose();
                        onOpenInspector();
                      }}
                    >
                      <PanelsIcon />
                      <span>{inspectorLabel}</span>
                      {issueCount > 0 && (
                        <Chip variant="attention" aria-hidden="true">
                          {issueCount} {issueCount === 1 ? "issue" : "issues"}
                        </Chip>
                      )}
                      <span className="studio-shell-sp" />
                      <ShellRightIcon size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    className={menuItemClassName("studio-shell-more-row")}
                    onClick={() => {
                      onClose();
                      onOpenPreferences();
                    }}
                  >
                    <ShellToolsIcon size={18} />
                    <span>Preferences</span>
                    <span className="studio-shell-sp" />
                    <ShellRightIcon size={14} />
                  </button>
                  {hasHelp && (
                    <button
                      type="button"
                      className={menuItemClassName("studio-shell-more-row")}
                      data-tour="help-trigger"
                      onClick={() => {
                        onClose();
                        onOpenHelp();
                      }}
                    >
                      <LiveTourIcon size={18} />
                      <span>Tour</span>
                      <span className="studio-shell-sp" />
                      <ShellRightIcon size={14} />
                    </button>
                  )}
                  {onExit ? (
                    <button
                      type="button"
                      className={menuItemClassName("studio-shell-more-row")}
                      onClick={() => {
                        onClose();
                        onExit();
                      }}
                    >
                      <ShellPanelIcon size={18} />
                      <span>{resolvedExitLabel}</span>
                      <span className="studio-shell-sp" />
                      <ShellRightIcon size={14} />
                    </button>
                  ) : (
                    exitButton && (
                      <div className="studio-shell-exit-slot">{exitButton}</div>
                    )
                  )}
                </div>
                {account && (
                  <>
                    <div className={menuDividerClassName()} />
                    <div className="studio-shell-more-list">
                      <button
                        type="button"
                        className={menuItemClassName("studio-shell-more-row")}
                        onClick={() => {
                          onClose();
                          account.onOpenAccount();
                        }}
                      >
                        <span>Your account</span>
                        <span className="studio-shell-sp" />
                        <ShellRightIcon size={14} />
                      </button>
                      {account.role === "root" && account.onOpenAccounts && (
                        <button
                          type="button"
                          className={menuItemClassName("studio-shell-more-row")}
                          onClick={() => {
                            onClose();
                            account.onOpenAccounts?.();
                          }}
                        >
                          <span>Accounts</span>
                          <span className="studio-shell-sp" />
                          <ShellRightIcon size={14} />
                        </button>
                      )}
                    </div>
                  </>
                )}
                {(account || releaseVersion) && (
                  <>
                    <div className={menuDividerClassName()} />
                    <div className="studio-shell-more-account-row">
                      {account && (
                        <span
                          className="studio-shell-avatar studio-shell-avatar-static"
                          aria-hidden="true"
                        >
                          {accountInitial}
                        </span>
                      )}
                      {account && (
                        <span className="studio-shell-more-username">
                          {account.username}
                        </span>
                      )}
                      {releaseVersion && (
                        <span className="studio-shell-more-version">
                          {releaseVersion}
                        </span>
                      )}
                      <span className="studio-shell-sp" />
                      {account && onRequestSignOut && (
                        <Button
                          type="button"
                          className="studio-shell-more-signout"
                          onClick={() => {
                            onClose();
                            onRequestSignOut();
                          }}
                        >
                          Sign out
                        </Button>
                      )}
                    </div>
                  </>
                )}
              </>
            ) : (
              <>
                <Dialog.Title className="studio-preview-sr-only">
                  Game menu
                </Dialog.Title>
                {savedHistory ? (
                  <div className="studio-shell-menu-saved">
                    <div ref={setOpenSlot} />
                    {!hasControlledHistory &&
                      !hasInlineHistorySlot &&
                      historyNode}
                  </div>
                ) : sandbox ? (
                  <p className="ui-label studio-shell-sandbox-note">
                    Tour sandbox: changes stay temporary and are never saved.
                  </p>
                ) : (
                  <div className="studio-shell-menu-saved">{historyNode}</div>
                )}
                <div className={menuDividerClassName()} />
                {wideToggleAvailable && (
                  <button
                    type="button"
                    className={menuItemClassName("studio-shell-menu-btn")}
                    aria-pressed={wideLayout}
                    onClick={onToggleWideLayout}
                  >
                    <span>
                      Layout: {wideLayout ? "full width" : "centered"}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  className={menuItemClassName("studio-shell-menu-btn")}
                  onClick={() => {
                    onClose();
                    onOpenPreferences();
                  }}
                >
                  <span>Preferences</span>
                </button>
                <div className={menuDividerClassName()} />
                {onExit ? (
                  <button
                    type="button"
                    className={menuItemClassName("studio-shell-menu-btn")}
                    onClick={() => {
                      onClose();
                      onExit();
                    }}
                  >
                    <span>{resolvedExitLabel}</span>
                  </button>
                ) : (
                  exitButton && (
                    <div className="studio-shell-exit-slot">{exitButton}</div>
                  )
                )}
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
