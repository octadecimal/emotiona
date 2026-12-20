// These come before the shell's styles, which win over them at equal specificity.
import "../stage-kit/theme-kit.css";
import "../stage-kit/mode-inheritance-bar.css";
import "../editor/paytable.css";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Activity,
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CSSProperties, ReactNode, Ref, RefObject } from "react";
import { createPortal } from "react-dom";
import { Brand } from "../brand";
import { useGenerationSelection } from "../runs/selection";
import {
  acquirePreferencesSandbox,
  updatePreferences,
  usePreference,
  useSyncMotionAttribute,
} from "../preferences";
import { PreferencesMenu } from "../stage-kit/preferences-menu";
import { defaultDimensions } from "../round-contract/composed";
import { activeCells, isFullLayout } from "../round-contract/topology";
import { useStudioSelector, useStudioValue } from "../model/draft";
import type { StudioDraft, StudioSelection } from "../model/draft";
import type { DraftDimensionShape } from "../model/grid-dimensions";
import {
  BackIcon,
  ChevronDownIcon,
  CloseIcon,
  DraftIcon,
  LayoutWidthIcon,
  PanelIcon,
  PanelsIcon,
  PlaytestIcon,
  RedoIcon,
  StageIcon,
  UndoIcon,
} from "../stage-kit/icons";
import {
  StageInspectorHostProvider,
  StageInspectorPortalHosts,
  StageInspectorScopeProvider,
  useStageInspectorHost,
} from "../stage-kit/inspector-slot";
import {
  isOnDemand,
  panelOrder,
  panels,
  stageOrder,
  stages,
} from "../model/registry";
import type {
  EditorProps,
  Panel,
  PlaytestLaunchOptions,
  Stage,
  StudioRegistry,
  StudioSource,
  StudioView,
} from "../model/registry";
import {
  usePhoneLayout,
  useStickyChrome,
  useWideToggleAvailable,
} from "../stage-kit/sticky-chrome";
import { ConnectionStrip } from "../stage-kit/connection-strip";
import { useTourHost } from "../stage-kit/signals";
import { ToastHost } from "../stage-kit/toast";
import { WagerModeSwitcher } from "../stage-kit/wager-mode-switcher";
import { WAGER_MODES_UI_ENABLED } from "../model/wager-modes";
import { LazyBoundary, ViewFailure, ViewLoading } from "./lazy-boundary";
import { preload } from "./on-demand";
import { WorkflowHelp } from "./workflow-help";
import "./shell.css";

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

