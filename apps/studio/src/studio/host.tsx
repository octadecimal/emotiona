import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import { Brand } from "../brand";
import { clearMemoryGenerationState } from "../runs/live-state";
import type { RunDraftIdentity } from "../runs/draft-identity";
import { createDraftRuns, DraftRunsProvider } from "../runs/draft-runs";
import type { DraftRuns, LinkRuns } from "../runs/draft-runs";
import { GenerationSelectionProvider } from "../runs/selection";
import { useSyncMotionAttribute } from "../preferences";
import type { TourController } from "../tour/controller";
import { cancelAllTourEphemeralJobs } from "../runs/ephemeral-jobs";
import { ConfirmDialog } from "../stage-kit/confirm-dialog";
import { ConnectionStrip } from "../stage-kit/connection-strip";
import { ErrorState } from "../stage-kit/error-state";
import { TourHostContext } from "../stage-kit/signals";
import type { TourHostContextValue, TourLaunchId } from "../stage-kit/signals";
import { ToastHost } from "../stage-kit/toast";
import { createStudioDraft, useStudioValue } from "../model/draft";
import type { StudioDraft, StudioSelection } from "../model/draft";
import { ReturnIcon, StrokeIcon } from "../stage-kit/icons";
import {
  availableStages,
  isOnDemand,
  landingStage,
  readStage,
} from "../model/registry";
import type {
  OnDemand,
  Stage,
  StudioRegistry,
  StudioSource,
} from "../model/registry";
import { StudioSavedGameIdProvider } from "../stage-kit/saved-game-id";
import type { SavedDraft } from "../games/revision-client";
import type { GameCounts } from "../games/client";
import { PreviewViewer } from "../stage-kit/viewer";
import { onDemand, preloadWhenIdle } from "./on-demand";
import type { AccountGameContext } from "./account-top-bar";
import { HomeTourCard, HomeTemplates, useHomePhone } from "./home";
import { NewGameDialog } from "./new-game";
import { StudioShell } from "./shell";
import { pendingTourBlockedMessage } from "./shell/actions";
import type { ShellAccountActions, StudioShellHandle } from "./shell";

const routeKey = "studio-preview";
const historyKey = "emotionaStudioPreviewDraft";
const routePositionKey = "emotionaStudioRoutePosition";
let routePosition = 0;

function readRoutePosition(state: unknown) {
  const position =
    state && typeof state === "object" && routePositionKey in state
      ? state[routePositionKey]
      : undefined;
  return typeof position === "number" ? position : undefined;
}

const tourController = onDemand(
  async () => (await import("../tour/controller")).TourController,
);

function onDemandStages<Draft>(
  registry: StudioRegistry<Draft>,
): readonly OnDemand<unknown>[] {
  const stages: OnDemand<unknown>[] = [];
  for (const stage of availableStages(registry)) {
    const view = registry.editors[stage]?.View;
    if (view && isOnDemand(view)) stages.push(view);
  }
  if (registry.playtest && isOnDemand(registry.playtest))
    stages.push(registry.playtest);
  return stages;
}

/** What an open draft's stages share. A tour has no list of runs to link. */
function DraftProviders({
  runs,
  ...selection
}: ComponentProps<typeof GenerationSelectionProvider> & { runs: DraftRuns }) {
  return (
    <DraftRunsProvider value={runs}>
      <GenerationSelectionProvider {...selection} />
    </DraftRunsProvider>
  );
}

interface OpenDraft<Draft> {
  id: string;
  source: StudioSource;
  draft: StudioDraft<Draft>;
  requested: Stage;
  /** Runs this draft made without a game, for its first save to link. */
  runs: DraftRuns;
  saved?: SavedDraft<Draft>;
}

/** A tour the member started, and where to return them when it ends. */
interface TourRequest {
  readonly launchId: TourLaunchId;
  readonly scrollY: number;
  readonly focus: HTMLElement | null;
}

