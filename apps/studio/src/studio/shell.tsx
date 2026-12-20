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
  updatePreferences,
  usePreference,
  useSyncMotionAttribute,
} from "../preferences";
import { useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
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
import { ConfirmDialog } from "../stage-kit/confirm-dialog";
import { ConnectionStrip } from "../stage-kit/connection-strip";
import { PreferencesMenu } from "../stage-kit/preferences-menu";
import { useWideToggleAvailable } from "../stage-kit/sticky-chrome";
import { useTourHost } from "../stage-kit/signals";
import { ToastHost } from "../stage-kit/toast";
import { WagerModeSwitcher } from "../stage-kit/wager-mode-switcher";
import { WAGER_MODES_UI_ENABLED } from "../model/wager-modes";
import { WorkflowHelp } from "./workflow-help";
import type { ShellAccountActions } from "./shell/account-menu";
import { DraftMenu } from "./shell/draft-menu";
import {
  UnsavedWorkWarning,
  useRegisteredIssueCount,
} from "./shell/draft-status";
import { DesktopTopBar, PlaytestHeader, StageHeader } from "./shell/header";
import {
  PhoneSectionStrip,
  PhoneStageBar,
  PhoneTopBar,
} from "./shell/phone-bars";
import { PhonePanelsSheet } from "./shell/phone-panels";
import { DesktopRail } from "./shell/rail";
import { LOCKED_STAGE_REASON, useStageState } from "./shell/stage-state";
import { useInspectorPanels, usePanels } from "./shell/use-panels";
import {
  closedPlaytest,
  usePlaytestSurface,
  usePlaytestSurfaceState,
} from "./shell/use-playtest-surface";
import type { StudioShellHandle } from "./shell/use-playtest-surface";
import { ViewSlot } from "./shell/view-slot";
import "./shell.css";

export {
  DraftHistorySlot,
  useDraftMenuLayout,
  useDraftMenuOpen,
  useReportDraftConflict,
} from "./shell/draft-menu";

export type { StudioShellHandle } from "./shell/use-playtest-surface";
export type { ShellAccountActions } from "./shell/account-menu";

const RAIL_COLLAPSED_KEY = "emotiona:studio-rail-collapsed";

function readRailCollapsed(): boolean {
  try {
    return localStorage.getItem(RAIL_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeRailCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(RAIL_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    // Blocked browser storage leaves the rail usable for this session.
  }
}

import type { AccountGameContext } from "./account-top-bar";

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
  onExit,
  exitLabel,
  exitButton,
  account,
  releaseVersion,
  savedHistory,
  saved = false,
  sandbox = false,
  protectedDraft,
  protectedSaved = false,
  alert = "",
  onDismissAlert,
  renderCovered,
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
  onExit?: () => void;
  exitLabel?: string;
  exitButton?: ReactNode;
  account?: ShellAccountActions;
  releaseVersion?: ReactNode;
  savedHistory?: ReactNode;
  saved?: boolean;
  sandbox?: boolean;
  protectedDraft?: StudioDraft<Draft> | undefined;
  protectedSaved?: boolean;
  alert?: string;
  onDismissAlert?: () => void;
  renderCovered?: (game: AccountGameContext) => ReactNode;
}) {
  const tourHost = useTourHost();
  const [visited, setVisited] = useState<readonly Stage[]>(() =>
    stage ? [stage] : [],
  );
  const history = useStudioValue(draft.history);
  const dirty = useStudioValue(draft.dirty);
  const pending = useStudioValue(draft.pending);
  const estimatesStale = useStudioValue(draft.estimatesStale);
  const pendingStage = pending ? draft.pendingEditor() : undefined;
  const gameButtonRef = useRef<HTMLButtonElement>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const stageButtons = useRef<Partial<Record<Stage, HTMLButtonElement | null>>>(
    {},
  );
  const [draftMenuOpen, setDraftMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [railCollapsedPref, setRailCollapsedPref] =
    useState<boolean>(readRailCollapsed);
  const railSlim = !sandbox && railCollapsedPref;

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

  const {
    stageMarks,
    stageMetas,
    currentSections,
    activeSectionId,
    activeSection,
    sectionLocked,
    redirectNotice,
    setRedirectNotice,
    clearRedirectNotice,
    summary,
  } = useStageState({
    draft,
    registry,
    stage,
    visited,
    available,
    sandbox,
  });

  // Publish sticky top bar and phone stage bar offsets so strip, focus & toasts stay clear.
  useLayoutEffect(() => {
    if (!visible) return;
    const root = document.documentElement;
    const topOffset = playtestOpen
      ? 48
      : phone
        ? currentSections
          ? 108
          : 52
        : 48;
    root.style.setProperty("--studio-preview-sticky-height", `${topOffset}px`);
    root.style.setProperty("scroll-padding-top", `${topOffset + 8}px`);
    if (phone && !playtestOpen) {
      root.style.setProperty(
        "--studio-dock-offset",
        "calc(64px + env(safe-area-inset-bottom, 0px))",
      );
      root.style.setProperty(
        "scroll-padding-bottom",
        "calc(64px + env(safe-area-inset-bottom, 0px) + 8px)",
      );
    }
    return () => {
      root.style.removeProperty("--studio-preview-sticky-height");
      root.style.removeProperty("scroll-padding-top");
      root.style.removeProperty("--studio-dock-offset");
      root.style.removeProperty("scroll-padding-bottom");
    };
  }, [currentSections, phone, playtestOpen, visible]);

  useEffect(() => {
    if (!sandbox || !visible || !tourHost) return;
    const topHeight = phone ? 52 + (currentSections ? 56 : 0) : 48;
    tourHost.setStickyHeight(topHeight);
  }, [currentSections, phone, sandbox, tourHost, visible]);

  const heading = useRef<HTMLHeadingElement>(null);
  const playtestBack = useRef<HTMLButtonElement>(null);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const panelButtons = useRef<Partial<Record<Panel, HTMLButtonElement | null>>>(
    {},
  );

  const openStage = useCallback(
    (next: Stage) => {
      if (!available.includes(next)) return;
      draft.finishEdit();
      setDraftMenuOpen(false);
      setAccountMenuOpen(false);
      setPhoneSheetOpen(false);
      setPreferencesOpen(false);
      setHelpOpen(false);
      playtestReturnScrollRef.current = null;
      setPlaytestState((previous) =>
        previous.open ? closedPlaytest : previous,
      );
      if (phone) setPanel(null);
      if (stageMarks[next] === "lock") {
        const nextSections = registry.editors[next]?.sections;
        if (nextSections?.defaultUnlockedId) {
          nextSections.select(draft, nextSections.defaultUnlockedId, {
            automatic: true,
          });
        }
        setRedirectNotice(LOCKED_STAGE_REASON);
      }
      onStage(next);
    },
    [
      available,
      draft,
      onStage,
      phone,
      registry.editors,
      setRedirectNotice,
      stageMarks,
    ],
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
      if (nextOpen) {
        setDraftMenuOpen(false);
        setAccountMenuOpen(false);
        setHelpOpen(false);
        if (phone && !draft.pending.get()) {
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

  const baseEditorProps: EditorProps<Draft> = {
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

  // Close menus/sheets when the workspace is covered (e.g. tour starting).
  useEffect(() => {
    if (visible || draft.pending.get()) return;
    setDraftMenuOpen(false);
    setAccountMenuOpen(false);
    setPreferencesOpen(false);
    setHelpOpen(false);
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

  const signOutReturnFocus = useRef<HTMLElement | null>(null);
  const requestSignOut = useCallback(
    (returnFocus?: HTMLElement | null) => {
      if (!account) return;
      draft.finishEdit();
      const guardedDraft = sandbox ? protectedDraft : draft;
      if (guardedDraft) {
        guardedDraft.finishEdit();
        if (guardedDraft.dirty.get() || guardedDraft.pending.get()) {
          signOutReturnFocus.current = returnFocus ?? null;
          setConfirmSignOut(true);
          return;
        }
      }
      account.onSignOut();
    },
    [account, draft, protectedDraft, sandbox],
  );

  const panelAvailable = (id: Panel) =>
    registry.panelCapabilities?.[id]?.every((capability) =>
      registry.capabilities.has(capability),
    ) ?? true;
  const registeredPanels = panelOrder.filter((id) => registry.panels[id]);
  const issueCount = useRegisteredIssueCount(
    registry,
    draft,
    panelAvailable("issues"),
  );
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
  const title = activeSection
    ? activeSection.label
    : stage === "game"
      ? "Game configuration"
      : stage
        ? stages[stage]
        : "Editors unavailable";
  const PlaytestView = registry.playtest;
  const playtestReturnStage = playtestState.returnStage ?? stage;
  const playtestReturnLabel = playtestReturnStage
    ? stages[playtestReturnStage]
    : "Studio";

  const saveLabel = sandbox
    ? "Tour sandbox"
    : conflictState.conflict
      ? "Save conflict"
      : dirty
        ? saved
          ? "Unsaved changes"
          : "Draft · not saved"
        : saved
          ? "Saved"
          : "Draft · not saved";
  const saveAttention = !sandbox && (conflictState.conflict || dirty || !saved);

  const toggleWideLayout = useCallback(() => {
    updatePreferences((current) => ({
      layoutWidth: current.layoutWidth === "wide" ? "centered" : "wide",
    }));
  }, []);

  const toggleRailSlim = useCallback(() => {
    setRailCollapsedPref((previous) => {
      const next = !previous;
      if (!sandbox) writeRailCollapsed(next);
      return next;
    });
  }, [sandbox]);

  const menuTriggerRef = phone ? moreButtonRef : gameButtonRef;

  const workspace = (
    <StageInspectorHostProvider store={inspectorHostStore}>
      <main
        className={`studio-preview studio-shell${phone ? " is-phone" : " is-desktop"}${!phone && railSlim ? " is-slim" : ""}`}
        data-stage={stage ?? undefined}
        data-workspace={playtestOpen ? "playtest" : undefined}
        data-wide={!playtestOpen && wideLayout ? "true" : undefined}
        inert={
          phone &&
          (phoneSheetOpen || draftMenuOpen || preferencesOpen || helpOpen)
        }
      >
        {playtestOpen ? (
          <div className="studio-preview-chrome-slot">
            <div className="studio-preview-chrome">
              <PlaytestHeader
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
              />
            </div>
          </div>
        ) : phone ? (
          <>
            <PhoneTopBar
              gameName={source.name}
              saveLabel={saveLabel}
              saveAttention={saveAttention}
              pending={pending}
              PlaytestView={PlaytestView}
              moreButtonRef={moreButtonRef}
              moreOpen={draftMenuOpen}
              onOpenPlaytest={openPlaytest}
              onToggleMore={() => {
                setPreferencesOpen(false);
                setHelpOpen(false);
                setDraftMenuOpen((open) => !open);
              }}
            />
            {currentSections && (
              <PhoneSectionStrip
                sections={currentSections}
                activeSectionId={activeSectionId}
                draft={draft}
                pending={pending}
                sectionLocked={sectionLocked}
                onSelectSection={(section) => {
                  clearRedirectNotice();
                  currentSections.select(draft, section.id);
                }}
                onLockedAttempt={() => setRedirectNotice(LOCKED_STAGE_REASON)}
              />
            )}
          </>
        ) : (
          <DesktopTopBar
            draft={draft}
            source={source}
            registry={registry}
            stage={stage}
            sandbox={sandbox}
            pending={pending}
            estimatesStale={estimatesStale}
            history={history}
            saveLabel={saveLabel}
            saveAttention={saveAttention}
            gameButtonRef={gameButtonRef}
            accountButtonRef={accountButtonRef}
            gameMenuOpen={draftMenuOpen}
            setGameMenuOpen={setDraftMenuOpen}
            accountMenuOpen={accountMenuOpen}
            setAccountMenuOpen={setAccountMenuOpen}
            setPreferencesOpen={setPreferencesOpen}
            registeredPanels={registeredPanels}
            panelButtons={panelButtons}
            panel={panel}
            panelAvailable={panelAvailable}
            setPanel={setPanel}
            setLastPanel={setLastPanel}
            PlaytestView={PlaytestView}
            openPlaytest={openPlaytest}
            account={account}
            releaseVersion={releaseVersion}
            onRequestSignOut={requestSignOut}
          />
        )}
        {visible && <ConnectionStrip />}

        <div
          className={`studio-shell-frame${playtestOpen ? " is-playtest" : ""}`}
        >
          {!phone && !playtestOpen && (
            <DesktopRail
              slim={railSlim}
              onToggleSlim={toggleRailSlim}
              stage={stage}
              available={available}
              registry={registry}
              draft={draft}
              pending={pending}
              playtestOpen={playtestOpen}
              stageMarks={stageMarks}
              stageMetas={stageMetas}
              stageButtons={stageButtons}
              currentSections={currentSections}
              activeSectionId={activeSectionId}
              sectionLocked={sectionLocked}
              summary={summary}
              onOpenStage={openStage}
              onSelectSection={(section) => {
                clearRedirectNotice();
                currentSections?.select(draft, section.id);
              }}
              onLockedAttempt={() => setRedirectNotice(LOCKED_STAGE_REASON)}
              onOpenPlaytest={openPlaytest}
            />
          )}

          <div className="studio-shell-main">
            {!playtestOpen && (
              <StageHeader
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
                  className="button button-secondary"
                  onClick={() => {
                    heading.current?.focus();
                    onDismissAlert?.();
                  }}
                >
                  Dismiss
                </button>
              </div>
            )}
            {!playtestOpen && redirectNotice && (
              <div className="studio-preview-notice studio-shell-locked-notice">
                <span
                  className="ui-status"
                  data-status="attention"
                  aria-hidden="true"
                />
                <p role="status">{redirectNotice}</p>
                <span className="studio-shell-sp" />
                <button
                  type="button"
                  className="button"
                  onClick={clearRedirectNotice}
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
                  className="button button-secondary"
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
                    Return to {stages[pendingStage]} to finish the unapplied
                    edit.
                  </p>
                ) : (
                  <>
                    <p role="status">
                      {stages[pendingStage]} is unavailable. Discard the
                      unapplied input to continue with the last valid draft.
                    </p>
                    <button
                      type="button"
                      className="button button-secondary"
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
                !playtestOpen && !phone && isNarrowInspector
                  ? "narrow"
                  : undefined
              }
            >
              <div ref={contentRef} className="studio-preview-content">
                {!playtestOpen && !stage && (
                  <p role="status">
                    No preview editor is currently available. This draft is
                    still open in this tab.
                  </p>
                )}
                {/* Keep visited editors' unapplied input through capability rollback and Playtest round-trips. */}
                {stageOrder.map((id) => {
                  const editor = registry.editors[id];
                  const View = editor?.View;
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
                              props={{
                                ...baseEditorProps,
                                ...(editor.sections
                                  ? { shellSections: true }
                                  : {}),
                              }}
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
                      <PanelView {...baseEditorProps} />
                    </div>
                  )}
                </aside>
              )}
            </div>
          </div>
        </div>

        {!sandbox && <UnsavedWorkWarning draft={draft} />}

        {phone && (
          <PhoneStageBar
            stage={stage}
            available={available}
            registry={registry}
            playtestOpen={playtestOpen}
            stageMarks={stageMarks}
            stageButtons={stageButtons}
            onOpenStage={openStage}
          />
        )}
      </main>

      <DraftMenu
        open={draftMenuOpen}
        phone={phone}
        sandbox={sandbox}
        gameName={source.name}
        saveLabel={saveLabel}
        saveAttention={saveAttention}
        draft={draft}
        saved={saved}
        dirty={dirty}
        pending={pending}
        conflict={conflictState.conflict}
        savedHistory={sandbox ? undefined : savedHistory}
        triggerRef={menuTriggerRef}
        wideToggleAvailable={wideToggleAvailable}
        wideLayout={wideLayout}
        onToggleWideLayout={toggleWideLayout}
        onOpenPreferences={() => handlePreferencesOpenChange(true)}
        hasHelp={Boolean(stage && registry.contextualHelp)}
        onOpenHelp={() => {
          setPreferencesOpen(false);
          setHelpOpen(true);
        }}
        hasPanels={registeredPanels.length > 0}
        issueCount={issueCount}
        onOpenPanels={() => {
          if (draft.pending.get()) return;
          draft.finishEdit();
          setPreferencesOpen(false);
          setHelpOpen(false);
          setPanel(null);
          setPhoneSheetOpen(true);
        }}
        onExit={onExit}
        exitLabel={exitLabel}
        exitButton={exitButton}
        account={account}
        releaseVersion={releaseVersion}
        onRequestSignOut={account ? requestSignOut : undefined}
        reportConflict={reportConflict}
        onClose={() => setDraftMenuOpen(false)}
      />

      {!playtestOpen && (
        <PreferencesMenu
          phone={phone}
          sandbox={sandbox}
          wideToggleAvailable={wideToggleAvailable}
          open={preferencesOpen}
          onOpenChange={handlePreferencesOpenChange}
          hideTrigger
          returnFocusRef={menuTriggerRef}
        />
      )}

      {phone && !playtestOpen && stage && registry.contextualHelp && (
        <WorkflowHelp
          stage={stage}
          phone
          open={helpOpen}
          onOpenChange={setHelpOpen}
          hideTrigger
          returnFocusRef={moreButtonRef}
          pendingBlocked={!sandbox && pending}
        />
      )}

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
          editorProps={baseEditorProps}
          pending={pending}
          panelsButtonRef={moreButtonRef}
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
      {account && (
        <ConfirmDialog
          open={confirmSignOut}
          title={
            (sandbox ? protectedSaved : saved)
              ? "Discard unsaved changes?"
              : "Discard session-only changes?"
          }
          description="Signing out clears unsaved changes in this tab."
          confirmLabel="Discard and sign out"
          confirmTone="danger"
          onCancel={() => setConfirmSignOut(false)}
          onConfirm={() => {
            setConfirmSignOut(false);
            account.onSignOut();
          }}
          onCloseAutoFocus={(event) => {
            const target =
              signOutReturnFocus.current ??
              (phone ? moreButtonRef.current : accountButtonRef.current);
            signOutReturnFocus.current = null;
            if (target?.isConnected && !target.closest("[hidden], [inert]")) {
              event.preventDefault();
              target.focus({ preventScroll: true });
            }
          }}
        />
      )}
      {visible && <ToastHost />}
      {renderCovered?.({
        name: source.name,
        saveLabel,
        saveAttention,
        stage,
        onRequestSignOut: requestSignOut,
      })}
    </StageInspectorHostProvider>
  );
  const { DraftScope } = registry;
  return DraftScope ? (
    <DraftScope draft={draft}>{workspace}</DraftScope>
  ) : (
    workspace
  );
}
