// These come before the shell's styles, which win over them at equal specificity.
import "../stage-kit/theme-kit.css";
import "../stage-kit/mode-inheritance-bar.css";
import "../editor/paytable.css";
import {
  Activity,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode, Ref } from "react";
import {
  acquirePreferencesSandbox,
  usePreference,
  useSyncMotionAttribute,
} from "../preferences";
import { useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import { StageIcon } from "../stage-kit/icons";
import {
  StageInspectorHostProvider,
  StageInspectorPortalHosts,
  StageInspectorScopeProvider,
} from "../stage-kit/inspector-slot";
import { panelOrder, panels, stageOrder, stages } from "../model/registry";
import type {
  EditorProps,
  Panel,
  Stage,
  StudioRegistry,
  StudioSource,
} from "../model/registry";
import {
  useStickyChrome,
  useWideToggleAvailable,
} from "../stage-kit/sticky-chrome";
import { ConnectionStrip } from "../stage-kit/connection-strip";
import { useTourHost } from "../stage-kit/signals";
import { ToastHost } from "../stage-kit/toast";
import { WagerModeSwitcher } from "../stage-kit/wager-mode-switcher";
import { WAGER_MODES_UI_ENABLED } from "../model/wager-modes";
import { DraftMenu } from "./shell/draft-menu";
import { DraftStatus, UnsavedWorkWarning } from "./shell/draft-status";
import { StudioHeader, StudioHero } from "./shell/header";
import { PhonePanelsSheet } from "./shell/phone-panels";
import { useInspectorPanels, usePanels } from "./shell/use-panels";
import {
  closedPlaytest,
  usePlaytestSurface,
  usePlaytestSurfaceState,
} from "./shell/use-playtest-surface";
import type { StudioShellHandle } from "./shell/use-playtest-surface";
import { preloadOnIntent, ViewSlot } from "./shell/view-slot";
import "./shell.css";

export {
  DraftHistorySlot,
  useDraftMenuOpen,
  useReportDraftConflict,
} from "./shell/draft-menu";

export type { StudioShellHandle } from "./shell/use-playtest-surface";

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
  const draftButtonRef = useRef<HTMLButtonElement>(null);
  const stageButtons = useRef<Partial<Record<Stage, HTMLButtonElement | null>>>(
    {},
  );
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
  const {
    playtestState,
    setPlaytestState,
    playtestOpen,
    playtestReturnScrollRef,
    wasPlaytestOpenRef,
  } = usePlaytestSurfaceState(registry);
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

  const {
    phone,
    panel,
    setPanel,
    lastPanel,
    setLastPanel,
    phoneSheetOpen,
    setPhoneSheetOpen,
    pendingStageFocus,
    contentRef,
    desktopPanelRef,
    phoneSheetBodyRef,
  } = usePanels({
    draft,
    registry,
    stage,
    pending,
    setDraftMenuOpen,
    setPreferencesOpen,
  });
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
  const { openPlaytest, closePlaytest } = usePlaytestSurface({
    ref,
    draft,
    registry,
    stage,
    onOpenPlaytest,
    setDraftMenuOpen,
    setPreferencesOpen,
    setPhoneSheetOpen,
    playtestState,
    setPlaytestState,
    playtestReturnScrollRef,
  });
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
  const {
    openInspector,
    closeInspector,
    inspect,
    inspectorHostStore,
    metadataByStage,
    setStageHost,
  } = useInspectorPanels({
    draft,
    phone,
    panel,
    setPanel,
    setLastPanel,
    setPhoneSheetOpen,
    setDraftMenuOpen,
    setPreferencesOpen,
  });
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
            <StudioHeader
              playtestOpen={playtestOpen}
              draft={draft}
              source={source}
              phone={phone}
              available={available}
              registry={registry}
              openStage={openStage}
              sandbox={sandbox}
              wideToggleAvailable={wideToggleAvailable}
              preferencesOpen={preferencesOpen}
              handlePreferencesOpenChange={handlePreferencesOpenChange}
              playtestBack={playtestBack}
              closePlaytest={closePlaytest}
              playtestReturnLabel={playtestReturnLabel}
              stage={stage}
              navRef={sticky.nav}
              stageButtons={stageButtons}
              pending={pending}
              history={history}
              draftButtonRef={draftButtonRef}
              draftMenuOpen={draftMenuOpen}
              setPreferencesOpen={setPreferencesOpen}
              setDraftMenuOpen={setDraftMenuOpen}
              dirty={dirty}
              conflict={conflictState.conflict}
              saved={saved}
              registeredPanels={registeredPanels}
              panelButtons={panelButtons}
              panel={panel}
              panelAvailable={panelAvailable}
              setPanel={setPanel}
              setLastPanel={setLastPanel}
              wideLayout={wideLayout}
              PlaytestView={PlaytestView}
              openPlaytest={openPlaytest}
              panelsButtonRef={panelsButtonRef}
              phoneSheetOpen={phoneSheetOpen}
              setPhoneSheetOpen={setPhoneSheetOpen}
              releaseVersion={releaseVersion}
              exitButton={exitButton}
            />
          </div>
        </div>
        {visible && <ConnectionStrip />}
        {!playtestOpen && (
          <StudioHero
            draft={draft}
            registry={registry}
            source={source}
            sandbox={sandbox}
            heading={heading}
            title={title}
            stage={stage}
            modes={modes}
          />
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
