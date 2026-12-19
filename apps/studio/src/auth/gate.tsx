import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccountPage } from "../accounts/account-page";
import { AccountsPage } from "../accounts/accounts-page";
import { Studio } from "../studio";
import { fetchAccount, onUnauthenticated, signOut } from "./client";
import type { Account } from "./client";
import type { RecoveryAccess } from "../games/use-saved-games";
import { useGenerationSelection } from "../generation/selection";
import { useSyncMotionAttribute } from "../preferences";
import { SignIn } from "./sign-in";
import { StudioPreviewHost } from "../studio-preview/host";
import { linesEntry, linesStudioPath } from "../studio-preview/entry";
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

function PreviewRunHistory(props: RunHistoryProps) {
  const selection = useGenerationSelection();
  if (selection?.owner !== props.owner) return <RunHistory {...props} />;
  return <RunHistory {...props} onVerifiedRun={selection.select} />;
}

export function AuthGate() {
  useSyncMotionAttribute();
  const [state, setState] = useState<State>({ kind: "checking" });
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const signOutPending = useRef(false);
  const [recovering, setRecovering] = useState(false);
  const recovery = useRef<RecoveryAccess | null>(null);
  const [recoveryFailed, setRecoveryFailed] = useState(false);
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
  const registerRecovery = useCallback((access: RecoveryAccess | null) => {
    recovery.current = access;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchAccount(controller.signal).then(
      (account) => {
        if (controller.signal.aborted) return;
        if (account) setState({ kind: "signed-in", account });
        else leaveForSignIn(false);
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
        if (recovery.current?.lock()) {
          setRecovering(true);
        } else {
          setState({ kind: "checking" });
          leaveForSignIn(true);
        }
      }),
    [],
  );

  const handleSignOut = useCallback(() => {
    if (signOutPending.current) return;
    signOutPending.current = true;
    setSignOutFailed(false);
    setSigningOut(true);
    signOut().then(
      () => window.location.assign("/sign-in?signed-out=1"),
      () => {
        signOutPending.current = false;
        setSigningOut(false);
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
  async function resume(account: Account) {
    if (state.kind !== "signed-in") return;
    if (account.username !== state.account.username) {
      recovery.current?.abandon();
      window.history.replaceState(null, "", "/");
      setAccountView(null);
      setState({ kind: "signed-in", account });
      setRecovering(false);
      return;
    }
    if (await recovery.current?.resume(account.username)) {
      setRecovering(false);
      setRecoveryFailed(false);
    } else setRecoveryFailed(true);
  }

  return (
    <>
      {signOutFailed && (
        <p className="auth-banner" role="alert">
          Sign-out failed. Check the connection and try again.
        </p>
      )}
      <div
        hidden={recovering || accountView !== null}
        inert={recovering || accountView !== null}
      >
        <StudioPreviewHost
          key={state.account.username}
          registry={studioPreviewRegistry}
          viewer={state.account.username}
          entryPath={
            linesEntry(window.location.pathname, window.location.search)
              ? window.location.pathname
              : "/"
          }
          directEntry={linesEntry(
            window.location.pathname,
            window.location.search,
          )}
          directPath={linesStudioPath}
          releaseVersion={<ReleaseVersion onOpenChange={setChangelogOpen} />}
          renderReleaseUpdate={(safe) => (
            <ReleaseUpdate
              safe={
                safe && !recovering && accountView === null && !changelogOpen
              }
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
        >
          <Studio
            account={state.account}
            onSignOut={handleSignOut}
            signingOut={signingOut}
            savedGames
            legacyHome="/"
            suspended={recovering}
            registerRecovery={registerRecovery}
          />
        </StudioPreviewHost>
      </div>
      {accountView === "account" && !recovering && (
        <AccountPage
          account={state.account}
          onBack={() => setAccountView(null)}
        />
      )}
      {accountView === "accounts" && !recovering && (
        <AccountsPage
          account={state.account}
          onBack={() => setAccountView(null)}
        />
      )}
      {recovering && (
        <SignIn
          onRecovery={resume}
          recoveryFailed={recoveryFailed}
          onAbandon={() => {
            recovery.current?.abandon();
            window.location.replace("/");
          }}
        />
      )}
    </>
  );
}
