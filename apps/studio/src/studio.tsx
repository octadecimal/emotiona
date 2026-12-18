import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { MouseEvent } from "react";
import { useHookstate } from "@hookstate/core";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useRouterState,
} from "@tanstack/react-router";
import { CreateGameDialog, DiscardDialog } from "./dialogs";
import { createSessionGame } from "./session";
import type { SessionGame } from "./session";
import type { Account } from "./auth/client";
import { Brand } from "./brand";
import { StudioHelp } from "./help/studio-help";
import { ReleaseVersion } from "./release-history/release-version";
import { ReleaseUpdate } from "./release-history/release-update";
import type { FileExportSource } from "./replay/replay";
import { AccountButton, AccountsButton, SignOutButton, Welcome } from "./views";
import { WorkspaceHeader } from "./workspace-header";
import { AccountPage } from "./accounts/account-page";
import { AccountsPage } from "./accounts/accounts-page";
import { Workspace } from "./workspace";
import type { WorkspaceRunActions } from "./workspace";
import { Sample } from "./tour/Sample";
import type { TourLaunch } from "./tour/catalog";
import { CopyRunDialog, GameBrowser } from "./games/game-views";
import { GameSettings } from "./games/game-settings";
import type { Visibility } from "./games/client";
import { linkedGame, useSavedGames } from "./games/use-saved-games";
import type { RecoveryAccess } from "./games/use-saved-games";
import { useStudioPreviewActivity } from "./studio-preview/host";
import { ConversionDialog } from "./legacy-conversion/conversion-dialog";
import "./games/saved-games.css";

type ExitAction = "new" | "welcome" | "sign-out";
type Modal =
  "create" | "open" | "discard-new" | "discard-welcome" | "discard-sign-out";

interface StudioSession {
  game: SessionGame | null;
  create: (event: MouseEvent<HTMLButtonElement>) => void;
  explore: () => void;
  tour: (event: MouseEvent<HTMLButtonElement>) => void;
  registerExport: (source: FileExportSource | null) => void;
  onReplayOpenChange: (open: boolean) => void;
  welcome: ReturnType<typeof useSavedGames> | null;
  onBrowse: (event: MouseEvent<HTMLButtonElement>) => void;
}

const StudioContext = createContext<StudioSession | null>(null);
interface AccountSession {
  account: Account | undefined;
  onSignOut: (() => void) | undefined;
  signingOut: boolean;
  savedGames: boolean;
  legacyHome: string | undefined;
  suspended: boolean;
  registerRecovery: ((access: RecoveryAccess | null) => void) | undefined;
}

const AccountContext = createContext<AccountSession>({
  account: undefined,
  onSignOut: undefined,
  signingOut: false,
  savedGames: false,
  legacyHome: undefined,
  suspended: false,
  registerRecovery: undefined,
});
const RunActionsContext = createContext<WorkspaceRunActions | undefined>(
  undefined,
);

function useStudio() {
  const studio = useContext(StudioContext);
  if (!studio) throw new Error("Studio routes require the session layout");
  return studio;
}

