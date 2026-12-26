import { panelClassName } from "@slotbench/ui/panel";
import { Button } from "@slotbench/ui/button";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import { AccountTopBar } from "./account-top-bar";
import type { AccountGameContext } from "./account-top-bar";
import type { ShellAccountActions } from "./shell";
import { Brand } from "../brand";
import { fetchAccount, onUnauthenticated, signOut } from "../auth/client";
import type { Account } from "../auth/client";
import { useGenerationSelection } from "../runs/selection";
import { useSyncMotionAttribute } from "../preferences";
import {
  ConnectionStrip,
  useConnectionObserver,
} from "../stage-kit/connection-strip";
import { ErrorState } from "@slotbench/ui/error-state";
import { StudioHost } from "./host";
import { linesStudioPath, linkedGame } from "./entry";
import { LazyBoundary, ViewFailure, ViewLoading } from "./lazy-boundary";
import { onDemand } from "./on-demand";
import { studioRegistry } from "./production";
import type { RunHistoryProps } from "./run-history";
import { createPreviewPersistence } from "./saved-history";

const LazyRunHistory = lazy(async () => ({
  default: (await import("./run-history")).RunHistory,
}));
import { ReleaseUpdate } from "../release-history/release-update";
import { ReleaseVersion } from "../release-history/release-version";
import {
  AccountButton,
  AccountPageFrame,
  AccountsButton,
  SignOutButton,
} from "../accounts/views";

type AccountRoute = "account" | "accounts" | "operations";

function readAccountRoute(): AccountRoute | null {
  const { pathname, search } = window.location;
  const page =
    new URLSearchParams(search).get("account-page") ??
    pathname.replace(/^\/|\/$/gu, "");
  return page === "account" || page === "accounts" || page === "operations"
    ? page
    : null;
}

const accountPages = {
  account: {
    title: "Your account",
    view: onDemand(
      async () => (await import("../accounts/account-page")).AccountPage,
    ),
  },
  accounts: {
    title: "Accounts",
    view: onDemand(
      async () => (await import("../accounts/accounts-page")).AccountsPage,
    ),
  },
};

type State =
  | { readonly kind: "checking" }
  | { readonly kind: "unreachable" }
  | { readonly kind: "signed-in"; readonly account: Account };

function leaveForSignIn(expired: boolean) {
  const { pathname, search } = window.location;
  const params: string[] = [];
  if (expired) params.push("expired=1");
  if (pathname + search !== "/") {
    params.push(`next=${encodeURIComponent(pathname + search)}`);
  }
  window.location.replace(
    params.length > 0 ? `/sign-in?${params.join("&")}` : "/sign-in",
  );
}

// An old /games/<id> link opens that game's Studio draft, unless a draft or share
// parameter already says what to open. The path always moves too, so a closed or
// failed game can't come back on reload.
function openLinkedGameInStudio() {
  const { pathname, search } = window.location;
  const id = linkedGame(pathname);
  if (!id) return;
  const params = new URLSearchParams(search);
  // Loaders ignore empty values, so those choose nothing.
  if (!params.get("studio-draft") && !params.get("studio-share"))
    params.set("studio-draft", id);
  window.history.replaceState(
    window.history.state,
    "",
    `${linesStudioPath}?${params.toString()}`,
  );
}

function PreviewRunHistory(props: RunHistoryProps) {
  const selection = useGenerationSelection();
  return (
    <Suspense fallback={null}>
      {selection?.owner !== props.owner ? (
        <LazyRunHistory {...props} />
      ) : (
        <LazyRunHistory {...props} onVerifiedRun={selection.select} />
      )}
    </Suspense>
  );
}

function AccountView({
  page,
  account,
  onBack,
  phone,
  onAdminTabChange,
}: {
  page: AccountRoute;
  account: Account;
  onBack: () => void;
  phone: boolean;
  onAdminTabChange: (tab: "accounts" | "operations") => void;
}) {
  const { title: pageTitle, view } =
    accountPages[page === "account" ? page : "accounts"];
  const title = page === "operations" ? "Operations" : pageTitle;
  return (
    <LazyBoundary
      view={view}
      loading={
        <AccountPageFrame title={title} onBack={onBack}>
          <ViewLoading name={title} />
        </AccountPageFrame>
      }
      failure={(retry) => (
        <AccountPageFrame title={title} onBack={onBack}>
          <ViewFailure retry={retry} />
        </AccountPageFrame>
      )}
    >
      {(Page) => (
        <Page
          account={account}
          onBack={onBack}
          phone={phone}
          initialTab={page === "operations" ? "operations" : "accounts"}
          onTabChange={onAdminTabChange}
        />
      )}
    </LazyBoundary>
  );
}