function DraftMenu<Draft>({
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

/** Stays mounted in Playtest, where a failed load also offers Reload. */
function UnsavedWorkWarning<Draft>({ draft }: { draft: StudioDraft<Draft> }) {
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

function DraftStatus<Draft>({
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

function SelectedRun() {
  const selection = useGenerationSelection();
  if (!selection?.report || !selection.current) return null;
  return <p>Selected run {selection.current.id.slice(0, 8)}</p>;
}

function describeDraftGrid(value: unknown): string {
  if (typeof value !== "object" || value === null) return "5×3";
  const shape = value as DraftDimensionShape;
  const dims =
    shape.dimensions &&
    typeof shape.dimensions.reels === "number" &&
    typeof shape.dimensions.rows === "number"
      ? shape.dimensions
      : defaultDimensions;
  const base = `${dims.reels}×${dims.rows}`;
  const layout = shape.winRules?.layout;
  if (!layout || isFullLayout(layout, dims)) {
    return base;
  }
  const active = activeCells(layout).length;
  const total = dims.reels * dims.rows;
  return `${base} · ${active}/${total} active`;
}

function PlaytestGameTag<Draft>({
  draft,
  name,
}: {
  draft: StudioDraft<Draft>;
  name: string;
}) {
  const gridTag = useStudioSelector(draft.revision, ({ value }) =>
    describeDraftGrid(value),
  );
  return (
    <span className="studio-playtest-game-tag">
      {name} · {gridTag}
    </span>
  );
}

function ModeSelector<Draft>({
  draft,
  registry,
  fallbackModes,
}: {
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  fallbackModes?: readonly { id: string; label: string }[];
}) {
  const draftValue = useStudioSelector(draft.revision, ({ value }) => value);
  const liveModes = useMemo(
    () => registry.modes(draftValue),
    [registry, draftValue],
  );
  const modes = liveModes.length > 0 ? liveModes : (fallbackModes ?? []);
  const storedMode = useStudioValue(draft.mode);
  const pending = useStudioValue(draft.pending);
  if (modes.length === 0) return null;
  const effectiveMode = modes.some(({ id }) => id === storedMode)
    ? storedMode
    : (modes[0]?.id ?? storedMode);
  return (
    <label className="studio-preview-mode">
      <span className="studio-preview-sr-only">Game mode</span>
      <select
        value={effectiveMode}
        disabled={pending || modes.length <= 1}
        onChange={(event) => {
          if (draft.pending.get()) return;
          draft.finishEdit();
          draft.setMode(event.currentTarget.value);
        }}
      >
        {modes.map(({ id, label }) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

function useRegisteredIssueCount<Draft>(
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

function PhonePanelsButton<Draft>({
  buttonRef,
  registry,
  draft,
  issuesAvailable,
  disabled,
  open,
  onOpen,
}: {
  buttonRef: RefObject<HTMLButtonElement | null>;
  registry: StudioRegistry<Draft>;
  draft: StudioDraft<Draft>;
  issuesAvailable: boolean;
  disabled: boolean;
  open: boolean;
  onOpen: () => void;
}) {
  const issueCount = useRegisteredIssueCount(registry, draft, issuesAvailable);
  const label =
    issueCount > 0
      ? `Panels, ${issueCount} ${issueCount === 1 ? "issue" : "issues"}`
      : "Panels";
  return (
    <button
      ref={buttonRef}
      type="button"
      className="studio-preview-icon-button"
      aria-label={label}
      data-tooltip="Panels"
      aria-haspopup="dialog"
      aria-expanded={open}
      disabled={disabled}
      onClick={onOpen}
    >
      <PanelsIcon />
      {issueCount > 0 && (
        <span className="studio-preview-badge" aria-hidden="true">
          {issueCount}
        </span>
      )}
    </button>
  );
}

function PhonePanelsSheet<Draft>({
  open,
  sandbox,
  panel,
  panelTitle,
  hasCustomInspector,
  inspectorStages,
  activeStage,
  setStageHost,
  lastPanel,
  registeredPanels,
  panelAvailable,
  registry,
  draft,
  editorProps,
  pending,
  panelsButtonRef,
  sheetBodyRef,
  onSelectPanel,
  onBack,
  onClose,
}: {
  open: boolean;
  sandbox: boolean;
  panel: Panel | null;
  panelTitle: string;
  hasCustomInspector: boolean;
  inspectorStages: readonly Stage[];
  activeStage: Stage | undefined;
  setStageHost: (stage: Stage, element: HTMLDivElement | null) => void;
  lastPanel: Panel | null;
  registeredPanels: readonly Panel[];
  panelAvailable: (id: Panel) => boolean;
  registry: StudioRegistry<Draft>;
  draft: StudioDraft<Draft>;
  editorProps: EditorProps<Draft>;
  pending: boolean;
  panelsButtonRef: RefObject<HTMLButtonElement | null>;
  sheetBodyRef: RefObject<HTMLDivElement | null>;
  onSelectPanel: (id: Panel) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const tourHost = useTourHost();
  const [sheetDockNode, setSheetDockNode] = useState<HTMLDivElement | null>(
    null,
  );

  useEffect(() => {
    if (!sandbox || !open || !sheetDockNode || !tourHost) return;
    tourHost.setSheetDock(sheetDockNode);
    return () => {
      tourHost.setSheetDock(null);
    };
  }, [open, sandbox, sheetDockNode, tourHost]);

  const issueCount = useRegisteredIssueCount(
    registry,
    draft,
    panelAvailable("issues"),
  );
  const sheetTitleRef = useRef<HTMLHeadingElement>(null);
  const listButtons = useRef<Partial<Record<Panel, HTMLButtonElement | null>>>(
    {},
  );
  const wasOpenRef = useRef(false);

  const focusList = useEffectEvent(() => {
    const preferred = lastPanel ? listButtons.current[lastPanel] : null;
    const target =
      (preferred && !preferred.disabled ? preferred : null) ??
      registeredPanels
        .map((id) => listButtons.current[id])
        .find((button) => button && !button.disabled) ??
      sheetTitleRef.current;
    target?.focus();
  });

  useLayoutEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      return;
    }
    if (panel) {
      sheetTitleRef.current?.focus();
    } else {
      focusList();
    }
  }, [open, panel]);

  const PanelView = panel && registry.panels[panel];
  const dismissalLocked = panel !== null && pending;
  const available = panel ? panelAvailable(panel) : true;
  const showFallbackPanel = Boolean(
    PanelView && !(panel === "inspector" && hasCustomInspector),
  );

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="studio-preview-sheet-scrim" />
        <Dialog.Content
          className="studio-preview studio-preview-sheet"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (panel) {
              sheetTitleRef.current?.focus();
            } else {
              focusList();
            }
          }}
          onCloseAutoFocus={(event) => {
            if (panelsButtonRef.current?.isConnected) {
              event.preventDefault();
              panelsButtonRef.current.focus();
            }
          }}
          onEscapeKeyDown={(event) => {
            if (panel !== null && draft.pending.get()) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (panel !== null && draft.pending.get()) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (panel !== null && draft.pending.get()) event.preventDefault();
          }}
        >
          <div className="studio-preview-sheet-grab" aria-hidden="true" />
          {sandbox && (
            <div ref={setSheetDockNode} className="studio-tour-sheet-dock" />
          )}
          <div className="studio-preview-sheet-head">
            {panel && (
              <button
                type="button"
                className="studio-preview-icon-button"
                aria-label="Back to panels"
                data-tooltip="Back to panels"
                disabled={dismissalLocked}
                onClick={onBack}
              >
                <BackIcon />
              </button>
            )}
            <Dialog.Title asChild>
              <h2 ref={sheetTitleRef} tabIndex={-1}>
                {panel ? panelTitle : "Panels"}
              </h2>
            </Dialog.Title>
            <button
              type="button"
              className="studio-preview-icon-button"
              aria-label="Close panels"
              data-tooltip="Close panels"
              disabled={dismissalLocked}
              onClick={onClose}
            >
              <CloseIcon />
            </button>
          </div>
          {!panel ? (
            <div className="studio-preview-sheet-list">
              {registeredPanels.map((id) => (
                <button
                  key={id}
                  ref={(element) => {
                    listButtons.current[id] = element;
                  }}
                  type="button"
                  aria-current={lastPanel === id ? "true" : undefined}
                  disabled={pending || !panelAvailable(id)}
                  onClick={() => onSelectPanel(id)}
                >
                  <PanelIcon panel={id} />
                  <span>{panels[id]}</span>
                  {id === "issues" && issueCount > 0 && (
                    <span className="studio-preview-sheet-note">
                      {issueCount === 1 ? "1 issue" : `${issueCount} issues`}
                    </span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <div ref={sheetBodyRef} className="studio-preview-sheet-body">
              {(!PanelView && panel !== "inspector") || !available ? (
                <p>{panels[panel]} is unavailable in this preview.</p>
              ) : null}
              {panel === "inspector" && (
                <StageInspectorPortalHosts
                  stages={inspectorStages}
                  activeStage={activeStage}
                  available={available}
                  setStageHost={setStageHost}
                />
              )}
              {PanelView && (
                <div
                  hidden={!available || !showFallbackPanel}
                  inert={!available || !showFallbackPanel}
                >
                  <PanelView {...editorProps} />
                </div>
              )}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const bannerStars = Array.from({ length: 60 }, (_, i) => ({
  cx: (i * 73) % 460,
  cy: (i * i * 17) % 70,
}));

const bannerRidges = [
  { fill: "#385b68", stroke: "#a0cbbe" },
  { fill: "#244150", stroke: "#6ba5ad" },
  { fill: "#172d3d", stroke: "#467786" },
].map(({ fill, stroke }, i) => {
  let d = "M0 96";
  for (let j = 0; j <= 92; j += 1) {
    const y =
      49 +
      i * 14 +
      Math.sin(j * 0.14 + i) * 12 +
      Math.sin(j * 0.34 + i * 4) * 6 +
      Math.cos(j * 1.7) * 2;
    d += ` L${j * 5} ${y.toFixed(2)}`;
  }
  return { d: `${d} V94Z`, fill, stroke };
});

const BannerArt = memo(function BannerArt() {
  return (
    <svg
      className="studio-preview-hero-art"
      viewBox="0 0 460 90"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {bannerStars.map((star, index) => (
        <circle key={index} cx={star.cx} cy={star.cy} r="0.8" fill="#97dfce" />
      ))}
      {bannerRidges.map((ridge, index) => (
        <path key={index} d={ridge.d} fill={ridge.fill} stroke={ridge.stroke} />
      ))}
    </svg>
  );
});

/** Renders a view, behind its own boundary when its code loads on demand. */
function ViewSlot<Props extends object>({
  view,
  name,
  props,
  onRetry,
}: {
  view: StudioView<Props>;
  name: string;
  props: Props;
  /** Moves focus off Try again, which goes away. */
  onRetry: () => void;
}) {
  if (!isOnDemand(view)) {
    const View = view;
    return <View {...props} />;
  }
  return (
    <LazyBoundary
      view={view}
      loading={<ViewLoading name={name} />}
      failure={(retry) => (
        <ViewFailure
          retry={() => {
            onRetry();
            retry();
          }}
        />
      )}
    >
      {(View) => <View {...props} />}
    </LazyBoundary>
  );
}

/** Starts loading a view when the member points at or focuses its button. */
function preloadOnIntent<Props>(view: StudioView<Props> | undefined) {
  if (!view || !isOnDemand(view)) return undefined;
  const load = () => void preload(view);
  return { onPointerEnter: load, onFocus: load };
}

export interface StudioShellHandle {
  readonly openPlaytest: (options?: PlaytestLaunchOptions) => void;
}

interface PlaytestState {
  readonly open: boolean;
  readonly launch: PlaytestLaunchOptions | null;
  readonly returnStage: Stage | undefined;
  /** Playtest covers this stage only, and closes when another one is shown. */
  readonly openedForStage: Stage | undefined;
}

const closedPlaytest: PlaytestState = {
  open: false,
  launch: null,
  returnStage: undefined,
  openedForStage: undefined,
};

export function StudioShell<Draft>({
  ref,
  available,
  draft,
  registry,
  source,
  modes,
  stage,
  visible,
  onOpenPlaytest,
  onStage,
  exitButton,
  releaseVersion,
  savedHistory,
  saved = false,
  sandbox = false,
  alert = "",
  onDismissAlert,
}: {
  ref?: Ref<StudioShellHandle>;
  available: readonly Stage[];
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  source: StudioSource;
  modes?: readonly { id: string; label: string }[];
  stage: Stage | undefined;
  visible: boolean;
  onOpenPlaytest?: () => void;
  onStage: (stage: Stage) => void;
  exitButton: ReactNode;
  releaseVersion?: ReactNode;
  savedHistory?: ReactNode;
  saved?: boolean;
  sandbox?: boolean;
  alert?: string;
  onDismissAlert?: () => void;
}) {
  const tourHost = useTourHost();
  const [visited, setVisited] = useState<readonly Stage[]>(() =>
    stage ? [stage] : [],
  );
  const history = useStudioValue(draft.history);
  const dirty = useStudioValue(draft.dirty);
  const pending = useStudioValue(draft.pending);
  const pendingStage = pending ? draft.pendingEditor() : undefined;
  const pendingStageFocus = useRef<Stage | null>(null);
  const pendingSourceRef = useRef<"panel" | "stage" | "unknown" | null>(null);
  const panelRef = useRef<Panel | null>(null);
  const phoneSheetOpenRef = useRef(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const desktopPanelRef = useRef<HTMLElement>(null);
  const phoneSheetBodyRef = useRef<HTMLDivElement>(null);
  const draftButtonRef = useRef<HTMLButtonElement>(null);
  const stageButtons = useRef<Partial<Record<Stage, HTMLButtonElement | null>>>(
    {},
  );
  const [phoneSheetOpen, setPhoneSheetOpen] = useState(false);
  const [draftMenuOpen, setDraftMenuOpen] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const wideLayout = usePreference(
    (preferences) => preferences.layoutWidth === "wide",
  );
  const wideToggleAvailable = useWideToggleAvailable();
  useSyncMotionAttribute();
  useLayoutEffect(() => {
    if (!sandbox) return;
    return acquirePreferencesSandbox();
  }, [sandbox]);
  const [playtestState, setPlaytestState] =
    useState<PlaytestState>(closedPlaytest);
  const playtestOpen = Boolean(registry.playtest && playtestState.open);
  const playtestReturnScrollRef = useRef<number | null>(null);
  const wasPlaytestOpenRef = useRef(false);
  const [conflictState, setConflictState] = useState({
    conflict: false,
    message: "",
  });

  const reportConflict = useCallback((conflict: boolean, message: string) => {
    setConflictState((previous) =>
      previous.conflict === conflict && previous.message === message
        ? previous
        : { conflict, message },
    );
  }, []);

  const phone = usePhoneLayout((nextPhone) => {
    const active = document.activeElement;
    const focusedStage =
      active instanceof HTMLElement
        ? (active.dataset["stage"] as Stage | undefined)
        : undefined;
    pendingStageFocus.current = focusedStage ?? null;

    const closingMountedPanel =
      panelRef.current !== null && (nextPhone || phoneSheetOpenRef.current);
    if (
      closingMountedPanel &&
      draft.pending.get() &&
      pendingSourceRef.current !== "stage"
    ) {
      pendingSourceRef.current = null;
      draft.discardPending();
    }

    setDraftMenuOpen(false);
    setPreferencesOpen(false);
    if (nextPhone) {
      if (!draft.pending.get()) draft.finishEdit();
      setPhoneSheetOpen(false);
      setPanel(null);
    } else {
      setPhoneSheetOpen(false);
    }
  });

  const [panel, setPanel] = useState<Panel | null>(() =>
    phone
      ? null
      : stage === "game" || !registry.panels.math
        ? "inspector"
        : "math",
  );
  panelRef.current = panel;
  phoneSheetOpenRef.current = phoneSheetOpen;
  if (!pending) pendingSourceRef.current = null;

  useEffect(() => {
    return draft.pending.subscribe(() => {
      if (!draft.pending.get()) {
        pendingSourceRef.current = null;
        return;
      }
      const active = document.activeElement;
      if (
        active instanceof Node &&
        (desktopPanelRef.current?.contains(active) ||
          phoneSheetBodyRef.current?.contains(active))
      ) {
        pendingSourceRef.current = "panel";
      } else if (
        active instanceof Node &&
        contentRef.current?.contains(active)
      ) {
        pendingSourceRef.current = "stage";
      } else {
        pendingSourceRef.current = "unknown";
      }
    });
  }, [draft]);
  const [lastPanel, setLastPanel] = useState<Panel | null>(panel);
  const sticky = useStickyChrome(visible && !playtestOpen, stage, phone, {
    pinToolbar: Boolean(sandbox && tourHost?.pinToolbar),
  });
  useEffect(() => {
    if (!sandbox || !visible || !tourHost) return;
    tourHost.setStickyHeight(sticky.stickyHeight);
  }, [sandbox, sticky.stickyHeight, tourHost, visible]);
  const heading = useRef<HTMLHeadingElement>(null);
  const playtestBack = useRef<HTMLButtonElement>(null);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const panelsButtonRef = useRef<HTMLButtonElement>(null);
  const panelButtons = useRef<Partial<Record<Panel, HTMLButtonElement | null>>>(
    {},
  );

  const openStage = useCallback(
    (next: Stage) => {
      if (!available.includes(next)) return;
      draft.finishEdit();
      setDraftMenuOpen(false);
      setPhoneSheetOpen(false);
      setPreferencesOpen(false);
      playtestReturnScrollRef.current = null;
      setPlaytestState((previous) =>
        previous.open ? closedPlaytest : previous,
      );
      if (phone) setPanel(null);
      onStage(next);
    },
    [available, draft, onStage, phone],
  );
  const openPlaytest = useCallback(
    (options?: PlaytestLaunchOptions) => {
      if (!registry.playtest || draft.pending.get()) return;
      onOpenPlaytest?.();
      draft.finishEdit();
      setDraftMenuOpen(false);
      setPhoneSheetOpen(false);
      setPreferencesOpen(false);
      setPlaytestState((previous) => {
        if (!previous.open) {
          playtestReturnScrollRef.current = window.scrollY;
        }
        const openedForStage = options?.fromStage ?? stage;
        return {
          open: true,
          launch: options ?? null,
          returnStage: openedForStage,
          openedForStage,
        };
      });
    },
    [draft, onOpenPlaytest, registry.playtest, stage],
  );
  useImperativeHandle(ref, () => ({ openPlaytest }), [openPlaytest]);
  // The host can change the stage without openStage. Comparing with the stage
  // Playtest was opened for keeps it open when both change in one batch.
  useLayoutEffect(() => {
    if (!playtestState.open || playtestState.openedForStage === stage) return;
    playtestReturnScrollRef.current = null;
    setPlaytestState(closedPlaytest);
  }, [playtestState, stage]);
  const closePlaytest = useCallback(() => {
    setPreferencesOpen(false);
    setPlaytestState((previous) =>
      previous.open ? { ...previous, open: false } : previous,
    );
  }, []);
  const handlePreferencesOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (nextOpen && phone) {
        setDraftMenuOpen(false);
        if (!draft.pending.get()) {
          setPhoneSheetOpen(false);
          setPanel(null);
        }
      }
      setPreferencesOpen(nextOpen);
    },
    [draft, phone],
  );
  const openInspector = useCallback(() => {
    if (draft.pending.get()) return;
    setDraftMenuOpen(false);
    setPreferencesOpen(false);
    setLastPanel("inspector");
    setPanel("inspector");
    if (phone) setPhoneSheetOpen(true);
  }, [draft, phone]);
  const closeInspector = useCallback(() => {
    if (draft.pending.get()) return;
    if (phone) {
      setPhoneSheetOpen(false);
      setPanel(null);
    } else if (panel === "inspector") {
      setPanel(null);
    }
  }, [draft, panel, phone]);
  const inspect = useCallback(
    (selected: StudioSelection) => {
      if (draft.pending.get()) return;
      draft.select(selected);
      openInspector();
    },
    [draft, openInspector],
  );
  const {
    store: inspectorHostStore,
    metadataByStage,
    setStageHost,
  } = useStageInspectorHost(openInspector, closeInspector);
  const editorProps: EditorProps<Draft> = {
    draft,
    stage,
    available,
    inspect,
    openStage,
    ...(registry.playtest ? { openPlaytest } : {}),
    gameTitle: source.name,
  };

  useLayoutEffect(() => {
    const wasOpen = wasPlaytestOpenRef.current;
    wasPlaytestOpenRef.current = playtestOpen;
    if (playtestOpen && !wasOpen) {
      if (typeof window.scrollTo === "function") window.scrollTo(0, 0);
      return;
    }
    if (!playtestOpen && wasOpen) {
      const savedScrollY = playtestReturnScrollRef.current;
      playtestReturnScrollRef.current = null;
      if (savedScrollY !== null && typeof window.scrollTo === "function") {
        window.scrollTo(0, savedScrollY);
      }
      return;
    }
    if (!visible || playtestOpen) return;
    draft.finishEdit();
    heading.current?.focus();
  }, [draft, playtestOpen, stage, visible]);

  useLayoutEffect(() => {
    const stageToFocus = pendingStageFocus.current;
    if (!stageToFocus) return;
    pendingStageFocus.current = null;
    stageButtons.current[stageToFocus]?.focus();
  }, [phone]);

  // The menus render outside this tree, so one left open would cover a tour that
  // starts when it finishes loading.
  useEffect(() => {
    if (visible || draft.pending.get()) return;
    setDraftMenuOpen(false);
    setPreferencesOpen(false);
    setPhoneSheetOpen(false);
    if (phone) setPanel(null);
  }, [draft, phone, visible]);

  useEffect(() => {
    if (!stage) return;
    setVisited((previous) =>
      previous.includes(stage) ? previous : [...previous, stage],
    );
  }, [stage]);

  function closePanel() {
    if (!panel || draft.pending.get()) return;
    draft.finishEdit();
    setPanel(null);
    panelButtons.current[panel]?.focus();
  }

  const panelAvailable = (id: Panel) =>
    registry.panelCapabilities?.[id]?.every((capability) =>
      registry.capabilities.has(capability),
    ) ?? true;
  const registeredPanels = panelOrder.filter((id) => registry.panels[id]);
  const PanelView = panel && registry.panels[panel];
  const activeInspectorMeta = stage ? metadataByStage[stage] : undefined;
  const hasCustomInspector = Boolean(activeInspectorMeta);
  const activePanelTitle =
    panel === "inspector" && activeInspectorMeta?.title
      ? activeInspectorMeta.title
      : panel
        ? panels[panel]
        : "";
  const isNarrowInspector =
    panel === "inspector" && activeInspectorMeta?.width === "narrow";
  const inspectorStages = useMemo(() => {
    const list: Stage[] = [...visited];
    if (stage && !list.includes(stage)) list.push(stage);
    if (pendingStage && !list.includes(pendingStage)) list.push(pendingStage);
    return list;
  }, [visited, stage, pendingStage]);
  const showDesktopFallback = Boolean(
    PanelView && !(panel === "inspector" && hasCustomInspector),
  );
  const title =
    stage === "game"
      ? "Game configuration"
      : stage
        ? stages[stage]
        : "Editors unavailable";
  const PlaytestView = registry.playtest;
  const playtestReturnStage = playtestState.returnStage ?? stage;
  const playtestReturnLabel = playtestReturnStage
    ? stages[playtestReturnStage]
    : "Studio";

  const workspace = (
    <StageInspectorHostProvider store={inspectorHostStore}>
      <main
        className="studio-preview"
        data-stage={stage ?? undefined}
        data-workspace={playtestOpen ? "playtest" : undefined}
        data-wide={!playtestOpen && wideLayout ? "true" : undefined}
        inert={phone && (phoneSheetOpen || draftMenuOpen || preferencesOpen)}
      >
        <div className="studio-preview-chrome-slot" ref={sticky.slot}>
          <div
            className="studio-preview-chrome"
            ref={sticky.chrome}
            data-condensed={playtestOpen ? false : sticky.condensed}
          >
            {playtestOpen ? (
              <header className="studio-preview-header studio-playtest-shell-header">
                <div className="studio-playtest-brand-row">
                  <Brand />
                  <PlaytestGameTag draft={draft} name={source.name} />
                </div>
                {!phone && (
                  <nav
                    className="studio-playtest-stage-pills"
                    aria-label="Studio stages"
                  >
                    {stageOrder.map((id) => {
                      const ready = available.includes(id);
                      return (
                        <button
                          key={id}
                          type="button"
                          className="studio-playtest-stage-pill"
                          data-stage={id}
                          data-tour={`stage-${id}`}
                          disabled={!ready}
                          {...(ready &&
                            preloadOnIntent(registry.editors[id]?.View))}
                          onClick={() => openStage(id)}
                        >
                          {stages[id]}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className="studio-playtest-stage-pill active-playtest"
                      aria-current="page"
                      aria-pressed={true}
                    >
                      ▶ Playtest
                    </button>
                  </nav>
                )}
                <div className="studio-playtest-header-actions">
                  <PreferencesMenu
                    phone={phone}
                    sandbox={sandbox}
                    wideToggleAvailable={wideToggleAvailable}
                    open={preferencesOpen}
                    onOpenChange={handlePreferencesOpenChange}
                    className="studio-playtest-prefs-trigger"
                  />
                  <button
                    ref={playtestBack}
                    type="button"
                    className="studio-playtest-back-btn"
                    data-tour="playtest-back"
                    onClick={closePlaytest}
                  >
                    ← Back to {playtestReturnLabel}
                  </button>
                </div>
              </header>
            ) : (
              <header className="studio-preview-header">
                <Brand />
                <span
                  className="studio-preview-game"
                  data-game-name={source.name}
                  aria-hidden="true"
                />
                {!phone && (
                  <nav
                    className="studio-preview-stages"
                    aria-label="Studio stages"
                    ref={sticky.nav}
                  >
                    {stageOrder.map((id) => {
                      const ready = available.includes(id);
                      return (
                        <button
                          key={id}
                          ref={(element) => {
                            stageButtons.current[id] = element;
                          }}
                          type="button"
                          data-stage={id}
                          data-tour={`stage-${id}`}
                          aria-current={stage === id ? "page" : undefined}
                          disabled={!ready}
                          {...(ready &&
                            preloadOnIntent(registry.editors[id]?.View))}
                          onClick={() => openStage(id)}
                        >
                          {stages[id]}
                          {!ready && <small> Unavailable</small>}
                        </button>
                      );
                    })}
                  </nav>
                )}
                <span className="studio-preview-spacer" aria-hidden="true" />
                {!phone && (
                  <div
                    className="studio-preview-actions studio-preview-ghost studio-preview-draft-group"
                    role="group"
                    aria-label="Draft controls"
                  >
                    <button
                      type="button"
                      className="studio-preview-icon-button"
                      aria-label="Undo"
                      data-tooltip="Undo"
                      data-tour="draft-undo"
                      disabled={pending || history.position === 0}
                      onClick={draft.undo}
                    >
                      <UndoIcon />
                    </button>
                    <button
                      type="button"
                      className="studio-preview-icon-button"
                      aria-label="Redo"
                      data-tooltip="Redo"
                      disabled={
                        pending ||
                        history.position + 1 === history.labels.length
                      }
                      onClick={draft.redo}
                    >
                      <RedoIcon />
                    </button>
                    {!sandbox && (
                      <button
                        ref={draftButtonRef}
                        type="button"
                        className="studio-preview-draft-trigger"
                        aria-label="Draft and save"
                        data-tooltip="Draft, save & history"
                        aria-haspopup="dialog"
                        aria-expanded={draftMenuOpen}
                        aria-controls="studio-draft-menu"
                        onClick={() => {
                          setPreferencesOpen(false);
                          setDraftMenuOpen((open) => !open);
                        }}
                      >
                        {(dirty || conflictState.conflict || saved) && (
                          <span
                            className={`studio-preview-draft-dot${saved && !dirty && !conflictState.conflict ? " saved" : ""}`}
                            aria-hidden="true"
                          />
                        )}
                        <span className="studio-preview-draft-label">
                          Draft
                        </span>
                        <ChevronDownIcon className="studio-preview-draft-chevron" />
                        <DraftIcon className="studio-preview-draft-icon" />
                        {(dirty || conflictState.conflict) && (
                          <span
                            className="studio-preview-icon-dot"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    )}
                  </div>
                )}
                {!phone && (
                  <div
                    className="studio-preview-actions studio-preview-ghost studio-preview-panels-group"
                    role="group"
                    aria-label="Utility panels"
                  >
                    {registeredPanels.map((id) => (
                      <button
                        key={id}
                        ref={(element) => {
                          panelButtons.current[id] = element;
                        }}
                        type="button"
                        aria-expanded={panel === id}
                        aria-controls={
                          panel === id ? "studio-utility-panel" : undefined
                        }
                        disabled={pending || !panelAvailable(id)}
                        onClick={() => {
                          if (draft.pending.get()) return;
                          draft.finishEdit();
                          const next = panel === id ? null : id;
                          setPanel(next);
                          if (next) setLastPanel(next);
                        }}
                      >
                        {panels[id]}
                      </button>
                    ))}
                    {wideToggleAvailable && (
                      <button
                        type="button"
                        className="studio-preview-icon-button studio-preview-width-toggle"
                        aria-label="Full-width layout"
                        aria-pressed={wideLayout}
                        data-tooltip={
                          wideLayout
                            ? "Use centered width"
                            : "Fit content to edges"
                        }
                        onClick={() => {
                          updatePreferences((current) => ({
                            layoutWidth:
                              current.layoutWidth === "wide"
                                ? "centered"
                                : "wide",
                          }));
                        }}
                      >
                        <LayoutWidthIcon />
                      </button>
                    )}
                  </div>
                )}
                {!phone && PlaytestView && (
                  <div className="studio-preview-actions studio-preview-playtest-group">
                    <button
                      type="button"
                      className="studio-preview-playtest-trigger"
                      aria-label="Playtest"
                      aria-pressed={false}
                      data-tooltip="Open Interactive Playtest"
                      disabled={pending}
                      {...preloadOnIntent(PlaytestView)}
                      onClick={() => openPlaytest()}
                    >
                      <span aria-hidden="true">▶</span>
                      <span>Playtest</span>
                    </button>
                  </div>
                )}
                <div className="studio-preview-actions studio-preview-ghost studio-preview-tools">
                  {phone && PlaytestView && (
                    <button
                      type="button"
                      className="studio-preview-icon-button studio-preview-playtest-phone-trigger"
                      aria-label="Playtest"
                      aria-pressed={false}
                      data-tooltip="Playtest"
                      disabled={pending}
                      {...preloadOnIntent(PlaytestView)}
                      onClick={() => openPlaytest()}
                    >
                      <PlaytestIcon />
                    </button>
                  )}
                  {phone && (
                    <button
                      ref={draftButtonRef}
                      type="button"
                      className="studio-preview-icon-button studio-preview-draft-phone-trigger"
                      aria-label="Draft and save"
                      data-tooltip="Draft, save & history"
                      aria-haspopup="dialog"
                      aria-expanded={draftMenuOpen}
                      aria-controls="studio-draft-menu"
                      onClick={() => {
                        setPreferencesOpen(false);
                        setDraftMenuOpen((open) => !open);
                      }}
                    >
                      <DraftIcon />
                      {(dirty || conflictState.conflict) && (
                        <span
                          className="studio-preview-icon-dot"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  )}
                  {phone && registeredPanels.length > 0 && (
                    <PhonePanelsButton
                      buttonRef={panelsButtonRef}
                      registry={registry}
                      draft={draft}
                      issuesAvailable={panelAvailable("issues")}
                      disabled={pending}
                      open={phoneSheetOpen}
                      onOpen={() => {
                        if (draft.pending.get()) return;
                        draft.finishEdit();
                        setDraftMenuOpen(false);
                        setPreferencesOpen(false);
                        setPanel(null);
                        setPhoneSheetOpen(true);
                      }}
                    />
                  )}
                  {releaseVersion}
                  <PreferencesMenu
                    phone={phone}
                    sandbox={sandbox}
                    wideToggleAvailable={wideToggleAvailable}
                    open={preferencesOpen}
                    onOpenChange={handlePreferencesOpenChange}
                  />
                  {stage && registry.contextualHelp && (
                    <WorkflowHelp
                      stage={stage}
                      pendingBlocked={!sandbox && pending}
                    />
                  )}
                  {exitButton}
                </div>
              </header>
            )}
          </div>
        </div>
        {visible && !sandbox && <ConnectionStrip />}
        {!playtestOpen && (
          <div className="studio-preview-hero">
            <BannerArt />
            <div>
              <p>
                {source.name}
                {sandbox && (
                  <span className="studio-tour-sandbox-pill">Tour sandbox</span>
                )}
              </p>
              <h1 ref={heading} tabIndex={-1}>
                {title}
              </h1>
              {registry.contextualHelp &&
                stage !== "generate" &&
                stage !== "optimize" && <SelectedRun />}
            </div>
            {stage === "game" && (
              <ModeSelector
                draft={draft}
                registry={registry}
                {...(modes !== undefined && { fallbackModes: modes })}
              />
            )}
          </div>
        )}
        {!playtestOpen && WAGER_MODES_UI_ENABLED && (
          <WagerModeSwitcher draft={draft} />
        )}
        {alert && (
          <div className="studio-preview-card studio-preview-notice studio-preview-host-alert">
            <p role="alert">{alert}</p>
            <button
              type="button"
              className="studio-preview-soft"
              onClick={() => {
                heading.current?.focus();
                onDismissAlert?.();
              }}
            >
              Dismiss
            </button>
          </div>
        )}
        {!playtestOpen && conflictState.conflict && !draftMenuOpen && (
          <div className="studio-preview-card studio-preview-notice studio-preview-conflict-notice">
            <p role="alert">
              {conflictState.message ||
                "A newer draft was saved elsewhere. Your edits are still in this tab."}
            </p>
            <button
              type="button"
              className="studio-preview-soft"
              onClick={() => setDraftMenuOpen(true)}
            >
              Review conflict
            </button>
          </div>
        )}
        {!playtestOpen && pendingStage && pendingStage !== stage && (
          <div className="studio-preview-card studio-preview-notice">
            {available.includes(pendingStage) ? (
              <p role="status">
                Return to {stages[pendingStage]} to finish the unapplied edit.
              </p>
            ) : (
              <>
                <p role="status">
                  {stages[pendingStage]} is unavailable. Discard the unapplied
                  input to continue with the last valid draft.
                </p>
                <button
                  type="button"
                  className="studio-preview-outline"
                  onClick={() => {
                    draft.discardPending();
                    heading.current?.focus();
                  }}
                >
                  Discard unapplied {stages[pendingStage]} input
                </button>
              </>
            )}
          </div>
        )}
        <div
          className="studio-preview-work"
          data-stage={stage ?? undefined}
          data-workspace={playtestOpen ? "playtest" : undefined}
          data-panel-open={!playtestOpen && !phone && panel !== null}
          data-inspector-width={
            !playtestOpen && !phone && isNarrowInspector ? "narrow" : undefined
          }
        >
          <div ref={contentRef} className="studio-preview-content">
            {!playtestOpen && !stage && (
              <p role="status">
                No preview editor is currently available. This draft is still
                open in this tab.
              </p>
            )}
            {/* Keep visited editors' unapplied input through capability rollback and Playtest round-trips. */}
            {stageOrder.map((id) => {
              const View = registry.editors[id]?.View;
              const active = !playtestOpen && id === stage;
              return (
                View &&
                (id === stage || visited.includes(id)) && (
                  <Activity key={id} mode={active ? "visible" : "hidden"}>
                    <StageInspectorScopeProvider
                      stageId={id}
                      active={active}
                      openInspector={openInspector}
                      closeInspector={closeInspector}
                    >
                      <section aria-label={stages[id]}>
                        <ViewSlot
                          view={View}
                          name={stages[id]}
                          props={editorProps}
                          onRetry={() => heading.current?.focus()}
                        />
                      </section>
                    </StageInspectorScopeProvider>
                  </Activity>
                )
              );
            })}
            {playtestOpen && PlaytestView && (
              // Playtest listens to the whole window, so it stops while Welcome
              // or a tour covers this game.
              <Activity mode={visible ? "visible" : "hidden"}>
                <ViewSlot
                  view={PlaytestView}
                  name="Playtest"
                  props={{
                    draft,
                    source,
                    returnStage: playtestReturnStage,
                    launchOptions: playtestState.launch,
                    onClose: closePlaytest,
                    openStage,
                  }}
                  onRetry={() => playtestBack.current?.focus()}
                />
              </Activity>
            )}
            {!playtestOpen &&
              registry.contextualHelp &&
              stage === "game" &&
              available.includes("targets") && (
                <div className="studio-preview-actions studio-preview-next">
                  <button
                    type="button"
                    className="studio-preview-primary"
                    onClick={() => openStage("targets")}
                  >
                    Continue to Targets
                  </button>
                </div>
              )}
          </div>
          {!playtestOpen && !phone && panel && (
            <aside
              ref={desktopPanelRef}
              id="studio-utility-panel"
              aria-label={activePanelTitle}
              className="studio-preview-card studio-preview-panel"
              onKeyDown={(event) => {
                if (event.key === "Escape" && !event.defaultPrevented)
                  closePanel();
              }}
            >
              <div className="studio-preview-panel-header">
                <h2 ref={panelHeading} tabIndex={-1}>
                  {activePanelTitle}
                </h2>
                <button
                  type="button"
                  aria-label={`Close ${activePanelTitle}`}
                  disabled={pending}
                  onClick={closePanel}
                >
                  ×
                </button>
              </div>
              {((!PanelView && panel !== "inspector") ||
                !panelAvailable(panel)) && (
                <p>{panels[panel]} is unavailable in this preview.</p>
              )}
              {panel === "inspector" && (
                <StageInspectorPortalHosts
                  stages={inspectorStages}
                  activeStage={stage}
                  available={panelAvailable("inspector")}
                  setStageHost={setStageHost}
                />
              )}
              {PanelView && (
                <div
                  hidden={!panelAvailable(panel) || !showDesktopFallback}
                  inert={!panelAvailable(panel) || !showDesktopFallback}
                >
                  <PanelView {...editorProps} />
                </div>
              )}
            </aside>
          )}
        </div>
        {!sandbox && <UnsavedWorkWarning draft={draft} />}
        {!playtestOpen && (
          <DraftStatus
            draft={draft}
            registry={registry}
            saved={saved}
            sandbox={sandbox}
          />
        )}
        {phone && (
          <nav
            ref={sticky.toolbar}
            className="studio-preview-bottom-toolbar"
            aria-label="Studio stages"
            data-hidden={!playtestOpen && sticky.toolbarHidden}
          >
            {stageOrder.map((id) => {
              const ready = available.includes(id);
              return (
                <button
                  key={id}
                  ref={(element) => {
                    stageButtons.current[id] = element;
                  }}
                  type="button"
                  data-stage={id}
                  data-tour={`stage-${id}`}
                  aria-current={
                    !playtestOpen && stage === id ? "page" : undefined
                  }
                  disabled={!ready}
                  {...(ready && preloadOnIntent(registry.editors[id]?.View))}
                  onClick={() => openStage(id)}
                >
                  <StageIcon stage={id} />
                  <span>{stages[id]}</span>
                  {!ready && (
                    <span className="studio-preview-sr-only"> Unavailable</span>
                  )}
                </button>
              );
            })}
          </nav>
        )}
      </main>
      <DraftMenu
        open={draftMenuOpen}
        phone={phone}
        sandbox={sandbox}
        draft={draft}
        saved={saved}
        dirty={dirty}
        pending={pending}
        conflict={conflictState.conflict}
        savedHistory={sandbox ? undefined : savedHistory}
        triggerRef={draftButtonRef}
        reportConflict={reportConflict}
        onClose={() => setDraftMenuOpen(false)}
      />
      {phone && registeredPanels.length > 0 && (
        <PhonePanelsSheet
          open={phoneSheetOpen}
          sandbox={sandbox}
          panel={panel}
          panelTitle={activePanelTitle}
          hasCustomInspector={hasCustomInspector}
          inspectorStages={inspectorStages}
          activeStage={stage}
          setStageHost={setStageHost}
          lastPanel={lastPanel}
          registeredPanels={registeredPanels}
          panelAvailable={panelAvailable}
          registry={registry}
          draft={draft}
          editorProps={editorProps}
          pending={pending}
          panelsButtonRef={panelsButtonRef}
          sheetBodyRef={phoneSheetBodyRef}
          onSelectPanel={(id) => {
            if (draft.pending.get() || !panelAvailable(id)) return;
            draft.finishEdit();
            setLastPanel(id);
            setPanel(id);
          }}
          onBack={() => {
            if (panel !== null && draft.pending.get()) return;
            draft.finishEdit();
            setPanel(null);
          }}
          onClose={() => {
            if (panel !== null && draft.pending.get()) return;
            draft.finishEdit();
            setPhoneSheetOpen(false);
            setPanel(null);
          }}
        />
      )}
      {visible && <ToastHost />}
    </StageInspectorHostProvider>
  );
  const { DraftScope } = registry;
  return DraftScope ? (
    <DraftScope draft={draft}>{workspace}</DraftScope>
  ) : (
    workspace
  );
}