function StudioLayout() {
  const {
    account,
    onSignOut,
    signingOut,
    savedGames,
    legacyHome,
    suspended,
    registerRecovery,
  } = useContext(AccountContext);
  const session = useHookstate<SessionGame | null>(null);
  const temporary = session.get({ noproxy: true });
  const [modal, setModal] = useState<Modal | null>(null);
  const [sessionOnlyDirty, setSessionOnlyDirty] = useState(false);
  const [createAttempted, setCreateAttempted] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [blockedExit, setBlockedExit] = useState<{
    gameId: string;
    action: ExitAction;
  } | null>(null);
  const exitRecovery = useRef<HTMLParagraphElement>(null);
  const [linked, setLinked] = useState(() =>
    savedGames ? linkedGame(window.location.pathname) : null,
  );
  const [tourLaunch, setTourLaunch] = useState<TourLaunch | null>(null);
  const touring = tourLaunch !== null;
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [replayOpen, setReplayOpen] = useState(false);
  const [conversion, setConversion] = useState<{
    runId: string | null;
    gameId: string;
    trigger: HTMLButtonElement;
  } | null>(null);
  const tourReturn = useRef<{
    trigger: HTMLButtonElement;
    x: number;
    y: number;
  } | null>(null);
  const trigger = useRef<(() => HTMLButtonElement | null) | null>(null);
  const transitioning = useRef(false);
  const returningFromExample = useRef(false);
  const activeExport = useRef<FileExportSource | null>(null);
  const [discardExport, setDiscardExport] = useState<FileExportSource | null>(
    null,
  );
  const registerExport = useCallback((source: FileExportSource | null) => {
    activeExport.current = source;
  }, []);
  const navigate = rootRoute.useNavigate();
  const runActions = useContext(RunActionsContext);
  const onWorkspace = useRouterState({
    select: ({ location }) => location.pathname === "/workspace",
  });
  const onWelcome = useRouterState({
    select: ({ location, status }) =>
      location.pathname === "/" && status === "idle",
  });
  const saved = useSavedGames(
    account?.username,
    savedGames,
    (id) => {
      window.history.replaceState(null, "", `/games/${id}`);
      trigger.current = null;
      session.set(null);
      setLinked(null);
      setSessionOnlyDirty(false);
      setBlockedExit(null);
      setModal(null);
      void navigate({ to: "/workspace", replace: true });
    },
    () => {
      window.history.replaceState(null, "", legacyHome ?? "/");
      setLinked(null);
      if (!temporary) void navigate({ to: "/", replace: true });
    },
    registerRecovery,
  );
  const game = temporary ?? saved.entry?.game ?? null;
  const { active: previewActive, legacyVisible } = useStudioPreviewActivity();
  useEffect(() => {
    if (!legacyVisible || suspended) setConversion(null);
  }, [legacyVisible, suspended]);
  const prepareConversion = useCallback(
    () => saved.controller.flush(),
    [saved.controller],
  );
  const setSymbolWork = useCallback(
    (dirty: boolean) => {
      setSessionOnlyDirty(dirty);
      saved.controller.setSessionOnlyWork(dirty);
    },
    [saved.controller],
  );

  // Saving a draft does not recover open editors, comparisons, or playback.
  // Keep updates deferred while the workspace is open, even behind account pages.
  const refreshSafe =
    onWelcome &&
    !game &&
    !previewActive &&
    !touring &&
    !modal &&
    !changelogOpen &&
    !helpOpen &&
    !replayOpen &&
    !linked &&
    !saved.pending &&
    !suspended &&
    !leaving &&
    !signingOut;
  const workspace = useRef<HTMLDivElement>(null);
  const wasOnWorkspace = useRef(onWorkspace);

  // The workspace stays mounted behind the account pages so its runs and
  // views survive; coming back refocuses its heading like a fresh visit.
  useEffect(() => {
    if (onWorkspace && !wasOnWorkspace.current) {
      workspace.current?.querySelector("h1")?.focus();
    }
    wasOnWorkspace.current = onWorkspace;
  }, [onWorkspace]);

  useLayoutEffect(() => {
    if (touring || !tourReturn.current) return;
    const previous = tourReturn.current;
    tourReturn.current = null;
    previous.trigger.focus({ preventScroll: true });
    window.scrollTo({ left: previous.x, top: previous.y, behavior: "instant" });
  }, [touring]);

  useLayoutEffect(() => {
    if (temporary || !returningFromExample.current) return;
    returningFromExample.current = false;
    workspace.current?.querySelector<HTMLHeadingElement>("h1")?.focus();
  }, [temporary]);

  function openGame(kind: SessionGame["kind"], name: string) {
    trigger.current = null;
    session.set(createSessionGame(kind, name));
    setModal(null);
    void navigate({ to: "/workspace", replace: true });
  }

  function returnToWelcome() {
    trigger.current = null;
    setModal(null);
    session.set(null);
    if (savedGames) {
      if (linkedGame(window.location.pathname)) {
        window.history.replaceState(null, "", legacyHome ?? "/");
      }
      setLinked(null);
      setSessionOnlyDirty(false);
    }
    void navigate({ to: "/", replace: true });
  }

  async function exitSaved(action: ExitAction, discard = false) {
    if (leaving || saved.pending || signingOut) return;
    setLeaving(true);
    try {
      const ready =
        discard ||
        (saved.controller.getSnapshot().phase !== "locked" &&
          (await saved.controller.flush()));
      if (!ready) {
        const current = saved.controller.getSnapshot();
        if (!ownerActive && current.phase === "open") {
          setBlockedExit({ gameId: current.game.gameId, action });
        }
        return;
      }
      if (action === "new") {
        setCreateAttempted(false);
        saved.clearError();
        setModal("create");
      } else if (action === "sign-out") {
        setModal(null);
        onSignOut?.();
      } else if (await saved.leave(discard)) {
        returnToWelcome();
      }
    } finally {
      setLeaving(false);
    }
  }

  function requestExit(
    action: ExitAction,
    source: HTMLButtonElement | (() => HTMLButtonElement | null),
  ) {
    trigger.current = typeof source === "function" ? source : () => source;
    if (temporary && action === "welcome" && saved.entry) {
      returningFromExample.current = true;
      setBlockedExit(null);
      session.set(null);
      return;
    }
    if (
      savedGames &&
      (saved.entry || action === "sign-out") &&
      !sessionOnlyDirty
    ) {
      void exitSaved(action);
    } else if (game?.kind === "personal" || sessionOnlyDirty) {
      setDiscardExport(activeExport.current);
      setModal(
        action === "new"
          ? "discard-new"
          : action === "welcome"
            ? "discard-welcome"
            : "discard-sign-out",
      );
    } else if (action === "sign-out") {
      onSignOut?.();
    } else if (action === "new") {
      setCreateAttempted(false);
      saved.clearError();
      setModal("create");
    } else {
      returnToWelcome();
    }
  }

  function confirmExit() {
    setDiscardExport(null);
    if (savedGames && sessionOnlyDirty) {
      const action =
        modal === "discard-sign-out"
          ? "sign-out"
          : modal === "discard-new"
            ? "new"
            : "welcome";
      if (action === "new") transitioning.current = true;
      setModal(null);
      void exitSaved(action);
    } else if (modal === "discard-sign-out") {
      setModal(null);
      onSignOut?.();
    } else if (modal === "discard-new") {
      transitioning.current = true;
      setModal("create");
    } else {
      returnToWelcome();
    }
  }

  function restoreFocus(event: Event) {
    event.preventDefault();
    if (transitioning.current) {
      transitioning.current = false;
      return;
    }
    trigger.current?.()?.focus({ preventScroll: true });
    trigger.current = null;
  }

  function startTour(launch: TourLaunch, button: HTMLButtonElement) {
    tourReturn.current = {
      trigger: button,
      x: window.scrollX,
      y: window.scrollY,
    };
    setTourLaunch(launch);
  }

  const studio = {
    game,
    create: (event: MouseEvent<HTMLButtonElement>) =>
      requestExit("new", event.currentTarget),
    explore: () => openGame("example", "Solar Ridge"),
    tour: (event: MouseEvent<HTMLButtonElement>) =>
      startTour("full", event.currentTarget),
    registerExport,
    onReplayOpenChange: setReplayOpen,
    welcome: savedGames && !linked ? saved : null,
    onBrowse: (event: MouseEvent<HTMLButtonElement>) => {
      const button = event.currentTarget;
      trigger.current = () => button;
      saved.clearError();
      setModal("open");
    },
  };
  const owner = saved.entry?.kind === "owner" ? saved.entry : null;
  const copyRunId = saved.copyRunId;
  const reader = saved.reader;
  const ownerActive =
    onWorkspace &&
    !touring &&
    !temporary &&
    !suspended &&
    !signingOut &&
    saved.state.phase !== "locked";
  const ownerState =
    owner &&
    saved.state.phase === "open" &&
    owner.game.id === saved.state.game.gameId &&
    saved.state.game.owner === account?.username
      ? saved.state
      : null;
  const showExitRecovery =
    !ownerActive &&
    !touring &&
    !suspended &&
    !signingOut &&
    ownerState?.dirty &&
    ownerState.game.gameId === blockedExit?.gameId;
  useEffect(() => {
    if (showExitRecovery) exitRecovery.current?.focus();
  }, [showExitRecovery, blockedExit]);
  useEffect(() => {
    if (ownerActive) setBlockedExit(null);
  }, [ownerActive]);
  const gameIdentity =
    ownerActive && ownerState ? (
      <GameSettings
        key={ownerState.epoch}
        state={ownerState}
        controller={saved.controller}
        actionTaken={saved.installOwner}
        sessionOnly={sessionOnlyDirty}
        onRename={(title, operationId) =>
          saved.renameCurrent(title, operationId)
        }
        onSetArchived={(archived, options) =>
          saved.setCurrentArchived(archived, options)
        }
        onDuplicate={(options) => saved.duplicateCurrent(options)}
        onDelete={async (operationId) => {
          const receipt = await saved.deleteCurrent(operationId);
          if (receipt) returnToWelcome();
          return receipt;
        }}
      />
    ) : null;
  const workspaceHeaderActive =
    onWorkspace && !touring && !suspended && Boolean(game);
  const goToAccount = () => void navigate({ to: "/account" });
  const goToAccounts = () => void navigate({ to: "/accounts" });
  const goHome = (event: MouseEvent<HTMLButtonElement>) =>
    requestExit("welcome", event.currentTarget);
  const recheckSignOut = useEffectEvent((event: BeforeUnloadEvent) => {
    if (sessionOnlyDirty && !signingOut) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  useEffect(() => {
    if (!sessionOnlyDirty) return;
    const listener = (event: BeforeUnloadEvent) => recheckSignOut(event);
    window.addEventListener("beforeunload", listener);
    return () => window.removeEventListener("beforeunload", listener);
  }, [sessionOnlyDirty]);

  const content = (
    <>
      {!workspaceHeaderActive && !touring && (
        <header className="studio-header">
          <div className="studio-container header-content">
            <Brand onClick={goHome} />
            {(account || onSignOut) && (
              <nav aria-label="Account" className="account-nav">
                {account && !suspended && (
                  <ReleaseVersion onOpenChange={setChangelogOpen} />
                )}
                {account && !suspended && (
                  <StudioHelp onOpenChange={setHelpOpen} />
                )}
                {account?.role === "root" && (
                  <AccountsButton onClick={goToAccounts} />
                )}
                {account && (
                  <AccountButton
                    username={account.username}
                    onClick={goToAccount}
                  />
                )}
                {onSignOut && (
                  <SignOutButton
                    username={account?.username}
                    onClick={(event) =>
                      requestExit("sign-out", event.currentTarget)
                    }
                  />
                )}
              </nav>
            )}
          </div>
        </header>
      )}
      {account && legacyVisible && <ReleaseUpdate safe={refreshSafe} />}
      {showExitRecovery && (
        <div className="studio-container">
          <div className="saved-work-notice">
            <p role="alert" ref={exitRecovery} tabIndex={-1}>
              {blockedExit?.action === "sign-out"
                ? "Couldn’t sign out."
                : "Couldn’t leave the game."}{" "}
              Return to your saved game and open Game settings to recover
              pending changes.
            </p>
            {!onWorkspace && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => void navigate({ to: "/workspace" })}
              >
                {temporary ? "Return to example" : "Return to game"}
              </button>
            )}
          </div>
        </div>
      )}
      <div hidden={touring} inert={touring}>
        {linked && onWelcome ? (
          <main className="studio-container">
            <h1>Open game</h1>
            {saved.failure ? (
              <div className="saved-work-notice">
                <p role="alert">{saved.failure}</p>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void saved.open(linked)}
                >
                  Retry open
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={returnToWelcome}
                >
                  Return to Welcome
                </button>
              </div>
            ) : (
              <p role="status">Opening saved game…</p>
            )}
          </main>
        ) : (
          <Outlet />
        )}
      </div>
      {saved.entry && (
        <div
          ref={temporary ? null : workspace}
          hidden={!ownerActive}
          inert={!ownerActive}
        >
          {saved.failure && !modal && (
            <p className="auth-banner" role="alert">
              {saved.failure}
            </p>
          )}
          {legacyHome && owner && !temporary && (
            <div className="studio-container">
              <button
                type="button"
                className="button button-secondary"
                onClick={(event) =>
                  setConversion({
                    gameId: owner.game.id,
                    runId: null,
                    trigger: event.currentTarget,
                  })
                }
              >
                Preview saved draft conversion
              </button>
            </div>
          )}
          <Workspace
            key={
              owner
                ? `${owner.initial.epoch}:${
                    ownerState &&
                    (ownerState.game.archivedAt !== null ||
                      ownerState.contentIssue?.kind === "archived" ||
                      ownerState.visibilityIssue?.kind === "archived")
                      ? "archived"
                      : "active"
                  }`
                : `${saved.entry.game.id}:${reader?.detail.publicRevision}`
            }
            game={saved.entry.game}
            saved={saved.workspace}
            onConvertRun={
              legacyHome && !temporary
                ? (runId, trigger) => {
                    const gameId = saved.entry?.game.id;
                    if (gameId) setConversion({ gameId, runId, trigger });
                  }
                : undefined
            }
            onSessionOnlyChange={owner ? setSymbolWork : undefined}
            actions={runActions}
            registerExport={temporary ? undefined : registerExport}
            active={ownerActive}
          />
        </div>
      )}
      {conversion && account && legacyVisible && !suspended && (
        <ConversionDialog
          key={JSON.stringify([conversion.gameId, conversion.runId])}
          viewer={account.username}
          {...(owner && { prepareSource: prepareConversion })}
          gameId={conversion.gameId}
          runId={conversion.runId}
          trigger={conversion.trigger}
          onClose={() => setConversion(null)}
        />
      )}
      {temporary && (
        <div
          ref={workspace}
          hidden={!onWorkspace || touring}
          inert={!onWorkspace || touring}
        >
          <Workspace
            key={temporary.id}
            game={temporary}
            actions={runActions}
            registerExport={registerExport}
            active={onWorkspace && !touring && !suspended && !signingOut}
          />
        </div>
      )}
      {tourLaunch && !suspended && (
        <Sample launch={tourLaunch} onReturn={() => setTourLaunch(null)} />
      )}
      {modal === "create" && !suspended && (
        <CreateGameDialog
          onCancel={() => setModal(null)}
          onCreate={(name, visibility: Visibility) => {
            if (savedGames) {
              setCreateAttempted(true);
              void saved.create(name, visibility);
            } else openGame("personal", name);
          }}
          onCloseAutoFocus={restoreFocus}
          saved={savedGames}
          busy={saved.pending}
          failure={createAttempted ? saved.failure : null}
          onRetry={
            createAttempted && saved.failure
              ? () => void saved.retryOpen()
              : undefined
          }
        />
      )}
      {modal === "open" && !suspended && (
        <GameBrowser
          client={saved.client}
          connect={saved.connect}
          onOpen={(id) => void saved.open(id)}
          onClose={() => setModal(null)}
          onCloseAutoFocus={restoreFocus}
          busy={saved.pending}
          failure={saved.failure}
          accountUsername={account?.username}
        />
      )}
      {reader && copyRunId && !suspended && (
        <CopyRunDialog
          prepare={(visibility) =>
            saved.client.prepare(reader.context, {
              type: "copyRun",
              operationId: crypto.randomUUID(),
              gameId: reader.game.id,
              expectedRevision: reader.detail.publicRevision,
              runId: copyRunId,
              visibility,
            })
          }
          send={saved.copy}
          onClose={saved.closeCopy}
        />
      )}
      {!suspended &&
        (modal === "discard-new" ||
          modal === "discard-welcome" ||
          modal === "discard-sign-out") && (
          <DiscardDialog
            action={
              modal === "discard-new"
                ? "new"
                : modal === "discard-welcome"
                  ? "welcome"
                  : "sign-out"
            }
            gameName={game?.name}
            onCancel={() => {
              setModal(null);
              setDiscardExport(null);
            }}
            onConfirm={confirmExit}
            exportSource={discardExport}
            temporaryChanges={sessionOnlyDirty}
            onCloseAutoFocus={restoreFocus}
          />
        )}
    </>
  );
  return (
    <StudioContext.Provider value={studio}>
      <WorkspaceHeader
        active={workspaceHeaderActive}
        game={game}
        gameIdentity={gameIdentity}
        onHome={goHome}
        onReturn={temporary && saved.entry ? goHome : undefined}
        onNewGame={
          !saved.reader || temporary
            ? (source) => requestExit("new", source)
            : undefined
        }
        onTour={startTour}
        account={account}
        suspended={suspended}
        onAccount={goToAccount}
        onAccounts={goToAccounts}
        onSignOut={
          onSignOut ? (source) => requestExit("sign-out", source) : undefined
        }
        onHelpOpenChange={setHelpOpen}
        onExplore={ownerActive && saved.entry ? studio.explore : undefined}
        onChangelogOpenChange={setChangelogOpen}
      >
        {content}
      </WorkspaceHeader>
    </StudioContext.Provider>
  );
}