export function AuthGate() {
  useSyncMotionAttribute();
  const [state, setState] = useState<State>({ kind: "checking" });
  useConnectionObserver(state.kind === "signed-in");
  const [signOutFailed, setSignOutFailed] = useState(false);
  const signOutPending = useRef(false);
  const [accountView, setAccountView] = useState(readAccountRoute);
  const [accountSurface, setAccountSurface] = useState<HTMLDivElement | null>(
    null,
  );
  const phone = usePhoneLayout();

  function openAccountPage(page: AccountRoute | null) {
    const url = new URL(window.location.href);
    if (/^\/(account|accounts|operations)\/?$/u.test(url.pathname))
      url.pathname = "/";
    if (page) url.searchParams.set("account-page", page);
    else url.searchParams.delete("account-page");
    window.history.replaceState(window.history.state, "", url);
    setAccountView(page);
    if (page === null)
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        const target = document.querySelector<HTMLElement>(
          ".studio-shell:not([hidden]) .studio-shell-avatar, .studio-shell-ptop button[aria-label=More], .studio-welcome-header .account-nav-button",
        );
        if (target && !target.closest("[hidden]")) target.focus();
      });
  }
  const [changelogOpen, setChangelogOpen] = useState(false);
  const viewer = state.kind === "signed-in" ? state.account.username : null;
  const persistence = useMemo(
    () =>
      viewer === null
        ? undefined
        : createPreviewPersistence(viewer, PreviewRunHistory),
    [viewer],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchAccount(controller.signal).then(
      (account) => {
        if (controller.signal.aborted) return;
        if (account) {
          openLinkedGameInStudio();
          setState({ kind: "signed-in", account });
        } else leaveForSignIn(false);
      },
      () => {
        if (!controller.signal.aborted) setState({ kind: "unreachable" });
      },
    );
    return () => controller.abort();
  }, []);

  useEffect(
    () =>
      onUnauthenticated(() => {
        setState({ kind: "checking" });
        leaveForSignIn(true);
      }),
    [],
  );

  const handleSignOut = useCallback(() => {
    if (signOutPending.current) return;
    signOutPending.current = true;
    setSignOutFailed(false);
    signOut().then(
      () => window.location.assign("/sign-in?signed-out=1"),
      () => {
        signOutPending.current = false;
        setSignOutFailed(true);
      },
    );
  }, []);

  if (state.kind === "unreachable") {
    return (
      <div className="sign-in-page">
        <header className="sign-in-top">
          <Brand />
        </header>
        <main className="sign-in">
          <div className={panelClassName({ className: "sign-in-panel" })}>
            <ErrorState
              title="Emotiona could not be reached. Check the connection and reload."
              actions={
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => window.location.reload()}
                >
                  Reload
                </Button>
              }
            />
          </div>
        </main>
      </div>
    );
  }
  if (state.kind === "checking") {
    return <main aria-busy="true" aria-label="Checking your session" />;
  }
  const shellAccount: ShellAccountActions = {
    username: state.account.username,
    role: state.account.role === "root" ? "root" : "member",
    onOpenAccount: () => openAccountPage("account"),
    ...(state.account.role === "root"
      ? { onOpenAccounts: () => openAccountPage("accounts") }
      : {}),
    onSignOut: handleSignOut,
  };
  const releaseVersion = <ReleaseVersion onOpenChange={setChangelogOpen} />;

  function renderAccountSurface(
    game?: AccountGameContext,
    requestWelcome?: () => void,
    requestSignOut: (trigger?: HTMLElement | null) => void = handleSignOut,
  ) {
    if (!accountView || !accountSurface || state.kind !== "signed-in")
      return null;
    const onBack = () => openAccountPage(null);
    return createPortal(
      <div
        className={`studio-preview studio-account-shell${phone ? " is-phone" : " is-desktop"}`}
      >
        <AccountTopBar
          game={game}
          account={shellAccount}
          phone={phone}
          releaseVersion={releaseVersion}
          onRequestSignOut={game?.onRequestSignOut ?? requestSignOut}
          onBack={onBack}
          onGoToWelcome={() => {
            onBack();
            requestWelcome?.();
          }}
        />
        <ConnectionStrip hostClassName="studio-container" />
        <AccountView
          key={accountView === "account" ? "account" : "admin"}
          page={accountView}
          onAdminTabChange={openAccountPage}
          account={state.account}
          phone={phone}
          onBack={onBack}
        />
      </div>,
      accountSurface,
    );
  }

  return (
    <>
      {signOutFailed && (
        <div className="studio-container studio-sign-out-alert">
          <div
            className={panelClassName({
              className: panelClassName({ part: "body" }),
            })}
          >
            <ErrorState title="Sign-out failed. Check the connection and try again." />
          </div>
        </div>
      )}
      <div hidden={accountView !== null} inert={accountView !== null}>
        <StudioHost
          key={state.account.username}
          registry={studioRegistry}
          viewer={state.account.username}
          covered={accountView !== null}
          entryPath={window.location.pathname}
          directPath={linesStudioPath}
          releaseVersion={releaseVersion}
          {...(accountView !== null && { renderCovered: renderAccountSurface })}
          renderReleaseUpdate={(safe) => (
            <ReleaseUpdate
              safe={safe && accountView === null && !changelogOpen}
            />
          )}
          shellAccount={shellAccount}
          chooserAccount={(requestSignOut) => (
            <>
              {state.account.role === "root" && (
                <AccountsButton onClick={() => openAccountPage("accounts")} />
              )}
              <AccountButton
                username={state.account.username}
                onClick={() => openAccountPage("account")}
              />
              <SignOutButton
                username={state.account.username}
                onClick={(event) => requestSignOut(event.currentTarget)}
              />
            </>
          )}
          {...(persistence && { persistence })}
        />
      </div>
      <div ref={setAccountSurface} />
    </>
  );
}