interface ActiveTour<Draft> {
  readonly id: string;
  readonly Controller: typeof TourController;
  readonly launchId: TourLaunchId | null;
  readonly opened: OpenDraft<Draft>;
  readonly priorSurface: "chooser" | "draft";
  readonly priorScrollY: number;
  readonly priorFocus: HTMLElement | null;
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
  noDraft?: (error: unknown) => boolean;
  runDraftIdentity?: (draft: Draft) => Promise<RunDraftIdentity | null>;
  linkRuns?: LinkRuns;
  Chooser: ComponentType<{
    /** The member chose a game to open. Runs before the game is requested. */
    onOpening: () => void;
    open: (saved: SavedDraft<Draft>) => void;
    archivedDeepLink?: ArchivedDraftInfo | null;
    onClearArchivedDeepLink?: () => void;
    onCounts?: (counts: GameCounts) => void;
    startBlock?: ReactNode;
  }>;
  History: ComponentType<PreviewHistoryProps<Draft>>;
}

export interface PreviewHistoryProps<Draft> {
  draft: StudioDraft<Draft>;
  saved: SavedDraft<Draft> | undefined;
  name: string;
  attach: (saved: SavedDraft<Draft>) => void;
  /** The member chose a game to open. Runs before the game is requested. */
  onOpening: () => void;
  open: (saved: SavedDraft<Draft>) => void;
  close: () => void;
}

const savedKey = "studio-draft";
const noRuns = createDraftRuns();
const unlinkedAlert =
  "Saved, but some results are not attached to this game yet. Studio will keep trying.";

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
    runs: createDraftRuns(),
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

function focusedElement(): HTMLElement | null {
  return document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null;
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
  const position = readRoutePosition(state);
  routePosition = (position ?? 0) + Number(method === "pushState");
  if (
    method === "pushState" ||
    position === undefined ||
    url.href !== window.location.href ||
    previousId !== draftId
  )
    window.history[method](
      { ...state, [historyKey]: draftId, [routePositionKey]: routePosition },
      "",
      url,
    );
}

