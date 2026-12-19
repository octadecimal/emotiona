import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccountPage } from "../accounts/account-page";
import { AccountsPage } from "../accounts/accounts-page";
import { fetchAccount, onUnauthenticated, signOut } from "./client";
import type { Account } from "./client";
import { useGenerationSelection } from "../generation/selection";
import { useSyncMotionAttribute } from "../preferences";
import { StudioPreviewHost } from "../studio-preview/host";
import { linesStudioPath, linkedGame } from "../studio-preview/entry";
import { studioPreviewRegistry } from "../studio-preview/production";
import { RunHistory } from "../studio-preview/run-history";
import type { RunHistoryProps } from "../studio-preview/run-history";
import { createPreviewPersistence } from "../studio-preview/saved-history";
import { ReleaseUpdate } from "../release-history/release-update";
import { ReleaseVersion } from "../release-history/release-version";
import { AccountButton, AccountsButton, SignOutButton } from "../views";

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
  if (selection?.owner !== props.owner) return <RunHistory {...props} />;
  return <RunHistory {...props} onVerifiedRun={selection.select} />;
}

export function AuthGate() {
  useSyncMotionAttribute();
  const [state, setState] = useState<State>({ kind: "checking" });
  const [signOutFailed, setSignOutFailed] = useState(false);
  const signOutPending = useRef(false);
  const [accountView, setAccountView] = useState<"account" | "accounts" | null>(
    null,
  );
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
      <main className="sign-in">
        <p className="sign-in-error" role="alert">
          Emotiona could not be reached. Check the connection and reload.
        </p>
      </main>
    );
  }
  if (state.kind === "checking") {
    return <main aria-busy="true" aria-label="Checking your session" />;
  }
  return (
    <>
      {signOutFailed && (
        <p className="auth-banner" role="alert">
          Sign-out failed. Check the connection and try again.
        </p>
      )}
      <div hidden={accountView !== null} inert={accountView !== null}>
        <StudioPreviewHost
          key={state.account.username}
          registry={studioPreviewRegistry}
          viewer={state.account.username}
          entryPath={window.location.pathname}
          directPath={linesStudioPath}
          releaseVersion={<ReleaseVersion onOpenChange={setChangelogOpen} />}
          renderReleaseUpdate={(safe) => (
            <ReleaseUpdate
              safe={safe && accountView === null && !changelogOpen}
            />
          )}
          chooserAccount={
            <>
              {state.account.role === "root" && (
                <AccountsButton onClick={() => setAccountView("accounts")} />
              )}
              <AccountButton
                username={state.account.username}
                onClick={() => setAccountView("account")}
              />
              <SignOutButton
                username={state.account.username}
                onClick={handleSignOut}
              />
            </>
          }
          {...(persistence && { persistence })}
        />
      </div>
      {accountView === "account" && (
        <AccountPage
          account={state.account}
          onBack={() => setAccountView(null)}
        />
      )}
      {accountView === "accounts" && (
        <AccountsPage
          account={state.account}
          onBack={() => setAccountView(null)}
        />
      )}
    </>
  );
}
