import * as AlertDialog from "@radix-ui/react-alert-dialog";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ComponentType, ReactNode } from "react";
import { Brand } from "../brand";
import { clearMemoryGenerationState } from "../generation/live-state";
import { GenerationSelectionProvider } from "../generation/selection";
import { useSyncMotionAttribute } from "../preferences";
import { FeatureShowcaseHero } from "../showcase/feature-showcase";
import { clearShowcaseHandoff, peekShowcaseHandoff } from "../showcase/handoff";
import type { ShowcasePlaybackSnapshot } from "../showcase/handoff";
import { TourController } from "../tour-v1/controller";
import { cancelAllTourEphemeralJobs } from "../tour-v1/ephemeral-jobs";
import { TourHostContext } from "../tour-v1/signals";
import type { TourHostContextValue, TourLaunchId } from "../tour-v1/signals";
import { createStudioDraft } from "./draft";
import type { StudioDraft, StudioSelection } from "./draft";
import { LiveTourIcon, ReturnIcon, StrokeIcon } from "./icons";
import { availableStages, landingStage, readStage } from "./registry";
import type { Stage, StudioRegistry, StudioSource } from "./registry";
import { StudioShell } from "./shell";
import type { StudioShellHandle } from "./shell";

const routeKey = "studio-preview";
const historyKey = "emotionaStudioPreviewDraft";
const PreviewEntry = createContext<ReactNode>(null);
const PreviewActivity = createContext({ active: false, legacyVisible: true });
const PreviewViewer = createContext("");
const StudioSavedGameId = createContext<string | undefined>(undefined);

export function StudioPreviewEntry() {
  return useContext(PreviewEntry);
}

export function useStudioPreviewActivity() {
  return useContext(PreviewActivity);
}

export function useStudioPreviewViewer() {
  return useContext(PreviewViewer);
}

export function useStudioSavedGameId() {
  return useContext(StudioSavedGameId);
}

export function StudioSavedGameIdProvider({
  gameId,
  children,
}: {
  gameId: string | undefined;
  children: ReactNode;
}) {
  return (
    <StudioSavedGameId.Provider value={gameId}>
      {children}
    </StudioSavedGameId.Provider>
  );
}

export function StudioPreviewViewerProvider({
  viewer,
  children,
}: {
  viewer: string;
  children: ReactNode;
}) {
  return (
    <PreviewViewer.Provider value={viewer}>{children}</PreviewViewer.Provider>
  );
}

interface OpenDraft<Draft> {
  id: string;
  source: StudioSource;
  draft: StudioDraft<Draft>;
  requested: Stage;
  saved?: SavedDraft<Draft>;
}

interface ActiveTour<Draft> {
  readonly id: string;
  readonly launchId: TourLaunchId | null;
  readonly opened: OpenDraft<Draft>;
  readonly priorSurface: "chooser" | "draft";
  readonly priorScrollY: number;
  readonly priorFocus: HTMLElement | null;
}

export interface SavedDraft<Draft> {
  id: string;
  title: string;
  version: number;
  value: Draft;
}

export interface ArchivedDraftInfo {
  readonly gameId: string;
  readonly title: string;
  readonly archivedAt: number;
  readonly hasStudioDraft: boolean;
}

export interface PreviewPersistence<Draft> {
  load: (id: string, signal: AbortSignal) => Promise<SavedDraft<Draft>>;
  accessDenied: (error: unknown) => boolean;
  archived?: (error: unknown) => ArchivedDraftInfo | null;
  Chooser: ComponentType<{
    open: (saved: SavedDraft<Draft>) => void;
    archivedDeepLink?: ArchivedDraftInfo | null;
    onClearArchivedDeepLink?: () => void;
  }>;
  History: ComponentType<PreviewHistoryProps<Draft>>;
}

export interface PreviewHistoryProps<Draft> {
  draft: StudioDraft<Draft>;
  saved: SavedDraft<Draft> | undefined;
  name: string;
  attach: (saved: SavedDraft<Draft>) => void;
  open: (saved: SavedDraft<Draft>) => void;
  close: () => void;
}

const savedKey = "studio-draft";

function openDraft<Draft>(
  registry: StudioRegistry<Draft>,
  source: StudioSource,
  requested: Stage,
): OpenDraft<Draft> {
  const initial = registry.decode(source.input());
  const modes = registry.modes(initial);
  return {
    id: crypto.randomUUID(),
    source,
    draft: createStudioDraft(initial, registry.decode, modes[0]?.id ?? ""),
    requested,
  };
}