export function StudioHost<Draft>({
  registry,
  viewer,
  entryPath = "/",
  directPath,
  chooserAccount,
  shellAccount,
  releaseVersion,
  renderReleaseUpdate,
  persistence,
  covered = false,
  renderCovered,
}: {
  registry: StudioRegistry<Draft>;
  viewer: string;
  entryPath?: string;
  directPath?: string;
  chooserAccount?: ReactNode;
  shellAccount?: ShellAccountActions;
  releaseVersion?: ReactNode;
  renderReleaseUpdate?: (safe: boolean) => ReactNode;
  persistence?: PreviewPersistence<Draft>;
  /** Another page hides this one. */
  covered?: boolean;
  renderCovered?: (
    game?: AccountGameContext,
    requestWelcome?: () => void,
  ) => ReactNode;
}) {
  useSyncMotionAttribute();
  const key = `emotiona:studio-preview:${viewer}`;
  const sourceKey = `${key}:source`;
  const nameKey = `${key}:name`;
  const available = availableStages(registry);
  const canEnter = available.length > 0 && registry.sources.length > 0;
  const stageKey = (source: StudioSource) => `${key}:stage:${source.id}`;
  /** The session's last start, under the name it was given. */
  function recentSource(): StudioSource | undefined {
    const id = preference(sourceKey);
    const source = [...registry.sources, registry.blankSource].find(
      (candidate) => candidate?.id === id,
    );
    const name = preference(nameKey);
    return source && name ? { ...source, name } : source;
  }
  const [opened, setOpened] = useState<OpenDraft<Draft> | null>(() => {
    const search = new URLSearchParams(window.location.search);
    if (
      !canEnter ||
      window.location.pathname !== entryPath ||
      !search.has(routeKey)
    )
      return null;
    if (persistence && search.has(savedKey)) return null;
    const source = recentSource();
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
  const [surface, setSurface] = useState<"chooser" | "draft" | "tour">(
    opened ? "draft" : "chooser",
  );
  const [activeTour, setActiveTour] = useState<ActiveTour<Draft> | null>(null);
  const [tourRequest, setTourRequest] = useState<TourRequest | null>(null);
  const tourRequestRef = useRef<TourRequest | null>(null);
  const [sheetDock, setSheetDock] = useState<HTMLElement | null>(null);
  const [stickyHeight, setStickyHeight] = useState(0);
  const [pinToolbar, setPinToolbar] = useState(false);
  const sandboxRootRef = useRef<HTMLDivElement>(null);
  const tourShellRef = useRef<StudioShellHandle>(null);
  const draftShellRef = useRef<StudioShellHandle>(null);
  const pendingRestoreRef = useRef<{
    readonly scrollY: number;
    readonly focus: HTMLElement | null;
  } | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);
  // The button that opened the New game chooser, while it is open.
  const [newGame, setNewGame] = useState<HTMLButtonElement | null>(null);
  const exitTrigger = useRef<HTMLButtonElement | null>(null);
  const [sourceError, setSourceError] = useState("");
  const [archivedLink, setArchivedLink] = useState<ArchivedDraftInfo | null>(
    null,
  );
  const [loadingSaved, setLoadingSaved] = useState(false);
  const choiceHeading = useRef<HTMLHeadingElement>(null);
  const [gameCounts, setGameCounts] = useState<GameCounts | null>(null);
  const gameTotal = useRef(0);
  // The last game can only leave from this list or its game, so hand focus to
  // the heading once the confirmation that removed it has closed.
  const onCounts = useCallback((counts: GameCounts) => {
    const total = counts.active + counts.archived;
    if (gameTotal.current > 0 && total === 0)
      window.setTimeout(() => choiceHeading.current?.focus());
    gameTotal.current = total;
    setGameCounts(counts);
  }, []);
  const phone = useHomePhone();
  const stage = opened
    ? landingStage(available, opened.source.kind, opened.requested)
    : undefined;
  const draftId = opened?.id;
  const lastStageKey = opened && stageKey(opened.source);
  const savedId = opened?.saved?.id;
  const savedVersion = opened?.saved?.version;
  const draftRuns = opened?.runs ?? noRuns;
  const linkingStuck = useStudioValue(draftRuns.stuck);
  const linkRuns = persistence?.linkRuns;
  useEffect(() => {
    if (savedId && linkRuns) return draftRuns.claim(viewer, savedId, linkRuns);
  }, [draftRuns, linkRuns, savedId, viewer]);
  useEffect(() => {
    if (savedVersion !== undefined) draftRuns.resume();
  }, [draftRuns, savedVersion]);

  // The ref changes at once, so a load that ends before React renders again
  // can't start a tour that was just canceled.
  const requestTour = useCallback((request: TourRequest | null) => {
    tourRequestRef.current = request;
    setTourRequest(request);
  }, []);

  const cancelTourRequest = useCallback(() => requestTour(null), [requestTour]);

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
    requestTour(null);
    const next = openDraft(registry, source, requested);
    const stored = savedPosition(`${key}:selection:${saved.id}`);
    if (stored) {
      const [kind, id] = stored.split("\n");
      if (kind && id) next.draft.select({ kind, id });
    }
    routeSaved(saved.id);
    writeRoute(requested, next.id);
    setOpened({ ...next, saved });
    setNewGame(null);
    setSourceError("");
    setArchivedLink(null);
    setSurface("draft");
  }

  const restoreSaved = useEffectEvent(openSaved);
  useEffect(() => {
    if (
      !persistence ||
      surface !== "chooser" ||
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
        // Retrying such a link can't succeed, so drop it from the URL.
        const denied = persistence.accessDenied(error);
        if (denied || persistence.noDraft?.(error)) {
          routeSaved(undefined);
          writeRoute();
          setArchivedLink(null);
          setSourceError(
            !denied && error instanceof Error
              ? error.message
              : "This Lines draft is unavailable for the current account.",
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
  }, [persistence, entryPath, surface]);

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
      restore.focus?.focus({ preventScroll: true });
      return;
    }
    if (surface === "draft" && window.scrollY > 0) window.scrollTo(0, 0);
    if (surface === "chooser") choiceHeading.current?.focus();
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
        writeRoute();
        routeSaved(undefined);
        setConfirmExit(false);
        setSourceError("");
        setOpened(null);
        setSurface("chooser");
        return null;
      }
      pendingRestoreRef.current = {
        scrollY: current.priorScrollY,
        focus: current.priorFocus,
      };
      setSurface(current.priorSurface);
      return null;
    });
  }, [opened, viewer]);

  function tourBlocked() {
    if (surface !== "draft" || !opened?.draft.pending.get()) return false;
    setSourceError(pendingTourBlockedMessage(opened.draft.pendingEdit.get()));
    return true;
  }

  // The live tour opens on Export, where its first step shows Playtest.
  function tourLandingStage(source: StudioSource, launchId: TourLaunchId) {
    return landingStage(
      available,
      source.kind,
      launchId === "quick" ? "export" : "game",
    );
  }

  function openTour(
    { launchId, scrollY, focus }: TourRequest,
    Controller: typeof TourController,
  ) {
    const tourSource = registry.tourSource;
    if (!tourSource || tourBlocked()) return;
    const requested = tourLandingStage(tourSource, launchId);
    if (!requested) return;
    try {
      clearMemoryGenerationState(viewer);
      const sandboxDraft = openDraft(registry, tourSource, requested);
      setSourceError("");
      setSheetDock(null);
      setPinToolbar(false);
      setActiveTour({
        id: crypto.randomUUID(),
        Controller,
        launchId,
        opened: sandboxDraft,
        priorSurface: surface === "draft" ? "draft" : "chooser",
        priorScrollY: scrollY,
        // The control that started the tour can go away while it loads.
        priorFocus: focus?.isConnected ? focus : focusedElement(),
      });
      setSurface("tour");
    } catch {
      setSourceError("The tour sandbox could not be initialized.");
    }
  }

  const startTour = useCallback(
    (launchId: TourLaunchId, launcher?: HTMLElement | null) => {
      const tourSource = registry.tourSource;
      if (!tourSource || available.length === 0 || tourBlocked()) return;
      const requested = tourLandingStage(tourSource, launchId);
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
      const request = {
        launchId,
        scrollY: window.scrollY,
        focus: launcher ?? focusedElement(),
      };
      setSourceError("");
      const Controller = tourController.loaded();
      if (Controller && onDemandStages(registry).every((view) => view.loaded()))
        openTour(request, Controller);
      else requestTour(request);
    },
    [activeTour, available, opened, registry, requestTour, surface, viewer],
  );

  const finishTourRequest = useEffectEvent(
    (request: TourRequest, Controller: typeof TourController | null) => {
      if (tourRequestRef.current !== request) return;
      requestTour(null);
      if (Controller) openTour(request, Controller);
      else
        setSourceError(
          surface === "draft"
            ? "The tour couldn't load. Save your game, then try again or reload."
            : "The tour couldn't load. Try again, or reload the page.",
        );
    },
  );
  // Everything the tour shows loads before it replaces the current screen.
  useEffect(() => {
    if (!tourRequest) return;
    let stopped = false;
    void Promise.all([
      tourController.load(),
      ...onDemandStages(registry).map((view) => view.load()),
    ]).then(
      ([Controller]) => {
        if (!stopped) finishTourRequest(tourRequest, Controller);
      },
      () => {
        if (!stopped) finishTourRequest(tourRequest, null);
      },
    );
    return () => {
      stopped = true;
    };
  }, [registry, tourRequest]);

  useEffect(() => {
    if (covered) requestTour(null);
  }, [covered, requestTour]);

  const draftOpen = opened !== null;
  useEffect(() => {
    if (draftOpen) return preloadWhenIdle(onDemandStages(registry));
  }, [draftOpen, registry]);

  const onPopState = useEffectEvent((event: PopStateEvent) => {
    if (surface === "tour") {
      endTour();
      return;
    }
    const historyState: unknown = event.state;
    const position = readRoutePosition(historyState);
    if (draftShellRef.current?.holdsPendingSheet()) {
      // Return to the current entry while leaving both history entries intact.
      const delta = position === undefined ? 1 : routePosition - position;
      if (delta) window.history.go(delta);
      return;
    }
    routePosition = position ?? 0;
    const url = new URL(window.location.href);
    const historyDraftId =
      typeof historyState === "object" &&
      historyState &&
      historyKey in historyState
        ? historyState[historyKey]
        : undefined;
    const requested = readStage(url.searchParams.get(routeKey));
    setConfirmExit(false);
    setNewGame(null);
    opened?.draft.finishEdit();
    if (opened && requested && historyDraftId === opened.id) {
      setOpened({ ...opened, requested });
      if (surface !== "draft") requestTour(null);
      setSurface("draft");
      return;
    }
    requestTour(null);
    if (surface === "draft") setSourceError("");
    if (
      historyDraftId ||
      (url.pathname === entryPath && url.searchParams.has(routeKey))
    )
      writeRoute();
    setSurface("chooser");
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
    requestTour(null);
    try {
      const next = openDraft(registry, source, requested);
      remember(sourceKey, source.id);
      remember(nameKey, source.name);
      routeSaved(undefined);
      writeRoute(requested, next.id, "pushState", directPath);
      setSourceError("");
      setArchivedLink(null);
      setOpened(next);
      setSurface("draft");
    } catch {
      setSourceError("This starting draft could not be validated.");
    }
  }

  function exit() {
    writeRoute();
    routeSaved(undefined);
    setConfirmExit(false);
    setSurface("chooser");
    setSourceError("");
    setOpened(null);
  }

  function requestExit(trigger?: HTMLButtonElement) {
    requestTour(null);
    opened?.draft.finishEdit();
    if (opened && (opened.draft.dirty.get() || opened.draft.pending.get())) {
      exitTrigger.current = trigger ?? null;
      setConfirmExit(true);
    } else exit();
  }

  const recent = surface === "chooser" ? recentSource() : undefined;
  const quickStart = registry.tourSource
    ? registry.sources.find((source) => source.kind === "quick")
    : undefined;
  const startingSources = registry.sources.filter(
    (source) => source !== quickStart,
  );
  const newGameChoices = registry.blankSource
    ? [...startingSources, registry.blankSource]
    : startingSources;
  const newGameSource =
    startingSources.find((source) => source.kind === "template") ??
    startingSources[0];
  const showDraft = surface === "draft";
  const showTour = surface === "tour" && activeTour !== null;
  const requestWelcomeFromAccount = showTour
    ? returnToWelcomeFromTour
    : showDraft
      ? requestExit
      : undefined;
  const tourStage = activeTour
    ? landingStage(
        available,
        activeTour.opened.source.kind,
        activeTour.opened.requested,
      )
    : undefined;
  const liveTourLoading = tourRequest?.launchId === "quick";
  const emptyLibrary =
    gameCounts !== null && gameCounts.active + gameCounts.archived === 0;
  // A new list reads its counts again, so never promise an empty one from the
  // last visit.
  const chooserShown =
    surface === "chooser" || activeTour?.priorSurface === "chooser";
  if (!chooserShown && emptyLibrary) setGameCounts(null);
  const SavedChooser = persistence?.Chooser;
  const SavedHistory = persistence?.History;
  const previewRefreshSafe = surface === "chooser" && !opened && !loadingSaved;
  const tourHostValue = useMemo<TourHostContextValue | null>(
    () =>
      registry.tourSource
        ? {
            active: showTour,
            loading: tourRequest !== null,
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
      tourRequest,
    ],
  );

  const openedDraft = opened?.draft;
  const runDraftIdentity = persistence?.runDraftIdentity;
  const resolveCurrentDraft = useMemo(() => {
    if (!openedDraft || !runDraftIdentity) return undefined;
    return async (signal: AbortSignal): Promise<RunDraftIdentity | null> => {
      const identity = await runDraftIdentity(openedDraft.revision.get().value);
      return signal.aborted ? null : identity;
    };
  }, [openedDraft, runDraftIdentity]);

  const startBlock = (
    <div className="studio-home-start">
      {startingSources.length > 1 && (
        <HomeTemplates
          sources={startingSources}
          onStart={start}
          persistent={Boolean(persistence)}
        />
      )}
      {registry.tourSource && (
        <HomeTourCard
          busy={liveTourLoading}
          onTour={(launcher) => startTour("quick", launcher)}
          quickStart={quickStart}
          onStart={start}
        />
      )}
    </div>
  );
  const activeGames = gameCounts?.active ?? 0;
  const title = (
    <h1 key="title" ref={choiceHeading} tabIndex={-1}>
      Your games
    </h1>
  );
  const subtitle = (
    <p key="subtitle" className={emptyLibrary ? "studio-home-lead" : undefined}>
      {emptyLibrary
        ? "No saved games yet. Start from a template, or watch the live tour."
        : activeGames
          ? `${activeGames} ${activeGames === 1 ? "game" : "games"} · pick up where you left off, or start from a template.`
          : "Pick up where you left off, or start from a template."}
    </p>
  );
  const reopen = recent && (
    <button
      key="reopen"
      className="button button-secondary studio-home-reopen"
      type="button"
      onClick={() => start(recent, true)}
    >
      <ReturnIcon /> Reopen draft
    </button>
  );
  const newButton = newGameSource && (
    <button
      key="new"
      className="button button-primary studio-home-new"
      type="button"
      onClick={(event) => {
        if (newGameChoices.length === 1) {
          start(newGameSource);
          return;
        }
        cancelTourRequest();
        setNewGame(event.currentTarget);
      }}
    >
      <StrokeIcon size={16}>
        <path d="M12 5v14m-7-7h14" />
      </StrokeIcon>
      {newGameChoices.length > 1 ? "New game" : newGameSource.label}
    </button>
  );
  // Tab follows the page, so phones order the elements themselves.
  const homeHeading = phone
    ? [title, newButton, subtitle, reopen]
    : [title, subtitle, reopen, newButton];

  return (
    <TourHostContext.Provider value={tourHostValue}>
      {renderReleaseUpdate?.(previewRefreshSafe)}
      {covered && !opened && !showTour && renderCovered?.()}
      {tourRequest && (
        <p className="studio-preview-sr-only" role="status">
          Loading the tour…
        </p>
      )}
      {opened && (
        <div hidden={!showDraft} inert={!showDraft}>
          <DraftProviders
            key={viewer}
            runs={draftRuns}
            owner={viewer}
            draftScopeKey={opened.id}
            savedGameId={savedId}
            resolveCurrentDraft={resolveCurrentDraft}
          >
            <PreviewViewer.Provider value={viewer}>
              <StudioSavedGameIdProvider gameId={savedId}>
                <StudioShell
                  ref={draftShellRef}
                  key={opened.id}
                  available={available}
                  draft={opened.draft}
                  registry={registry}
                  source={opened.source}
                  stage={stage}
                  visible={showDraft && !covered}
                  {...(renderCovered && {
                    renderCovered: (game) =>
                      renderCovered(game, requestWelcomeFromAccount),
                  })}
                  onOpenPlaytest={cancelTourRequest}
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
                        onOpening={cancelTourRequest}
                        open={openSaved}
                        close={() => {
                          requestTour(null);
                          routeSaved(undefined);
                          writeRoute();
                          setOpened(null);
                          setSurface("chooser");
                        }}
                      />
                    )
                  }
                  onExit={requestExit}
                  exitLabel="Studio home"
                  {...(shellAccount !== undefined && {
                    account: shellAccount,
                  })}
                  {...(releaseVersion !== undefined && { releaseVersion })}
                  saved={savedId !== undefined}
                  alert={sourceError || (linkingStuck ? unlinkedAlert : "")}
                  onDismissAlert={() => {
                    if (sourceError) setSourceError("");
                    else draftRuns.dismiss();
                  }}
                />
              </StudioSavedGameIdProvider>
            </PreviewViewer.Provider>
          </DraftProviders>
          <ConfirmDialog
            open={showDraft && confirmExit}
            title={
              savedId
                ? "Discard unsaved changes?"
                : "Discard session-only changes?"
            }
            description="Returning to Studio home clears unsaved changes in this tab."
            confirmLabel="Discard and return"
            confirmTone="danger"
            onCancel={() => setConfirmExit(false)}
            onConfirm={exit}
            onCloseAutoFocus={(event) => {
              const trigger = exitTrigger.current;
              exitTrigger.current = null;
              if (
                trigger?.isConnected &&
                !trigger.closest("[hidden], [inert]")
              ) {
                event.preventDefault();
                trigger.focus();
                return;
              }
              const candidates = document.querySelectorAll<HTMLElement>(
                '.studio-shell-gsw, .studio-shell-ptop button[aria-label="More"]',
              );
              const target =
                Array.from(candidates).find(
                  (el) =>
                    el.isConnected &&
                    !el.closest("[hidden]") &&
                    !el.closest("[data-tour-sandbox]"),
                ) ?? candidates[0];
              if (target) {
                event.preventDefault();
                target.focus();
              }
            }}
          />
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
                protectedDraft={opened?.draft}
                protectedSaved={Boolean(opened?.saved)}
                registry={registry}
                source={activeTour.opened.source}
                stage={tourStage}
                visible={!covered}
                {...(!opened &&
                  renderCovered && {
                    renderCovered: (game) =>
                      renderCovered(game, returnToWelcomeFromTour),
                  })}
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
                onExit={endTour}
                onGoToWelcome={returnToWelcomeFromTour}
                exitLabel={
                  activeTour.launchId === null ? "Exit sandbox" : "End tour"
                }
                {...(shellAccount !== undefined && { account: shellAccount })}
                {...(releaseVersion !== undefined && { releaseVersion })}
              />
              {activeTour.launchId !== null && (
                <activeTour.Controller
                  launchId={activeTour.launchId}
                  covered={covered}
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

      {/* Keep the loaded list and its height so returning never waits for a
          second saved-games request or scrolls again after user input. */}
      {(surface === "chooser" || activeTour?.priorSurface === "chooser") && (
        <div
          className="studio-welcome-shell"
          hidden={showTour}
          inert={showTour}
        >
          <header className="studio-header studio-welcome-header">
            <div className="studio-home-container header-content">
              <Brand />
              {(releaseVersion || chooserAccount) && (
                <nav className="account-nav" aria-label="Account">
                  {releaseVersion}
                  {chooserAccount}
                </nav>
              )}
            </div>
          </header>
          {!covered && !showTour && (
            <ConnectionStrip hostClassName="studio-container" />
          )}
          <main className="studio-preview studio-home studio-home-container">
            <div className="studio-home-heading">{homeHeading}</div>
            {sourceError && <ErrorState title={sourceError} />}
            {SavedChooser ? (
              <SavedChooser
                onOpening={cancelTourRequest}
                open={openSaved}
                onCounts={onCounts}
                startBlock={startBlock}
                archivedDeepLink={archivedLink}
                onClearArchivedDeepLink={() => {
                  setArchivedLink(null);
                  routeSaved(undefined);
                  writeRoute();
                }}
              />
            ) : (
              startBlock
            )}
            <footer className="studio-preview-start-footer">
              <div className="studio-welcome-footer-meta">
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
                <a className="studio-home-verify" href="/verify">
                  Verify an archive offline
                </a>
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
                    <rect
                      width="512"
                      height="512"
                      rx="112"
                      fill="var(--color-install-background)"
                    />
                    <rect
                      x="6"
                      y="6"
                      width="500"
                      height="500"
                      rx="106"
                      fill="none"
                      stroke="var(--color-install-frame)"
                      strokeWidth="14"
                    />
                    <path
                      d="M168 214V298a88 88 0 0 0 176 0V172"
                      fill="none"
                      stroke="var(--color-install-mark)"
                      strokeWidth="40"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle
                      cx="344"
                      cy="158"
                      r="56"
                      fill="var(--color-install-background)"
                    />
                    <circle
                      cx="344"
                      cy="158"
                      r="42"
                      fill="var(--color-install-sun)"
                    />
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
          {!showTour && <ToastHost />}
          {newGame && newGameSource && surface === "chooser" && !covered && (
            <NewGameDialog
              sources={newGameChoices}
              initial={newGameSource}
              opener={newGame}
              onCancel={() => setNewGame(null)}
              onCreate={(source, name) => {
                setNewGame(null);
                start({ ...source, name });
              }}
            />
          )}
        </div>
      )}
    </TourHostContext.Provider>
  );
}
