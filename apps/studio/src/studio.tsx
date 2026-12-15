import {
  createContext,
  useCallback,
  useContext,
  useEffect,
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
import type { ReplaySource } from "./targets/service";
import {
  AccountButton,
  AccountsButton,
  SignOutButton,
  Welcome,
  WorkspaceActions,
} from "./views";
import { AccountPage } from "./accounts/account-page";
import { AccountsPage } from "./accounts/accounts-page";
import { Workspace } from "./workspace";
import type { WorkspaceRunActions } from "./workspace";
import { Sample } from "./tour/Sample";

type ExitAction = "new" | "welcome" | "sign-out";
type Modal = "create" | "discard-new" | "discard-welcome" | "discard-sign-out";

interface StudioSession {
  game: SessionGame | null;
  create: (event: MouseEvent<HTMLButtonElement>) => void;
  explore: () => void;
  tour: (event: MouseEvent<HTMLButtonElement>) => void;
  registerExport: (source: ReplaySource | null) => void;
  onReplayOpenChange: (open: boolean) => void;
}

const StudioContext = createContext<StudioSession | null>(null);
interface AccountSession {
  account: Account | undefined;
  onSignOut: (() => void) | undefined;
  signingOut: boolean;
}

const AccountContext = createContext<AccountSession>({
  account: undefined,
  onSignOut: undefined,
  signingOut: false,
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
  const { account, onSignOut, signingOut } = useContext(AccountContext);
  const session = useHookstate<SessionGame | null>(null);
  const game = session.get({ noproxy: true });
  const [modal, setModal] = useState<Modal | null>(null);
  const [touring, setTouring] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [replayOpen, setReplayOpen] = useState(false);
  const tourReturn = useRef<{
    trigger: HTMLButtonElement;
    x: number;
    y: number;
  } | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const transitioning = useRef(false);
  const activeExport = useRef<ReplaySource | null>(null);
  const [discardExport, setDiscardExport] = useState<ReplaySource | null>(null);
  const registerExport = useCallback((source: ReplaySource | null) => {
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
  // Games, including the sample's free-play session, have no exact recovery.
  const refreshSafe =
    onWelcome &&
    !game &&
    !touring &&
    !modal &&
    !changelogOpen &&
    !helpOpen &&
    !replayOpen &&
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
    void navigate({ to: "/", replace: true });
  }

  function requestExit(
    action: ExitAction,
    event: MouseEvent<HTMLButtonElement>,
  ) {
    trigger.current = event.currentTarget;
    if (game?.kind === "personal") {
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
      setModal("create");
    } else {
      returnToWelcome();
    }
  }

  function confirmExit() {
    setDiscardExport(null);
    if (modal === "discard-sign-out") {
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
    trigger.current?.focus();
    trigger.current = null;
  }

  const studio = {
    game,
    create: (event: MouseEvent<HTMLButtonElement>) => requestExit("new", event),
    explore: () => openGame("example", "Solar Ridge"),
    tour: (event: MouseEvent<HTMLButtonElement>) => {
      tourReturn.current = {
        trigger: event.currentTarget,
        x: window.scrollX,
        y: window.scrollY,
      };
      setTouring(true);
    },
    registerExport,
    onReplayOpenChange: setReplayOpen,
  };

  return (
    <StudioContext.Provider value={studio}>
      <header className="studio-header" hidden={touring} inert={touring}>
        <div className="studio-container header-content">
          <Brand onClick={(event) => requestExit("welcome", event)} />
          {game && (
            <WorkspaceActions
              game={game}
              onWelcome={(event) => requestExit("welcome", event)}
              onCreate={studio.create}
              onTour={studio.tour}
            />
          )}
          {(account || onSignOut) && (
            <nav aria-label="Account" className="account-nav">
              {account && <ReleaseVersion onOpenChange={setChangelogOpen} />}
              {account && <StudioHelp onOpenChange={setHelpOpen} />}
              {account?.role === "root" && (
                <AccountsButton
                  onClick={() => void navigate({ to: "/accounts" })}
                />
              )}
              {account && (
                <AccountButton
                  username={account.username}
                  onClick={() => void navigate({ to: "/account" })}
                />
              )}
              {onSignOut && (
                <SignOutButton
                  username={account?.username}
                  onClick={(event) => requestExit("sign-out", event)}
                />
              )}
            </nav>
          )}
        </div>
      </header>
      {account && <ReleaseUpdate safe={refreshSafe} />}
      <div hidden={touring} inert={touring}>
        <Outlet />
      </div>
      {game && (
        <div ref={workspace} hidden={!onWorkspace || touring} inert={touring}>
          <Workspace
            key={game.id}
            game={game}
            actions={runActions}
            registerExport={registerExport}
            active={onWorkspace && !touring}
          />
        </div>
      )}
      {touring && <Sample onReturn={() => setTouring(false)} />}
      {modal === "create" && (
        <CreateGameDialog
          onCancel={() => setModal(null)}
          onCreate={(name) => openGame("personal", name)}
          onCloseAutoFocus={restoreFocus}
        />
      )}
      {(modal === "discard-new" ||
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
          onCloseAutoFocus={restoreFocus}
        />
      )}
    </StudioContext.Provider>
  );
}

const rootRoute = createRootRoute({ component: StudioLayout });

const welcomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: function WelcomeRoute() {
    const { create, explore, tour, onReplayOpenChange } = useStudio();
    return (
      <Welcome
        onCreate={create}
        onExplore={explore}
        onTour={tour}
        onReplayOpenChange={onReplayOpenChange}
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
}: {
  actions?: WorkspaceRunActions;
  account?: Account;
  onSignOut?: () => void;
  signingOut?: boolean;
} = {}) {
  const [router] = useState(createStudioRouter);
  return (
    <AccountContext.Provider value={{ account, onSignOut, signingOut }}>
      <RunActionsContext.Provider value={actions}>
        <RouterProvider router={router} />
      </RunActionsContext.Provider>
    </AccountContext.Provider>
  );
}
