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
import { CloseIcon, RedoIcon, UndoIcon } from "../../stage-kit/icons";
import { useTourHost } from "../../stage-kit/signals";

interface DraftMenuBridgeValue {
  readonly open: boolean;
  readonly historyNode: ReactNode;
  readonly registerHistorySlot: (mounted: boolean) => void;
  readonly reportConflict: (conflict: boolean, message: string) => void;
}

const DraftMenuBridgeContext = createContext<DraftMenuBridgeValue | null>(null);

export function useDraftMenuOpen() {
  return useContext(DraftMenuBridgeContext)?.open ?? true;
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

export function useReportDraftConflict(conflict: boolean, message: string) {
  const bridge = useContext(DraftMenuBridgeContext);
  useEffect(() => {
    bridge?.reportConflict(conflict, message);
    return () => {
      bridge?.reportConflict(false, "");
    };
  }, [bridge, conflict, message]);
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
        <span className="studio-preview-eyebrow">
          {phone ? "History" : "Draft history"}
        </span>
        {phone && (dirty || conflict || saved) ? (
          <span
            className={`studio-preview-status-pill${saved && !dirty && !conflict ? " saved" : ""}`}
          >
            <span
              className={`studio-preview-draft-dot${saved && !dirty && !conflict ? " saved" : ""}`}
              aria-hidden="true"
            />
            {conflict ? "Save conflict" : dirty ? "Unsaved" : "Saved"}
          </span>
        ) : (
          <span className="studio-preview-muted">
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
  open,
  phone,
  sandbox,
  draft,
  saved,
  dirty,
  pending,
  conflict,
  savedHistory,
  triggerRef,
  reportConflict,
  onClose,
}: {
  open: boolean;
  phone: boolean;
  sandbox: boolean;
  draft: StudioDraft<Draft>;
  saved: boolean;
  dirty: boolean;
  pending: boolean;
  conflict: boolean;
  savedHistory: ReactNode;
  triggerRef: RefObject<HTMLButtonElement | null>;
  reportConflict: (conflict: boolean, message: string) => void;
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
  const [hasInlineHistorySlot, setHasInlineHistorySlot] = useState(false);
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
      const right = Math.max(12, Math.round(window.innerWidth - rect.right));
      const maxHeight = Math.max(
        220,
        Math.round(window.innerHeight - top - 16),
      );
      setAnchorStyle({ top, right, maxHeight });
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
    () => ({ open, historyNode, registerHistorySlot, reportConflict }),
    [open, historyNode, registerHistorySlot, reportConflict],
  );

  const statusText = conflict
    ? "Save conflict"
    : dirty
      ? "Unsaved"
      : saved
        ? "Saved"
        : "Session-only";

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
          {phone && <Dialog.Overlay className="studio-preview-sheet-scrim" />}
          <Dialog.Content
            id="studio-draft-menu"
            style={!phone ? anchorStyle : undefined}
            className={
              phone
                ? "studio-preview studio-preview-sheet studio-preview-draft-sheet"
                : "studio-preview studio-preview-draft-popover"
            }
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              if (triggerRef.current?.isConnected) {
                event.preventDefault();
                triggerRef.current.focus();
              }
            }}
            onPointerDownOutside={(event) => {
              if (
                !phone &&
                event.target instanceof Node &&
                triggerRef.current?.contains(event.target)
              ) {
                event.preventDefault();
              }
            }}
            onInteractOutside={(event) => {
              // Saved history is a separate portal. Its modal receives focus
              // outside this popover and must be able to return it here.
              if (
                !phone &&
                event.target instanceof Element &&
                (triggerRef.current?.contains(event.target) ||
                  event.target.closest(
                    "[data-sharing-dialog], [data-studio-dialog]",
                  ))
              ) {
                event.preventDefault();
              }
            }}
          >
            {phone && (
              <div className="studio-preview-sheet-grab" aria-hidden="true" />
            )}
            <div className="studio-preview-draft-head">
              <Dialog.Title asChild>
                <h2 className="studio-preview-eyebrow">Draft &amp; Save</h2>
              </Dialog.Title>
              {!phone && (
                <span
                  className={`studio-preview-status-pill${saved && !dirty && !conflict ? " saved" : ""}`}
                >
                  {(dirty || conflict || saved) && (
                    <span
                      className={`studio-preview-draft-dot${saved && !dirty && !conflict ? " saved" : ""}`}
                      aria-hidden="true"
                    />
                  )}
                  {statusText}
                </span>
              )}
              <button
                type="button"
                className="studio-preview-icon-button studio-preview-draft-close"
                aria-label="Close draft"
                data-tooltip="Close draft"
                onClick={onClose}
              >
                <CloseIcon />
              </button>
            </div>
            {phone && (
              <div className="studio-preview-split-2">
                <button
                  type="button"
                  className="studio-preview-sheet-action"
                  data-tour="draft-undo"
                  disabled={pending || history.position === 0}
                  onClick={draft.undo}
                >
                  <UndoIcon />
                  <span>Undo</span>
                </button>
                <button
                  type="button"
                  className="studio-preview-sheet-action"
                  disabled={
                    pending || history.position + 1 === history.labels.length
                  }
                  onClick={draft.redo}
                >
                  <RedoIcon />
                  <span>Redo</span>
                </button>
              </div>
            )}
            {phone && sandbox && (
              <div ref={setSheetDockNode} className="studio-tour-sheet-dock" />
            )}
            {savedHistory ? (
              <>
                <div ref={setOpenSlot} />
                {!hasInlineHistorySlot && historyNode}
              </>
            ) : sandbox ? (
              <p className="studio-preview-muted">
                Tour sandbox: changes stay temporary and are never saved.
              </p>
            ) : (
              historyNode
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