const rootRoute = createRootRoute({ component: StudioLayout });

const welcomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: function WelcomeRoute() {
    const { create, explore, tour, welcome, onBrowse, onReplayOpenChange } =
      useStudio();
    return (
      <Welcome
        onCreate={create}
        onExplore={explore}
        onTour={tour}
        onReplayOpenChange={onReplayOpenChange}
        onOpen={welcome ? onBrowse : undefined}
        notice={
          welcome && welcome.failure && !welcome.pending
            ? welcome.failure
            : undefined
        }
      />
    );
  },
});

const workspaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/workspace",
  component: () => null,
});

function useBackToStudio() {
  const { game } = useStudio();
  const navigate = rootRoute.useNavigate();
  return () => void navigate({ to: game ? "/workspace" : "/" });
}

const accountsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/accounts",
  component: function AccountsRoute() {
    const { account } = useContext(AccountContext);
    const back = useBackToStudio();
    return account ? <AccountsPage account={account} onBack={back} /> : null;
  },
});

const accountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/account",
  component: function AccountRoute() {
    const { account } = useContext(AccountContext);
    const back = useBackToStudio();
    return account ? <AccountPage account={account} onBack={back} /> : null;
  },
});

const routeTree = rootRoute.addChildren([
  welcomeRoute,
  workspaceRoute,
  accountsRoute,
  accountRoute,
]);

function createStudioRouter() {
  return createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createStudioRouter>;
  }
}

export function Studio({
  actions,
  account,
  onSignOut,
  signingOut = false,
  savedGames = false,
  legacyHome,
  suspended = false,
  registerRecovery,
}: {
  actions?: WorkspaceRunActions;
  account?: Account;
  onSignOut?: () => void;
  signingOut?: boolean;
  savedGames?: boolean;
  legacyHome?: string;
  suspended?: boolean;
  registerRecovery?: (access: RecoveryAccess | null) => void;
} = {}) {
  const [router] = useState(createStudioRouter);
  return (
    <AccountContext.Provider
      value={{
        account,
        onSignOut,
        signingOut,
        savedGames,
        legacyHome,
        suspended,
        registerRecovery,
      }}
    >
      <RunActionsContext.Provider value={actions}>
        <RouterProvider router={router} />
      </RunActionsContext.Provider>
    </AccountContext.Provider>
  );
}
