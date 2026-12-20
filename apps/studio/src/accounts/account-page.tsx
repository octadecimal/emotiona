import { useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Account } from "../auth/client";
import { changePassword } from "./client";
import { minutes } from "./shared";
import { AccountPageFrame } from "./views";
import "./accounts.css";

const MAX_PASSWORD_BYTES = 1024;

type Field = "current" | "next" | "confirm";

type Outcome =
  | { readonly kind: "changed" }
  | {
      readonly kind: "error";
      readonly message: string;
      readonly field?: Field | undefined;
    };

export function AccountPage({
  account,
  onBack,
}: {
  account: Account;
  onBack: () => void;
}) {
  const current = useRef<HTMLInputElement>(null);
  const next = useRef<HTMLInputElement>(null);
  const confirm = useRef<HTMLInputElement>(null);
  const messageId = useId();
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  function fail(message: string, field?: Field) {
    setOutcome({ kind: "error", message, field });
    if (field) ({ current, next, confirm })[field].current?.focus();
  }

  function errorFor(field?: Field) {
    return outcome?.kind === "error" && outcome.field === field
      ? outcome.message
      : null;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const currentPassword = current.current?.value ?? "";
    const newPassword = next.current?.value ?? "";
    const confirmation = confirm.current?.value ?? "";
    if (newPassword === "") return fail("Enter a new password.", "next");
    if (new TextEncoder().encode(newPassword).length > MAX_PASSWORD_BYTES) {
      return fail("Use at most 1024 bytes.", "next");
    }
    if (newPassword !== confirmation) {
      return fail("The new passwords do not match.", "confirm");
    }
    setPending(true);
    setOutcome(null);
    const result = await changePassword(currentPassword, newPassword);
    setPending(false);
    switch (result.kind) {
      case "changed":
        for (const input of [current, next, confirm]) {
          if (input.current) input.current.value = "";
        }
        setOutcome({ kind: "changed" });
        return;
      case "incorrect":
        fail("The current password is incorrect.", "current");
        current.current?.select();
        return;
      case "invalid":
        return fail("Use a password of 1-1024 bytes.", "next");
      case "conflict":
        return fail(
          "Your password or account changed elsewhere. Sign in again to continue.",
        );
      case "limited":
        return fail(
          `Too many attempts. Try again in ${minutes(result.retryAfterSeconds)}.`,
        );
      case "failed":
        return fail(
          "The password was not changed. Check the connection and try again.",
        );
    }
  }

  return (
    <AccountPageFrame
      title="Your account"
      onBack={onBack}
      className="account-page-personal"
      subtitle={
        <p className="ui-label account-identity">
          Signed in as <strong>{account.username}</strong> ·{" "}
          {account.role === "root" ? "Root" : "Member"}
        </p>
      }
    >
      <section className="ui-panel account-password">
        <h2 className="ui-heading">Change password</h2>
        <form
          className="account-form"
          onSubmit={(event) => void submit(event)}
          noValidate
        >
          <div className="account-field">
            <label htmlFor="current-password">Current password</label>
            <input
              ref={current}
              id="current-password"
              className="ui-field"
              type="password"
              autoComplete="current-password"
              aria-invalid={Boolean(errorFor("current"))}
              aria-describedby={errorFor("current") ? messageId : undefined}
            />
            {errorFor("current") && (
              <p id={messageId} className="ui-field-error" role="alert">
                {errorFor("current")}
              </p>
            )}
          </div>
          <div className="account-field">
            <label htmlFor="new-password">New password</label>
            <input
              ref={next}
              id="new-password"
              className="ui-field"
              type="password"
              autoComplete="new-password"
              aria-invalid={Boolean(errorFor("next"))}
              aria-describedby={errorFor("next") ? messageId : undefined}
            />
            {errorFor("next") && (
              <p id={messageId} className="ui-field-error" role="alert">
                {errorFor("next")}
              </p>
            )}
          </div>
          <div className="account-field">
            <label htmlFor="confirm-password">Confirm new password</label>
            <input
              ref={confirm}
              id="confirm-password"
              className="ui-field"
              type="password"
              autoComplete="new-password"
              aria-invalid={Boolean(errorFor("confirm"))}
              aria-describedby={errorFor("confirm") ? messageId : undefined}
            />
            {errorFor("confirm") && (
              <p id={messageId} className="ui-field-error" role="alert">
                {errorFor("confirm")}
              </p>
            )}
          </div>
          {errorFor() && (
            <p id={messageId} className="account-error" role="alert">
              {errorFor()}
            </p>
          )}
          {outcome?.kind === "changed" && (
            <p id={messageId} className="account-status" role="status">
              <span
                className="ui-status"
                aria-hidden="true"
                data-status="passed"
              />
              Password changed. Your other sessions were signed out.
            </p>
          )}
          <button
            className="button button-primary account-submit"
            type="submit"
            disabled={pending}
          >
            {pending ? "Changing…" : "Change password"}
          </button>
        </form>
      </section>
    </AccountPageFrame>
  );
}
