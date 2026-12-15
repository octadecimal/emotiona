import { useCallback, useEffect, useRef, useState } from "react";
import { Studio } from "../studio";
import { fetchAccount, onUnauthenticated, signOut } from "./client";
import type { Account } from "./client";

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

export function AuthGate() {
  const [state, setState] = useState<State>({ kind: "checking" });
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const signOutPending = useRef(false);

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
        setState({ kind: "checking" });
        leaveForSignIn(true);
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
  return (
    <>
      {signOutFailed && (
        <p className="auth-banner" role="alert">
          Sign-out failed. Check the connection and try again.
        </p>
      )}
      <Studio
        account={state.account}
        onSignOut={handleSignOut}
        signingOut={signingOut}
      />
    </>
  );
}
