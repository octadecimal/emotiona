import { useCallback, useEffect, useState } from "react";
import { Studio } from "../studio";
import { fetchAccount, onUnauthenticated, safeNext, signOut } from "./client";
import type { Account } from "./client";
import { SignIn } from "./sign-in";
import type { Notice } from "./sign-in";

type State =
  | { readonly kind: "checking" }
  | {
      readonly kind: "signed-out";
      readonly notice?: Notice | undefined;
      readonly unreachable?: boolean;
    }
  | { readonly kind: "signed-in"; readonly account: Account };

const SIGN_IN_PATH = "/sign-in";

function onSignInPage(): boolean {
  return window.location.pathname === SIGN_IN_PATH;
}

function currentNext(): string | null {
  return new URLSearchParams(window.location.search).get("next");
}

function goToSignIn() {
  if (onSignInPage()) return;
  const path = window.location.pathname + window.location.search;
  const url =
    path === "/"
      ? SIGN_IN_PATH
      : `${SIGN_IN_PATH}?next=${encodeURIComponent(path)}`;
  window.history.replaceState(null, "", url);
}

export function AuthGate() {
  const [state, setState] = useState<State>({ kind: "checking" });
  const [signOutFailed, setSignOutFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchAccount(controller.signal).then(
      (account) => {
        if (controller.signal.aborted) return;
        if (account) {
          if (onSignInPage()) {
            window.history.replaceState(null, "", safeNext(currentNext()));
          }
          setState({ kind: "signed-in", account });
          return;
        }
        const signedOut =
          onSignInPage() &&
          new URLSearchParams(window.location.search).has("signed-out");
        goToSignIn();
        setState({
          kind: "signed-out",
          notice: signedOut ? "signed-out" : undefined,
        });
      },
      () => {
        if (controller.signal.aborted) return;
        goToSignIn();
        setState({ kind: "signed-out", unreachable: true });
      },
    );
    return () => controller.abort();
  }, []);

  useEffect(
    () =>
      onUnauthenticated(() => {
        setState((previous) => {
          if (previous.kind !== "signed-in") return previous;
          goToSignIn();
          return { kind: "signed-out", notice: "expired" };
        });
      }),
    [],
  );

  const signedIn = useCallback((account: Account) => {
    window.history.replaceState(null, "", safeNext(currentNext()));
    setState({ kind: "signed-in", account });
  }, []);

  const handleSignOut = useCallback(() => {
    setSignOutFailed(false);
    signOut().then(
      () => window.location.assign("/sign-in?signed-out=1"),
      () => setSignOutFailed(true),
    );
  }, []);

  if (state.kind === "checking") {
    return <main aria-busy="true" aria-label="Checking your session" />;
  }
  if (state.kind === "signed-out") {
    return (
      <SignIn
        notice={state.notice}
        unreachable={state.unreachable === true}
        onSignedIn={signedIn}
      />
    );
  }
  return (
    <>
      {signOutFailed && (
        <p className="auth-banner" role="alert">
          Sign-out failed. Check the connection and try again.
        </p>
      )}
      <Studio account={state.account} onSignOut={handleSignOut} />
    </>
  );
}
