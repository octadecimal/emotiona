import * as Dialog from "@radix-ui/react-dialog";
import {
  Activity,
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode, RefObject } from "react";
import { Brand } from "../brand";
import { useGenerationSelection } from "../generation/selection";
import { useStudioValue } from "./draft";
import type { StudioDraft, StudioSelection } from "./draft";
import { BackIcon, CloseIcon, PanelIcon, PanelsIcon, StageIcon } from "./icons";
import { panelOrder, panels, stageOrder, stages } from "./registry";
import type {
  EditorProps,
  Panel,
  Stage,
  StudioRegistry,
  StudioSource,
} from "./registry";
import { usePhoneLayout, useStickyChrome } from "./sticky-chrome";
import { WorkflowHelp } from "./workflow-help";
import "./shell.css";

function DraftHistory<Draft>({ draft }: { draft: StudioDraft<Draft> }) {
  const history = useStudioValue(draft.history);
  const pending = useStudioValue(draft.pending);
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="studio-preview-history">
      <div
        className="studio-preview-actions studio-preview-ghost"
        aria-label="Draft history"
      >
        <button
          type="button"
          onClick={draft.undo}
          disabled={pending || history.position === 0}
        >
          Undo
        </button>
        <button
          type="button"
          onClick={draft.redo}
          disabled={pending || history.position + 1 === history.labels.length}
        >
          Redo
        </button>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls="studio-draft-history"
          onClick={() => setExpanded(!expanded)}
        >
          History
        </button>
      </div>
      <ol
        id="studio-draft-history"
        aria-label="Draft revisions"
        hidden={!expanded}
      >
        {history.labels.map((label, index) => (
          <li
            key={index}
            aria-current={index === history.position ? "step" : undefined}
          >
            {label}
            {index > history.position ? " (undone)" : ""}
          </li>
        ))}
      </ol>
    </div>
  );
}

function DraftStatus<Draft>({
  draft,
  saved,
}: {
  draft: StudioDraft<Draft>;
  saved: boolean;
}) {
  const stale = useStudioValue(draft.estimatesStale);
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
  const saveStatus = dirty
    ? "Unsaved changes"
    : saved && (pending ? "Applied changes saved" : "All changes saved");
  return (
    <footer className="studio-preview-status">
      <span>{saved ? "Saved game" : "Session-only draft"}</span>
      <div className="studio-preview-actions" role="status">
        {saveStatus && <span>{saveStatus}</span>}
        {stale && <span>Estimates stale</span>}
        {pending && <span>Unapplied inspector changes</span>}
      </div>
    </footer>
  );
}

function SelectedRun() {
  const selection = useGenerationSelection();
  if (!selection?.report || !selection.current) return null;
  return <p>Selected run {selection.current.id.slice(0, 8)}</p>;
}

