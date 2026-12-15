import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Brand } from "../views";
import { signIn } from "./client";
import type { Account } from "./client";

export type Notice = "expired" | "signed-out";
type Problem = "invalid" | "limited" | "failed" | "unreachable";

const notices: Record<Notice, string> = {
  expired: "Your session ended. Sign in again to continue.",
  "signed-out": "You signed out.",
};

function minutes(seconds: number): string {
  const count = Math.max(1, Math.ceil(seconds / 60));
  return `${count} ${count === 1 ? "minute" : "minutes"}`;
}

interface SignInProps {
  notice?: Notice | undefined;
  unreachable?: boolean;
  onSignedIn: (account: Account) => void;
}

export function SignIn({
  notice,
  unreachable = false,
  onSignedIn,
}: SignInProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(
    unreachable ? "unreachable" : null,
  );
  const [retryAfter, setRetryAfter] = useState(60);

  useEffect(() => {
    (notice ? username.current : heading.current)?.focus();
  }, [notice]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const name = username.current?.value ?? "";
    const secret = password.current?.value ?? "";
    setSubmitting(true);
    setProblem(null);
    const result = await signIn(name, secret);
    if (result.kind === "signed-in") {
      onSignedIn(result.account);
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
            : null;

  return (
    <>
      <header className="studio-header">
        <div className="studio-container header-content">
          <Brand />
        </div>
      </header>
      <main className="sign-in">
        <section className="sign-in-card">
          <h1 ref={heading} tabIndex={-1}>
            Sign in to Emotiona Studio
          </h1>
          <p className="sign-in-lead">
            Emotiona Studio is private. Use the account you were given.
          </p>
          {notice && (
            <p className="sign-in-notice" role="status">
              {notices[notice]}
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
          </form>
        </section>
      </main>
    </>
  );
}