function preference(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function remember(key: string, value: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // Blocked browser storage leaves the preview usable in the current page.
  }
}

function savedPosition(key: string, value?: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRoute(
  stage?: Stage,
  draftId?: string,
  method: "pushState" | "replaceState" = "replaceState",
  pathname?: string,
) {
  const url = new URL(window.location.href);
  if (pathname) url.pathname = pathname;
  const current: unknown = window.history.state;
  const state = typeof current === "object" && current ? current : {};
  const previousId = historyKey in state ? state[historyKey] : undefined;
  if (stage) url.searchParams.set(routeKey, stage);
  else url.searchParams.delete(routeKey);
  const next = { ...state, [historyKey]: draftId };
  if (
    method === "pushState" ||
    url.href !== window.location.href ||
    previousId !== draftId
  )
    window.history[method](next, "", url);
}

export function StudioPreviewHost<Draft>({
  registry,
  viewer,
  entryPath = "/",
  directEntry = true,
  directPath,
  legacyHref,
  chooserAccount,
  releaseVersion,
  renderReleaseUpdate,
  persistence,
  children,
}: {
  registry: StudioRegistry<Draft>;
  viewer: string;
  entryPath?: string;
  directEntry?: boolean;
  directPath?: string;
  legacyHref?: string;
  chooserAccount?: ReactNode;
  releaseVersion?: ReactNode;
  renderReleaseUpdate?: (safe: boolean) => ReactNode;
  persistence?: PreviewPersistence<Draft>;
  children: ReactNode;
}) {
  useSyncMotionAttribute();
  const key = `emotiona:studio-preview:${viewer}`;
  const sourceKey = `${key}:source`;
  const optedInKey = `${key}:active`;
  const available = availableStages(registry);
  const canEnter = available.length > 0 && registry.sources.length > 0;
  const stageKey = (source: StudioSource) => `${key}:stage:${source.id}`;
  const [opened, setOpened] = useState<OpenDraft<Draft> | null>(() => {
    const search = new URLSearchParams(window.location.search);
    if (
      !canEnter ||
      window.location.pathname !== entryPath ||
      !search.has(routeKey) ||
      (!directEntry && preference(optedInKey) !== "1")
    )
      return null;
    if (persistence && search.has(savedKey)) return null;
    const source = registry.sources.find(
      ({ id }) => id === preference(sourceKey),
    );
    if (!source) return null;
    const requested = landingStage(
      available,
      source.kind,
      readStage(search.get(routeKey)),
      readStage(preference(stageKey(source))),
    );
    if (!requested) return null;
    try {
      return openDraft(registry, source, requested);
    } catch {
      // A retired or invalid starter cannot resume.
      return null;
    }
  });
  const [surface, setSurface] = useState<
    "legacy" | "chooser" | "draft" | "tour"
  >(
    opened
      ? "draft"
      : directEntry && canEnter
        ? "chooser"
        : persistence &&
            preference(optedInKey) === "1" &&
            window.location.pathname === entryPath &&
            new URLSearchParams(window.location.search).has(savedKey)
          ? "chooser"
          : "legacy",
  );
  const [activeTour, setActiveTour] = useState<ActiveTour<Draft> | null>(null);
  const [sheetDock, setSheetDock] = useState<HTMLElement | null>(null);
  const [stickyHeight, setStickyHeight] = useState(0);
  const [pinToolbar, setPinToolbar] = useState(false);
  const sandboxRootRef = useRef<HTMLDivElement>(null);
  const tourShellRef = useRef<StudioShellHandle>(null);
  const pendingRestoreRef = useRef<{
    readonly scrollY: number;
    readonly focus: HTMLElement | null;
  } | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const [archivedLink, setArchivedLink] = useState<ArchivedDraftInfo | null>(
    null,
  );
  const [leavingForLegacy, setLeavingForLegacy] = useState(false);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const entryButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const exitButton = useRef<HTMLButtonElement>(null);
  const choiceHeading = useRef<HTMLHeadingElement>(null);
  const initialHandoffRef = useRef<ShowcasePlaybackSnapshot | null | undefined>(
    undefined,
  );
  if (initialHandoffRef.current === undefined) {
    initialHandoffRef.current =
      surface === "chooser" ? peekShowcaseHandoff() : null;
  }
  const showcaseSnapshotRef = useRef<ShowcasePlaybackSnapshot | null>(
    initialHandoffRef.current,
  );
  const [handoffEntrance, setHandoffEntrance] = useState(
    () => initialHandoffRef.current !== null,
  );

  useLayoutEffect(() => {
    clearShowcaseHandoff();
  }, []);

  useEffect(() => {
    if (surface !== "chooser" && handoffEntrance) {
      setHandoffEntrance(false);
    }
  }, [surface, handoffEntrance]);

  const handleShowcaseSnapshotChange = useCallback(
    (next: ShowcasePlaybackSnapshot) => {
      showcaseSnapshotRef.current = next;
    },
    [],
  );
  const stage = opened
    ? landingStage(available, opened.source.kind, opened.requested)
    : undefined;
  const draftId = opened?.id;
  const lastStageKey = opened && stageKey(opened.source);
  const savedId = opened?.saved?.id;
  useEffect(() => {
    if (leavingForLegacy && legacyHref) window.location.assign(legacyHref);
  }, [leavingForLegacy, legacyHref]);

  function routeSaved(id: string | undefined) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set(savedKey, id);
    else url.searchParams.delete(savedKey);
    window.history.replaceState(window.history.state, "", url);
  }

  function openSaved(saved: SavedDraft<Draft>, requestedStage?: Stage) {
    const source: StudioSource = {
      id: saved.id,
      name: saved.title,
      label: saved.title,
      kind: "custom",
      input: () => saved.value,
    };
    const requested = landingStage(
      available,
      source.kind,
      requestedStage,
      readStage(savedPosition(stageKey(source))),
    );
    if (!requested) return;
    const next = openDraft(registry, source, requested);
    const stored = savedPosition(`${key}:selection:${saved.id}`);
    if (stored) {
      const [kind, id] = stored.split("\n");
      if (kind && id) next.draft.select({ kind, id });
    }
    remember(optedInKey, "1");
    routeSaved(saved.id);
    writeRoute(requested, next.id);
    setOpened({ ...next, saved });
    setSourceError("");
    setArchivedLink(null);
    setSurface("draft");
  }

  const restoreSaved = useEffectEvent(openSaved);
  useEffect(() => {
    if (
      !persistence ||
      surface !== "chooser" ||
      (!directEntry && preference(optedInKey) !== "1") ||
      window.location.pathname !== entryPath
    )
      return;
    const search = new URLSearchParams(window.location.search);
    const id = search.get(savedKey);
    const requested = readStage(search.get(routeKey));
    if (!id) return;
    const abort = new AbortController();
    setLoadingSaved(true);
    void persistence.load(id, abort.signal).then(
      (saved) => {
        if (!abort.signal.aborted) {
          setLoadingSaved(false);
          restoreSaved(saved, requested);
        }
      },
      (error: unknown) => {
        if (abort.signal.aborted) return;
        setLoadingSaved(false);
        const archived = persistence.archived?.(error) ?? null;
        if (archived) {
          setArchivedLink(archived);
          setSourceError("");
          return;
        }
        if (persistence.accessDenied(error)) {
          routeSaved(undefined);
          writeRoute();
          setArchivedLink(null);
          setSourceError(
            "This Lines draft is unavailable for the current account.",
          );
          return;
        }
        setArchivedLink(null);
        setSourceError(
          error instanceof Error
            ? error.message
            : "This Lines draft could not be opened.",
        );
      },
    );
    return () => {
      abort.abort();
      setLoadingSaved(false);
    };
  }, [persistence, entryPath, directEntry, optedInKey, surface]);

  useEffect(() => {
    if (!savedId || !opened) return;
    const selection = opened.draft.selection;
    function store(value: StudioSelection | null) {
      savedPosition(
        `${key}:selection:${savedId}`,
        value ? `${value.kind}\n${value.id}` : null,
      );
    }
    store(selection.get());
    return selection.subscribe(() => store(selection.get()));
  }, [opened, key, savedId]);

  useLayoutEffect(() => {
    const restore = pendingRestoreRef.current;
    if (restore && surface !== "tour") {
      pendingRestoreRef.current = null;
      window.scrollTo(0, restore.scrollY);
      if (restore.focus?.isConnected) {
        restore.focus.focus({ preventScroll: true });
      }
      return;
    }
    if (surface === "draft" && window.scrollY > 0) window.scrollTo(0, 0);
    if (surface === "chooser") choiceHeading.current?.focus();
    if (surface === "legacy" && returnFocus.current) {
      returnFocus.current = false;
      entryButton.current?.focus();
    }
  }, [surface]);

  useLayoutEffect(() => {
    if (surface !== "draft" || !stage || !opened || !lastStageKey) return;
    remember(lastStageKey, stage);
    if (opened.saved) savedPosition(lastStageKey, stage);
    writeRoute(stage, opened.id);
  }, [surface, stage, opened, lastStageKey]);

  const endTour = useCallback(() => {
    void cancelAllTourEphemeralJobs();
    clearMemoryGenerationState(viewer);
    setSheetDock(null);
    setPinToolbar(false);
    setActiveTour((current) => {
      if (!current) return null;
      pendingRestoreRef.current = {
        scrollY: current.priorScrollY,
        focus: current.priorFocus,
      };
      setSurface(current.priorSurface);
      return null;
    });
  }, [viewer]);

  const keepTourSandbox = useCallback(() => {
    setSheetDock(null);
    setPinToolbar(false);
    setActiveTour((current) =>
      current ? { ...current, launchId: null } : null,
    );
  }, []);

  const returnToWelcomeFromTour = useCallback(() => {
    void cancelAllTourEphemeralJobs();
    clearMemoryGenerationState(viewer);
    setSheetDock(null);
    setPinToolbar(false);
    setActiveTour((current) => {
      if (!current) return null;
      if (current.priorSurface === "draft" && opened) {
        if (opened.draft.dirty.get() || opened.draft.pending.get()) {
          pendingRestoreRef.current = {
            scrollY: current.priorScrollY,
            focus: current.priorFocus,
          };
          setSurface("draft");
          setConfirmExit(true);
          return null;
        }
        remember(optedInKey, null);
        writeRoute();
        routeSaved(undefined);
        setConfirmExit(false);
        setSourceError("");
        setOpened(null);
        setSurface(directEntry ? "chooser" : "legacy");
        returnFocus.current = true;
        return null;
      }
      pendingRestoreRef.current = {
        scrollY: current.priorScrollY,
        focus: current.priorFocus,
      };
      setSurface(current.priorSurface);
      return null;
    });
  }, [directEntry, opened, optedInKey, viewer]);

  const startTour = useCallback(
    (launchId: TourLaunchId) => {
      const tourSource = registry.tourSource;
      if (!tourSource || available.length === 0) return;
      if (surface === "draft" && opened?.draft.pending.get()) {
        setSourceError(
          "Apply or discard your pending inspector edit before starting a tour.",
        );
        return;
      }
      // The live tour opens on Export, where its first step shows Playtest.
      const requested = landingStage(
        available,
        tourSource.kind,
        launchId === "quick" ? "export" : "game",
      );
      if (!requested) return;
      if (surface === "tour" && activeTour) {
        if (launchId === "full" || launchId === "quick") {
          void cancelAllTourEphemeralJobs();
          clearMemoryGenerationState(viewer);
          setSheetDock(null);
          setPinToolbar(false);
          const fresh = openDraft(registry, tourSource, requested);
          setActiveTour({
            ...activeTour,
            id: crypto.randomUUID(),
            launchId,
            opened: fresh,
          });
          return;
        }
        setActiveTour({ ...activeTour, launchId });
        return;
      }
      try {
        clearMemoryGenerationState(viewer);
        const sandboxDraft = openDraft(registry, tourSource, requested);
        const priorSurface: "chooser" | "draft" =
          surface === "draft" ? "draft" : "chooser";
        const priorFocus =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        setSourceError("");
        setSheetDock(null);
        setPinToolbar(false);
        setActiveTour({
          id: crypto.randomUUID(),
          launchId,
          opened: sandboxDraft,
          priorSurface,
          priorScrollY: window.scrollY,
          priorFocus,
        });
        setSurface("tour");
      } catch {
        setSourceError("The guided tour sandbox could not be initialized.");
      }
    },
    [activeTour, available, opened, registry, surface, viewer],
  );

  const onPopState = useEffectEvent((event: PopStateEvent) => {
    if (surface === "tour") {
      endTour();
      return;
    }
    const url = new URL(window.location.href);
    const historyState: unknown = event.state;
    const historyDraftId =
      typeof historyState === "object" &&
      historyState &&
      historyKey in historyState
        ? historyState[historyKey]
        : undefined;
    const requested = readStage(url.searchParams.get(routeKey));
    setConfirmExit(false);
    opened?.draft.finishEdit();
    if (opened && requested && historyDraftId === opened.id) {
      setOpened({ ...opened, requested });
      setSurface("draft");
      return;
    }
    if (
      historyDraftId ||
      (url.pathname === entryPath && url.searchParams.has(routeKey))
    )
      writeRoute();
    if (surface !== "legacy") {
      returnFocus.current = true;
      setSurface(directEntry ? "chooser" : "legacy");
    }
  });

  useEffect(() => {
    if (!canEnter && !draftId) return;
    const onPop = (event: PopStateEvent) => onPopState(event);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [canEnter, draftId]);

  function start(source: StudioSource, reopen = false) {
    const requested = landingStage(
      available,
      source.kind,
      undefined,
      reopen ? readStage(preference(stageKey(source))) : undefined,
    );
    if (!requested) return;
    try {
      const next = openDraft(registry, source, requested);
      remember(optedInKey, "1");
      remember(sourceKey, source.id);
      routeSaved(undefined);
      writeRoute(
        requested,
        next.id,
        "pushState",
        directEntry ? directPath : undefined,
      );
      setSourceError("");
      setArchivedLink(null);
      setOpened(next);
      setSurface("draft");
    } catch {
      setSourceError("This starting draft could not be validated.");
    }
  }

  function enter() {
    if (opened) {
      writeRoute(stage ?? opened.requested, opened.id, "pushState");
      setSurface("draft");
    } else {
      if (
        persistence &&
        window.location.pathname === entryPath &&
        new URLSearchParams(window.location.search).has(savedKey)
      ) {
        remember(optedInKey, "1");
      }
      setSurface("chooser");
    }
  }

  function exit() {
    remember(optedInKey, null);
    if (directEntry && legacyHref) {
      setOpened(null);
      setLeavingForLegacy(true);
      return;
    }
    writeRoute();
    routeSaved(undefined);
    setConfirmExit(false);
    setSurface(directEntry ? "chooser" : "legacy");
    setSourceError("");
    setOpened(null);
    returnFocus.current = true;
  }

  function requestExit() {
    opened?.draft.finishEdit();
    if (opened && (opened.draft.dirty.get() || opened.draft.pending.get()))
      setConfirmExit(true);
    else exit();
  }

  const recentId = surface === "chooser" ? preference(sourceKey) : null;
  const recent = registry.sources.find(({ id }) => id === recentId);
  const primarySource = registry.sources[0];
  const templateSources = registry.sources.slice(1);
  const showDraft = surface === "draft";
  const showTour = surface === "tour" && activeTour !== null;
  const tourStage = activeTour
    ? landingStage(
        available,
        activeTour.opened.source.kind,
        activeTour.opened.requested,
      )
    : undefined;
  const SavedChooser = persistence?.Chooser;
  const SavedHistory = persistence?.History;
  const previewRefreshSafe = surface === "chooser" && !opened && !loadingSaved;
  const tourHostValue = useMemo<TourHostContextValue | null>(
    () =>
      registry.tourSource
        ? {
            active: showTour,
            launchId: activeTour?.launchId ?? null,
            startTour,
            endTour,
            setSheetDock,
            stickyHeight,
            setStickyHeight,
            pinToolbar,
            setPinToolbar,
          }
        : null,
    [
      activeTour?.launchId,
      endTour,
      pinToolbar,
      registry.tourSource,
      showTour,
      startTour,
      stickyHeight,
    ],
  );

  return (
    <TourHostContext.Provider value={tourHostValue}>
      {surface !== "legacy" && renderReleaseUpdate?.(previewRefreshSafe)}
      <PreviewEntry.Provider
        value={
          (canEnter || opened) && (
            <button
              ref={entryButton}
              type="button"
              className="button button-secondary"
              onClick={enter}
            >
              Try Studio preview
            </button>
          )
        }
      >
        <div hidden={surface !== "legacy"} inert={surface !== "legacy"}>
          <PreviewActivity.Provider
            value={{
              active: opened !== null || surface !== "legacy",
              legacyVisible: surface === "legacy",
            }}
          >
            {children}
          </PreviewActivity.Provider>
        </div>
      </PreviewEntry.Provider>
      {opened && (
        <div hidden={!showDraft} inert={!showDraft}>
          <GenerationSelectionProvider key={viewer} owner={viewer}>
            <PreviewViewer.Provider value={viewer}>
              <StudioSavedGameId.Provider value={savedId}>
                <StudioShell
                  key={opened.id}
                  available={available}
                  draft={opened.draft}
                  registry={registry}
                  source={opened.source}
                  stage={stage}
                  visible={showDraft}
                  onStage={(requested) => {
                    if (requested === stage) return;
                    writeRoute(requested, opened.id, "pushState");
                    setOpened({ ...opened, requested });
                  }}
                  savedHistory={
                    SavedHistory &&
                    showDraft && (
                      <SavedHistory
                        draft={opened.draft}
                        name={opened.source.name}
                        saved={opened.saved}
                        attach={(saved) => {
                          routeSaved(saved.id);
                          setOpened((current) =>
                            current?.id === opened.id
                              ? {
                                  ...current,
                                  saved,
                                  source: {
                                    ...current.source,
                                    id: saved.id,
                                    name: saved.title,
                                    label: saved.title,
                                  },
                                }
                              : current,
                          );
                        }}
                        open={openSaved}
                        close={() => {
                          routeSaved(undefined);
                          writeRoute();
                          setOpened(null);
                          setSurface("chooser");
                        }}
                      />
                    )
                  }
                  exitButton={
                    <button
                      ref={exitButton}
                      type="button"
                      className="studio-preview-tool-button"
                      aria-label={
                        directEntry && !legacyHref
                          ? "Studio home"
                          : "Return to existing Studio"
                      }
                      data-tooltip={
                        directEntry && !legacyHref
                          ? "Studio home"
                          : "Return to existing Studio"
                      }
                      onClick={requestExit}
                    >
                      <ReturnIcon className="studio-preview-tool-icon" />
                      <span className="studio-preview-tool-label">
                        {directEntry && !legacyHref
                          ? "Studio home"
                          : "Return to existing Studio"}
                      </span>
                    </button>
                  }
                  {...(releaseVersion !== undefined && { releaseVersion })}
                  saved={savedId !== undefined}
                />
              </StudioSavedGameId.Provider>
            </PreviewViewer.Provider>
          </GenerationSelectionProvider>
          <AlertDialog.Root
            open={showDraft && confirmExit}
            onOpenChange={setConfirmExit}
          >
            <AlertDialog.Portal>
              <AlertDialog.Overlay className="dialog-overlay" />
              <AlertDialog.Content
                className="dialog-card"
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  exitButton.current?.focus();
                }}
              >
                <AlertDialog.Title className="dialog-title">
                  {savedId
                    ? "Discard unsaved changes?"
                    : "Discard session-only changes?"}
                </AlertDialog.Title>
                <AlertDialog.Description className="dialog-description">
                  {directEntry && !legacyHref
                    ? "Returning to Studio home clears unsaved changes in this tab."
                    : "Returning to the existing Studio clears unsaved changes in this tab."}
                </AlertDialog.Description>
                <div className="dialog-actions">
                  <AlertDialog.Cancel className="button button-secondary">
                    Cancel
                  </AlertDialog.Cancel>
                  <AlertDialog.Action
                    className="button button-danger"
                    onClick={exit}
                  >
                    Discard and return
                  </AlertDialog.Action>
                </div>
              </AlertDialog.Content>
            </AlertDialog.Portal>
          </AlertDialog.Root>
        </div>
      )}

      {showTour && activeTour && (
        <div ref={sandboxRootRef} data-tour-sandbox="true">
          <GenerationSelectionProvider
            key={`tour:${activeTour.id}`}
            owner={viewer}
            storage="memory"
          >
            <PreviewViewer.Provider value={viewer}>
              <StudioShell
                key={activeTour.id}
                ref={tourShellRef}
                sandbox
                available={available}
                draft={activeTour.opened.draft}
                registry={registry}
                source={activeTour.opened.source}
                stage={tourStage}
                visible
                onStage={(requested) => {
                  setActiveTour((current) =>
                    current
                      ? {
                          ...current,
                          opened: { ...current.opened, requested },
                        }
                      : current,
                  );
                }}
                exitButton={
                  <button
                    type="button"
                    className="studio-preview-tool-button"
                    aria-label={
                      activeTour.launchId === null ? "Exit sandbox" : "End tour"
                    }
                    data-tooltip={
                      activeTour.launchId === null ? "Exit sandbox" : "End tour"
                    }
                    onClick={endTour}
                  >
                    <ReturnIcon className="studio-preview-tool-icon" />
                    <span className="studio-preview-tool-label">
                      {activeTour.launchId === null
                        ? "Exit sandbox"
                        : "End tour"}
                    </span>
                  </button>
                }
                {...(releaseVersion !== undefined && { releaseVersion })}
              />
              {activeTour.launchId !== null && (
                <TourController
                  launchId={activeTour.launchId}
                  draft={activeTour.opened.draft}
                  canonicalDraft={() =>
                    registry.decode(activeTour.opened.source.input())
                  }
                  stage={tourStage}
                  setStage={(requested) => {
                    setActiveTour((current) =>
                      current
                        ? {
                            ...current,
                            opened: { ...current.opened, requested },
                          }
                        : current,
                    );
                  }}
                  sandboxRootRef={sandboxRootRef}
                  sheetDock={sheetDock}
                  stickyHeight={stickyHeight}
                  setPinToolbar={setPinToolbar}
                  onLaunchChange={(nextLaunchId) => startTour(nextLaunchId)}
                  onEnd={endTour}
                  hasPersonalGame={
                    activeTour.priorSurface === "draft" && opened !== null
                  }
                  openPlaytest={(options) =>
                    tourShellRef.current?.openPlaytest(options)
                  }
                  onPlaytestSandbox={() => {
                    keepTourSandbox();
                    // The last steps edit the draft, so ask for the verified pool.
                    tourShellRef.current?.openPlaytest({
                      fromStage: tourStage ?? "game",
                      source: "final",
                    });
                  }}
                  onKeepSandbox={keepTourSandbox}
                  onReturnToWelcome={returnToWelcomeFromTour}
                />
              )}
            </PreviewViewer.Provider>
          </GenerationSelectionProvider>
        </div>
      )}

      {surface === "chooser" && (
        <div className="studio-welcome-shell">
          <header className="studio-header studio-welcome-header">
            <div className="studio-container header-content">
              <Brand />
              {(releaseVersion || chooserAccount) && (
                <nav className="account-nav" aria-label="Account">
                  {releaseVersion}
                  {chooserAccount}
                </nav>
              )}
            </div>
          </header>
          <main
            className="studio-preview studio-container studio-preview-start"
            data-handoff-enter={handoffEntrance ? "true" : undefined}
          >
            <FeatureShowcaseHero
              surface="welcome"
              initialSnapshot={showcaseSnapshotRef.current}
              onSnapshotChange={handleShowcaseSnapshotChange}
              onTourStage={registry.tourSource ? startTour : undefined}
            >
              <div className="welcome-copy">
                {directEntry && (
                  <p className="studio-welcome-lead">Welcome to</p>
                )}
                <h1 ref={choiceHeading} tabIndex={-1}>
                  {directEntry ? "Emotiona Studio" : "Studio preview"}
                </h1>
                <p className="welcome-purpose">
                  {persistence
                    ? "Design a reel game, balance its payouts, and verify every round."
                    : "Draft changes are session-only."}
                </p>
                {registry.tourSource ? (
                  <>
                    <div
                      className="studio-welcome-tour-card"
                      role="region"
                      aria-label="Hands-free live tour"
                    >
                      <div className="studio-welcome-tour-card-top">
                        <span className="studio-welcome-tour-eyebrow">
                          <span
                            className="studio-welcome-tour-dot"
                            aria-hidden="true"
                          />
                          Hands-free Tour
                        </span>
                        <span className="studio-welcome-tour-meta">
                          Live in Studio · ~2m
                        </span>
                      </div>
                      <p className="studio-welcome-tour-desc">
                        Drives a real game across all 6 stages inside Studio.
                        Pause, step back, or take over anytime.
                      </p>
                      <div
                        className="studio-welcome-tour-stages"
                        aria-hidden="true"
                      >
                        <span>Playtest</span>
                        <span className="sep">›</span>
                        <span>Targets</span>
                        <span className="sep">›</span>
                        <span>Optimize</span>
                        <span className="sep">›</span>
                        <span>Generate</span>
                        <span className="sep">›</span>
                        <span>Analyze</span>
                        <span className="sep">›</span>
                        <span>Export</span>
                        <span className="sep">›</span>
                        <span>Game</span>
                      </div>
                      <button
                        type="button"
                        className="studio-welcome-tour-quick"
                        data-tour="welcome-live-tour"
                        onClick={() => startTour("quick")}
                      >
                        <LiveTourIcon size={15} />
                        <span>Start live tour</span>
                        <span
                          className="studio-welcome-tour-arrow"
                          aria-hidden="true"
                        >
                          →
                        </span>
                      </button>
                    </div>
                    {(primarySource || recent) && (
                      <div className="studio-welcome-builder">
                        <span className="studio-welcome-builder-label">
                          Or jump in:
                        </span>
                        {primarySource && (
                          <button
                            type="button"
                            className="studio-welcome-builder-btn"
                            onClick={() => start(primarySource)}
                          >
                            <StrokeIcon size={15}>
                              <path d="M6 4 19 12 6 20Z" fill="currentColor" />
                            </StrokeIcon>
                            {primarySource.label}
                          </button>
                        )}
                        {recent && (
                          <button
                            type="button"
                            className="studio-welcome-builder-btn"
                            onClick={() => start(recent, true)}
                          >
                            <ReturnIcon />
                            Reopen draft
                          </button>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  (primarySource || recent) && (
                    <div className="welcome-actions">
                      {primarySource && (
                        <button
                          type="button"
                          className="button studio-preview-primary"
                          onClick={() => start(primarySource)}
                        >
                          <StrokeIcon size={17}>
                            <path d="M6 4 19 12 6 20Z" fill="currentColor" />
                          </StrokeIcon>
                          {primarySource.label}
                        </button>
                      )}
                      {recent && (
                        <button
                          type="button"
                          className="button button-secondary"
                          onClick={() => start(recent, true)}
                        >
                          <ReturnIcon />
                          Reopen draft
                        </button>
                      )}
                    </div>
                  )
                )}
                {recent && (
                  <p className="session-note">
                    Reopen {recent.name} at your last stage. Unsaved edits won’t
                    carry over.
                  </p>
                )}
                {sourceError && <p role="alert">{sourceError}</p>}
              </div>
            </FeatureShowcaseHero>
            {SavedChooser && (
              <section
                className="studio-welcome-saved"
                aria-label="Saved games"
              >
                <SavedChooser
                  open={openSaved}
                  archivedDeepLink={archivedLink}
                  onClearArchivedDeepLink={() => {
                    setArchivedLink(null);
                    routeSaved(undefined);
                    writeRoute();
                  }}
                />
              </section>
            )}
            {templateSources.length > 0 && (
              <section
                className="studio-preview-welcome-section"
                aria-label="Templates"
              >
                <div className="studio-welcome-section-head">
                  <h2>Start from a template</h2>
                  <p>
                    {persistence
                      ? "Each template opens a new draft. Save it to keep your changes."
                      : "Draft changes are session-only."}
                  </p>
                </div>
                <div className="studio-preview-sources">
                  {templateSources.map((source) => (
                    <button
                      key={source.id}
                      type="button"
                      data-category={source.category}
                      aria-label={source.label}
                      aria-description={source.description}
                      onClick={() => start(source)}
                    >
                      <span className="studio-preview-source-head">
                        <span className="studio-preview-source-title">
                          {source.label}
                        </span>
                        <span className="studio-preview-source-meta">
                          {source.badge && (
                            <span
                              className="studio-preview-source-badge"
                              aria-hidden="true"
                            >
                              {source.badge}
                            </span>
                          )}
                          <StrokeIcon>
                            <path d="M4 12h16m-7-7 7 7-7 7" />
                          </StrokeIcon>
                        </span>
                      </span>
                      {source.description && (
                        <small>{source.description}</small>
                      )}
                    </button>
                  ))}
                </div>
              </section>
            )}
            <footer className="studio-preview-start-footer">
              <div className="studio-welcome-footer-meta">
                {(!directEntry || legacyHref) && (
                  <button type="button" onClick={exit}>
                    Return to existing Studio
                  </button>
                )}
                <p className="studio-welcome-copyright">
                  © 2026{" "}
                  <a
                    href="https://www.octadecimal.com"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Dylan Heyes
                  </a>
                  <span aria-hidden="true"> · </span>
                  <a
                    href="https://github.com/octadecimal/emotiona/blob/main/LICENSE"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Noncommercial License
                  </a>
                </p>
              </div>
              <a
                className="studio-upshot-badge"
                href="https://www.upshot-plugin.com"
                target="_blank"
                rel="noopener noreferrer"
                title="Built with Upshot — www.upshot-plugin.com"
              >
                <span className="studio-upshot-badge-left">
                  <svg
                    className="studio-upshot-badge-mark"
                    viewBox="0 0 512 512"
                    aria-hidden="true"
                  >
                    <rect width="512" height="512" rx="112" fill="#16233B" />
                    <rect
                      x="6"
                      y="6"
                      width="500"
                      height="500"
                      rx="106"
                      fill="none"
                      stroke="#34476C"
                      strokeWidth="14"
                    />
                    <path
                      d="M168 214V298a88 88 0 0 0 176 0V172"
                      fill="none"
                      stroke="#F4F1EA"
                      strokeWidth="40"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle cx="344" cy="158" r="56" fill="#16233B" />
                    <circle cx="344" cy="158" r="42" fill="#F6A623" />
                  </svg>
                  <span className="studio-upshot-badge-stack">
                    <span className="studio-upshot-badge-eyebrow">
                      Built with
                    </span>
                    <span className="studio-upshot-badge-name">Upshot</span>
                  </span>
                </span>
                <span className="studio-upshot-badge-right">
                  <span>upshot-plugin.com</span>
                  <span
                    className="studio-upshot-badge-arrow"
                    aria-hidden="true"
                  >
                    ↗
                  </span>
                </span>
              </a>
            </footer>
          </main>
        </div>
      )}
    </TourHostContext.Provider>
  );
}