function ModeSelector<Draft>({
  draft,
  modes,
}: {
  draft: StudioDraft<Draft>;
  modes: readonly { id: string; label: string }[];
}) {
  const mode = useStudioValue(draft.mode);
  if (modes.length === 0) return null;
  return (
    <label className="studio-preview-mode">
      <span className="studio-preview-sr-only">Game mode</span>
      <select
        value={mode}
        onChange={(event) => draft.setMode(event.currentTarget.value)}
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
  panel,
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
  panel: Panel | null;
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
                {panel ? panels[panel] : "Panels"}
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
              {PanelView && panelAvailable(panel) ? null : (
                <p>{panels[panel]} is unavailable in this preview.</p>
              )}
              {PanelView && (
                <div
                  hidden={!panelAvailable(panel)}
                  inert={!panelAvailable(panel)}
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

export function StudioShell<Draft>({
  available,
  draft,
  registry,
  source,
  modes,
  stage,
  visible,
  onStage,
  exitButton,
  releaseVersion,
  savedHistory,
  saved = false,
}: {
  available: readonly Stage[];
  draft: StudioDraft<Draft>;
  registry: StudioRegistry<Draft>;
  source: StudioSource;
  modes: readonly { id: string; label: string }[];
  stage: Stage | undefined;
  visible: boolean;
  onStage: (stage: Stage) => void;
  exitButton: ReactNode;
  releaseVersion?: ReactNode;
  savedHistory?: ReactNode;
  saved?: boolean;
}) {
  const [visited, setVisited] = useState<readonly Stage[]>(() =>
    stage ? [stage] : [],
  );
  const pending = useStudioValue(draft.pending);
  const pendingStage = pending ? draft.pendingEditor() : undefined;
  const pendingStageFocus = useRef<Stage | null>(null);
  const pendingSourceRef = useRef<"panel" | "stage" | "unknown" | null>(null);
  const panelRef = useRef<Panel | null>(null);
  const phoneSheetOpenRef = useRef(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const desktopPanelRef = useRef<HTMLElement>(null);
  const phoneSheetBodyRef = useRef<HTMLDivElement>(null);
  const stageButtons = useRef<Partial<Record<Stage, HTMLButtonElement | null>>>(
    {},
  );
  const [phoneSheetOpen, setPhoneSheetOpen] = useState(false);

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
  const sticky = useStickyChrome(visible, stage, phone);
  const heading = useRef<HTMLHeadingElement>(null);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const panelsButtonRef = useRef<HTMLButtonElement>(null);
  const panelButtons = useRef<Partial<Record<Panel, HTMLButtonElement | null>>>(
    {},
  );

  const openStage = useCallback(
    (next: Stage) => {
      if (!available.includes(next)) return;
      draft.finishEdit();
      setPhoneSheetOpen(false);
      if (phone) setPanel(null);
      onStage(next);
    },
    [available, draft, onStage, phone],
  );
  const inspect = useCallback(
    (selected: StudioSelection) => {
      if (draft.pending.get()) return;
      draft.select(selected);
      setLastPanel("inspector");
      setPanel("inspector");
      if (phone) setPhoneSheetOpen(true);
    },
    [draft, phone],
  );
  const editorProps: EditorProps<Draft> = {
    draft,
    stage,
    available,
    inspect,
    openStage,
  };

  useLayoutEffect(() => {
    if (!visible) return;
    draft.finishEdit();
    heading.current?.focus();
  }, [draft, stage, visible]);

  useLayoutEffect(() => {
    const stageToFocus = pendingStageFocus.current;
    if (!stageToFocus) return;
    pendingStageFocus.current = null;
    stageButtons.current[stageToFocus]?.focus();
  }, [phone]);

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
  const title =
    stage === "game"
      ? "Game configuration"
      : stage
        ? stages[stage]
        : "Editors unavailable";

  return (
    <>
      <main className="studio-preview" inert={phone && phoneSheetOpen}>
        <div className="studio-preview-chrome-slot" ref={sticky.slot}>
          <div
            className="studio-preview-chrome"
            ref={sticky.chrome}
            data-condensed={sticky.condensed}
          >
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
                        aria-current={stage === id ? "page" : undefined}
                        disabled={!ready}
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
                </div>
              )}
              <div className="studio-preview-actions studio-preview-ghost studio-preview-tools">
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
                      setPanel(null);
                      setPhoneSheetOpen(true);
                    }}
                  />
                )}
                {releaseVersion}
                {stage && registry.contextualHelp && (
                  <WorkflowHelp stage={stage} />
                )}
                {exitButton}
              </div>
            </header>
          </div>
        </div>
        <div className="studio-preview-hero">
          <BannerArt />
          <div>
            <p>{source.name}</p>
            <h1 ref={heading} tabIndex={-1}>
              {title}
            </h1>
            {registry.contextualHelp && <SelectedRun />}
          </div>
          {stage === "game" && <ModeSelector draft={draft} modes={modes} />}
        </div>
        <div className="studio-preview-toolbar">
          <DraftHistory draft={draft} />
          {savedHistory}
        </div>
        {pendingStage && pendingStage !== stage && (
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
          data-panel-open={!phone && panel !== null}
        >
          <div ref={contentRef} className="studio-preview-content">
            {!stage && (
              <p role="status">
                No preview editor is currently available. This draft is still
                open in this tab.
              </p>
            )}
            {/* Keep visited editors' unapplied input through capability rollback. */}
            {stageOrder.map((id) => {
              const View = registry.editors[id]?.View;
              return (
                View &&
                (id === stage || visited.includes(id)) && (
                  <Activity key={id} mode={id === stage ? "visible" : "hidden"}>
                    <section aria-label={stages[id]}>
                      <View {...editorProps} />
                    </section>
                  </Activity>
                )
              );
            })}
            {registry.contextualHelp &&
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
          {!phone && panel && (
            <aside
              ref={desktopPanelRef}
              id="studio-utility-panel"
              aria-label={panels[panel]}
              className="studio-preview-card studio-preview-panel"
              onKeyDown={(event) => {
                if (event.key === "Escape" && !event.defaultPrevented)
                  closePanel();
              }}
            >
              <div className="studio-preview-panel-header">
                <h2 ref={panelHeading} tabIndex={-1}>
                  {panels[panel]}
                </h2>
                <button
                  type="button"
                  aria-label={`Close ${panels[panel]}`}
                  disabled={pending}
                  onClick={closePanel}
                >
                  ×
                </button>
              </div>
              {PanelView && panelAvailable(panel) ? null : (
                <p>{panels[panel]} is unavailable in this preview.</p>
              )}
              {PanelView && (
                <div
                  hidden={!panelAvailable(panel)}
                  inert={!panelAvailable(panel)}
                >
                  <PanelView {...editorProps} />
                </div>
              )}
            </aside>
          )}
        </div>
        <DraftStatus draft={draft} saved={saved} />
        {phone && (
          <nav
            ref={sticky.toolbar}
            className="studio-preview-bottom-toolbar"
            aria-label="Studio stages"
            data-hidden={sticky.toolbarHidden}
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
                  aria-current={stage === id ? "page" : undefined}
                  disabled={!ready}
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
      {phone && registeredPanels.length > 0 && (
        <PhonePanelsSheet
          open={phoneSheetOpen}
          panel={panel}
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
    </>
  );
}
