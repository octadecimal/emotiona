import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Brand } from "../brand";
import { useSyncMotionAttribute } from "../preferences";
import { FeatureShowcaseHero } from "../showcase/feature-showcase";
import {
  isWelcomeHandoffDestination,
  saveShowcaseHandoff,
} from "../showcase/handoff";
import type { ShowcasePlaybackSnapshot } from "../showcase/handoff";
import { fetchAccount, safeNext, signIn } from "./client";
import type { Account } from "./client";

type Notice = "expired" | "signed-out";
type Problem = "invalid" | "limited" | "failed" | "unreachable" | "cookies";

const SIGN_IN_PATH = "/sign-in";

const notices: Record<Notice, string> = {
  expired: "Your session ended. Sign in again to continue.",
  "signed-out": "You signed out.",
};

function minutes(seconds: number): string {
  const count = Math.max(1, Math.ceil(seconds / 60));
  return `${count} ${count === 1 ? "minute" : "minutes"}`;
}

// A page the service served in place of Studio keeps its own address as the
// destination; the sign-in address itself carries it in ?next.
function destination(): string {
  const { pathname, search } = window.location;
  return pathname === SIGN_IN_PATH
    ? safeNext(new URLSearchParams(search).get("next"))
    : pathname + search;
}

function noticeFromLocation(): Notice | undefined {
  const params = new URLSearchParams(window.location.search);
  if (params.get("expired") === "1") return "expired";
  if (params.get("signed-out") === "1") return "signed-out";
  return undefined;
}

export function SignIn({
  onRecovery,
  onAbandon,
  recoveryFailed = false,
}: {
  onRecovery?: (account: Account) => Promise<void>;
  onAbandon?: () => void;
  recoveryFailed?: boolean;
} = {}) {
  // Standalone /sign-in has no AuthGate above it, so it syncs the motion
  // attribute itself.
  useSyncMotionAttribute();
  const heading = useRef<HTMLHeadingElement>(null);
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const showcaseSnapshotRef = useRef<(() => ShowcasePlaybackSnapshot) | null>(
    null,
  );
  const errorId = useId();
  const [notice] = useState(() =>
    onRecovery ? "expired" : noticeFromLocation(),
  );
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [retryAfter, setRetryAfter] = useState(60);

  useEffect(() => {
    (notice ? username.current : heading.current)?.focus();
  }, [notice]);

  useEffect(() => {
    if (onRecovery) return;
    const controller = new AbortController();
    fetchAccount(controller.signal).then(
      (account) => {
        if (!controller.signal.aborted && account) {
          window.location.replace(destination());
        }
      },
      () => {
        if (!controller.signal.aborted) setProblem("unreachable");
      },
    );
    return () => controller.abort();
  }, [onRecovery]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const name = username.current?.value ?? "";
    const secret = password.current?.value ?? "";
    setSubmitting(true);
    setProblem(null);
    const result = await signIn(name, secret);
    if (result.kind === "signed-in") {
      // Navigate only when the browser really keeps the session cookie.
      const confirmed = await fetchAccount().catch(() => null);
      if (confirmed) {
        if (onRecovery) {
          await onRecovery(confirmed);
          setSubmitting(false);
          return;
        }
        const dest = destination();
        if (isWelcomeHandoffDestination(dest)) {
          saveShowcaseHandoff(showcaseSnapshotRef.current?.());
        }
        window.location.replace(dest);
        return;
      }
      setSubmitting(false);
      setProblem("cookies");
      return;
    }
    setSubmitting(false);
    if (result.kind === "limited") setRetryAfter(result.retryAfterSeconds);
    setProblem(result.kind);
    if (result.kind === "invalid") {
      password.current?.focus();
      password.current?.select();
    }
  }

  const message =
    problem === "invalid"
      ? "The username or password is incorrect."
      : problem === "limited"
        ? `Too many sign-in attempts. Try again in ${minutes(retryAfter)}.`
        : problem === "failed"
          ? "Sign-in failed. Check the connection and try again."
          : problem === "unreachable"
            ? "Emotiona could not be reached. Check the connection and reload."
            : problem === "cookies"
              ? "This browser did not keep the sign-in. Allow cookies for this site and try again."
              : null;

  const formContent = (
    <>
      <h1 ref={heading} tabIndex={-1}>
        <span className="sign-in-heading-lead">Sign in to</span>{" "}
        <span className="inline-block max-w-full whitespace-nowrap">
          Emotiona Studio
        </span>
      </h1>
      <p className="sign-in-lead">
        Emotiona Studio is private. Use the account you were given.
      </p>
      {notice && (
        <p className="sign-in-notice" role="status">
          {notices[notice]}
        </p>
      )}
      {onRecovery && (
        <p>
          Pending work is locked in this tab. Sign in to the same account to
          recover it.
        </p>
      )}
      {recoveryFailed && (
        <p role="alert">
          Pending work could not be recovered. Check the connection and try
          again.
        </p>
      )}
      <form className="sign-in-form" onSubmit={(e) => void submit(e)}>
        <div className="name-field">
          <label htmlFor="sign-in-username">Username</label>
          <input
            ref={username}
            id="sign-in-username"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
        </div>
        <div className="name-field">
          <label htmlFor="sign-in-password">Password</label>
          <input
            ref={password}
            id="sign-in-password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            aria-invalid={problem === "invalid"}
            aria-describedby={message ? errorId : undefined}
          />
        </div>
        {message && (
          <p id={errorId} className="sign-in-error" role="alert">
            {message}
          </p>
        )}
        <button
          className="button button-primary"
          type="submit"
          disabled={submitting}
        >
          {submitting ? "Signing in…" : "Sign in"}
        </button>
        {onAbandon && (
          <button
            type="button"
            className="button button-secondary"
            onClick={onAbandon}
          >
            Discard pending work
          </button>
        )}
      </form>
      {!onRecovery && (
        <div className="sign-in-verify-footer">
          <a className="sign-in-verify-link" href="/verify">
            Verify an archive offline →
          </a>
        </div>
      )}
    </>
  );

  return (
    <>
      <header className="studio-header">
        <div className="studio-container header-content">
          <Brand />
        </div>
      </header>
      {onRecovery ? (
        <main className="sign-in">
          <section className="sign-in-card">{formContent}</section>
        </main>
      ) : (
        <main className="sign-in sign-in-showcase">
          <FeatureShowcaseHero
            surface="sign-in"
            snapshotRef={showcaseSnapshotRef}
          >
            <div className="sign-in-panel">{formContent}</div>
          </FeatureShowcaseHero>
        </main>
      )}
    </>
  );
}
