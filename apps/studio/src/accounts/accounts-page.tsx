import * as AlertDialog from "@radix-ui/react-alert-dialog";
import * as Dialog from "@radix-ui/react-dialog";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import type { Account } from "../auth/client";
import { createMember, listAccounts } from "./client";
import type { AdminError, AdminResult, ManagedAccount } from "./client";
import { resetPassword, revokeSessions, setAccountDisabled } from "./client";
import { OpsDashboard } from "./ops-dashboard";
import { AccountPageFrame } from "./views";

const FORBIDDEN_MESSAGE = "Only the root account can manage accounts.";

const ADD_ERRORS: Partial<Record<AdminError, string>> = {
  invalid_username:
    "Use 1-32 characters of a-z, 0-9, '.', '_' or '-', starting with a letter or digit.",
  invalid_password: "Use a password of 1-1024 bytes.",
  username_taken: "That username is already taken.",
};

type Load =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly accounts: readonly ManagedAccount[] };

type Message = { readonly kind: "status" | "error"; readonly text: string };
type Confirm = {
  readonly kind: "disable" | "reset";
  readonly username: string;
};

function sessionsText(count: number): string {
  if (count === 0) return "Not signed in";
  return count === 1
    ? "Signed in on 1 device"
    : `Signed in on ${count} devices`;
}

function replaceAccount(
  accounts: readonly ManagedAccount[],
  updated: ManagedAccount,
): readonly ManagedAccount[] {
  return accounts.map((account) =>
    account.username === updated.username ? updated : account,
  );
}

function sortAccounts(
  accounts: readonly ManagedAccount[],
): readonly ManagedAccount[] {
  return [...accounts].sort((a, b) =>
    a.role === b.role
      ? a.username.localeCompare(b.username)
      : a.role === "root"
        ? -1
        : 1,
  );
}

export function AccountsPage({
  account,
  onBack,
}: {
  account: Account;
  onBack: () => void;
}) {
  if (account.role !== "root") {
    return (
      <AccountPageFrame title="Accounts" onBack={onBack}>
        <p className="account-error" role="alert">
          {FORBIDDEN_MESSAGE}
        </p>
      </AccountPageFrame>
    );
  }
  return <RootAccounts onBack={onBack} />;
}

type AdminTab = "accounts" | "operations";

function RootAccounts({ onBack }: { onBack: () => void }) {
  const [activeTab, setActiveTab] = useState<AdminTab>("accounts");
  const tabsId = useId();
  const accountsTabRef = useRef<HTMLButtonElement>(null);
  const operationsTabRef = useRef<HTMLButtonElement>(null);
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [forbidden, setForbidden] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  // Each row has at most one request in flight, so its answers cannot arrive
  // out of order; other rows stay usable meanwhile.
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const pending = useRef(new Set<string>());
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const inflight = useRef<AbortController | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    loaded.current = load.kind === "ready";
  }, [load]);

  // Starting a newer load, or applying a mutation result, supersedes any
  // list request still in flight so a stale response cannot overwrite it.
  const reload = useCallback(() => {
    inflight.current?.abort();
    const controller = new AbortController();
    inflight.current = controller;
    setLoad({ kind: "loading" });
    void listAccounts(controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) setLoad({ kind: "ready", accounts: result.value });
      else if (result.error === "forbidden") setForbidden(true);
      else setLoad({ kind: "failed" });
    });
  }, []);

  useEffect(() => {
    reload();
    return () => inflight.current?.abort();
  }, [reload]);

  // Merges a mutation result into the list, or refetches if it is not loaded.
  function merge(
    change: (accounts: readonly ManagedAccount[]) => readonly ManagedAccount[],
  ) {
    if (!loaded.current) {
      reload();
      return;
    }
    inflight.current?.abort();
    setLoad((state) =>
      state.kind === "ready"
        ? { kind: "ready", accounts: change(state.accounts) }
        : state,
    );
  }

  function update(updated: ManagedAccount) {
    merge((accounts) => replaceAccount(accounts, updated));
  }

  function add(added: ManagedAccount) {
    merge((accounts) =>
      sortAccounts([
        ...accounts.filter(({ username }) => username !== added.username),
        added,
      ]),
    );
  }

  // Runs one row action. Returns the error, or null when it succeeded.
  async function act(
    username: string,
    run: () => Promise<AdminResult<ManagedAccount>>,
    done: string,
  ): Promise<AdminError | null> {
    if (pending.current.has(username)) return "failed";
    pending.current.add(username);
    setBusy(new Set(pending.current));
    setMessage(null);
    const result = await run();
    pending.current.delete(username);
    setBusy(new Set(pending.current));
    if (result.ok) {
      update(result.value);
      setMessage({ kind: "status", text: done });
      return null;
    }
    switch (result.error) {
      case "forbidden":
        setForbidden(true);
        break;
      case "invalid_password":
        break;
      case "root_protected":
        setMessage({
          kind: "error",
          text: "The root account cannot be changed here.",
        });
        break;
      case "account_not_found":
        setMessage({ kind: "error", text: `${username} no longer exists.` });
        reload();
        break;
      default:
        setMessage({ kind: "error", text: "That change failed. Try again." });
    }
    return result.error;
  }

  const selectTab = useCallback((next: AdminTab, focusTab = false) => {
    setActiveTab(next);
    if (focusTab) {
      const target =
        next === "accounts" ? accountsTabRef.current : operationsTabRef.current;
      target?.focus();
    }
  }, []);

  const handleTabKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      switch (event.key) {
        case "ArrowRight":
        case "ArrowLeft":
          event.preventDefault();
          selectTab(activeTab === "accounts" ? "operations" : "accounts", true);
          break;
        case "Home":
          event.preventDefault();
          selectTab("accounts", true);
          break;
        case "End":
          event.preventDefault();
          selectTab("operations", true);
          break;
        default:
          break;
      }
    },
    [activeTab, selectTab],
  );

  const handleForbidden = useCallback(() => setForbidden(true), []);

  if (forbidden) {
    return (
      <AccountPageFrame title="Accounts" onBack={onBack}>
        <p className="account-error" role="alert">
          {FORBIDDEN_MESSAGE}
        </p>
      </AccountPageFrame>
    );
  }

  const accountsTabId = `${tabsId}-tab-accounts`;
  const accountsPanelId = `${tabsId}-panel-accounts`;
  const operationsTabId = `${tabsId}-tab-operations`;
  const operationsPanelId = `${tabsId}-panel-operations`;

  return (
    <AccountPageFrame
      title="Accounts"
      onBack={onBack}
      {...(activeTab === "operations" ? { className: "account-page-ops" } : {})}
    >
      <div className="admin-tabs" role="tablist" aria-label="Admin sections">
        <button
          ref={accountsTabRef}
          id={accountsTabId}
          className="admin-tab"
          type="button"
          role="tab"
          aria-selected={activeTab === "accounts"}
          aria-controls={accountsPanelId}
          tabIndex={activeTab === "accounts" ? 0 : -1}
          onClick={() => selectTab("accounts")}
          onKeyDown={handleTabKeyDown}
        >
          Accounts
        </button>
        <button
          ref={operationsTabRef}
          id={operationsTabId}
          className="admin-tab"
          type="button"
          role="tab"
          aria-selected={activeTab === "operations"}
          aria-controls={operationsPanelId}
          tabIndex={activeTab === "operations" ? 0 : -1}
          onClick={() => selectTab("operations")}
          onKeyDown={handleTabKeyDown}
        >
          Operations
        </button>
      </div>
      {activeTab === "accounts" ? (
        <div
          id={accountsPanelId}
          role="tabpanel"
          aria-labelledby={accountsTabId}
        >
          <AddMember
            onAdded={(added) => {
              add(added);
              setMessage({
                kind: "status",
                text: `Added ${added.username}.`,
              });
            }}
            onForbidden={handleForbidden}
          />
          {message && (
            <p
              className={
                message.kind === "error" ? "account-error" : "account-status"
              }
              role={message.kind === "error" ? "alert" : "status"}
            >
              {message.text}
            </p>
          )}
          <section className="account-section">
            <h2>All accounts</h2>
            {load.kind === "loading" && (
              <p className="account-placeholder" aria-busy="true">
                Loading accounts…
              </p>
            )}
            {load.kind === "failed" && (
              <div className="account-load-failed">
                <p className="account-error" role="alert">
                  Accounts could not be loaded.
                </p>
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={() => reload()}
                >
                  Retry
                </button>
              </div>
            )}
            {load.kind === "ready" && (
              <ul className="account-list" aria-label="Accounts">
                {load.accounts.map((row) => (
                  <AccountRow
                    key={row.username}
                    account={row}
                    busy={busy.has(row.username)}
                    onDisable={() =>
                      setConfirm({ kind: "disable", username: row.username })
                    }
                    onEnable={() =>
                      void act(
                        row.username,
                        () => setAccountDisabled(row.username, false),
                        `Enabled ${row.username}.`,
                      )
                    }
                    onReset={() =>
                      setConfirm({ kind: "reset", username: row.username })
                    }
                    onRevoke={() =>
                      void act(
                        row.username,
                        () => revokeSessions(row.username),
                        `Signed out ${row.username} everywhere.`,
                      )
                    }
                  />
                ))}
              </ul>
            )}
          </section>
          {confirm?.kind === "disable" && (
            <DisableDialog
              username={confirm.username}
              onCancel={() => setConfirm(null)}
              onConfirm={() => {
                const { username } = confirm;
                setConfirm(null);
                void act(
                  username,
                  () => setAccountDisabled(username, true),
                  `Disabled ${username}.`,
                );
              }}
            />
          )}
          {confirm?.kind === "reset" && (
            <ResetDialog
              username={confirm.username}
              onCancel={() => setConfirm(null)}
              onReset={async (password) => {
                const { username } = confirm;
                const error = await act(
                  username,
                  () => resetPassword(username, password),
                  `Reset the password for ${username}.`,
                );
                if (error !== "invalid_password") {
                  setConfirm((open) =>
                    open?.kind === "reset" && open.username === username
                      ? null
                      : open,
                  );
                }
                return error;
              }}
            />
          )}
        </div>
      ) : (
        <div
          id={operationsPanelId}
          role="tabpanel"
          aria-labelledby={operationsTabId}
        >
          <OpsDashboard onForbidden={handleForbidden} />
        </div>
      )}
    </AccountPageFrame>
  );
}

function AddMember({
  onAdded,
  onForbidden,
}: {
  onAdded: (account: ManagedAccount) => void;
  onForbidden: () => void;
}) {
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await createMember(
      username.current?.value ?? "",
      password.current?.value ?? "",
    );
    setPending(false);
    if (result.ok) {
      if (username.current) username.current.value = "";
      if (password.current) password.current.value = "";
      onAdded(result.value);
    } else if (result.error === "forbidden") {
      onForbidden();
    } else {
      setError(
        ADD_ERRORS[result.error] ?? "The member was not added. Try again.",
      );
    }
  }

  return (
    <section className="account-section">
      <h2>Add a member</h2>
      <form
        className="account-form"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <div className="name-field">
          <label htmlFor="member-username">Username</label>
          <input
            ref={username}
            id="member-username"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={error !== null}
            aria-describedby={error ? errorId : undefined}
          />
        </div>
        <div className="name-field">
          <label htmlFor="member-password">Initial password</label>
          <input
            ref={password}
            id="member-password"
            type="password"
            autoComplete="new-password"
          />
        </div>
        {error && (
          <p id={errorId} className="account-error" role="alert">
            {error}
          </p>
        )}
        <button
          className="button button-primary account-submit"
          type="submit"
          disabled={pending}
        >
          {pending ? "Adding…" : "Add member"}
        </button>
      </form>
    </section>
  );
}

function formatLoginTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString();
}

function AccountRow({
  account,
  busy,
  onDisable,
  onEnable,
  onReset,
  onRevoke,
}: {
  account: ManagedAccount;
  busy: boolean;
  onDisable: () => void;
  onEnable: () => void;
  onReset: () => void;
  onRevoke: () => void;
}) {
  const { username, recentLogins } = account;
  const root = account.role === "root";
  return (
    <li className="account-row">
      <div className="account-row-main">
        <div className="account-summary">
          <strong className="account-name">{username}</strong>
          <span className="account-badge">{root ? "Root" : "Member"}</span>
          <span
            className={`account-state${account.disabled ? " account-state-disabled" : ""}`}
          >
            {account.disabled ? "Disabled" : "Active"}
          </span>
          <span className="account-sessions">
            {sessionsText(account.sessions)}
          </span>
        </div>
        {root ? (
          <p className="account-note">
            Change this account's password from Your account.
          </p>
        ) : (
          <div className="account-actions">
            {account.disabled ? (
              <button
                className="button button-secondary"
                type="button"
                aria-label={`Enable ${username}`}
                disabled={busy}
                onClick={onEnable}
              >
                Enable
              </button>
            ) : (
              <button
                className="button button-secondary"
                type="button"
                aria-label={`Disable ${username}`}
                disabled={busy}
                onClick={onDisable}
              >
                Disable
              </button>
            )}
            <button
              className="button button-secondary"
              type="button"
              aria-label={`Reset password for ${username}`}
              disabled={busy}
              onClick={onReset}
            >
              Reset password
            </button>
            <button
              className="button button-secondary"
              type="button"
              aria-label={`Sign out ${username} everywhere`}
              disabled={busy || account.sessions === 0}
              onClick={onRevoke}
            >
              Sign out everywhere
            </button>
          </div>
        )}
      </div>
      <details className="account-logins">
        <summary className="account-logins-toggle">
          {recentLogins.length === 0
            ? "No sessions recorded"
            : `Last ${recentLogins.length} ${recentLogins.length === 1 ? "session" : "sessions"}`}
        </summary>
        {recentLogins.length > 0 && (
          <div
            className="account-login-list"
            aria-label={`Recent sessions for ${username}`}
          >
            {recentLogins.map((login, index) => (
              <div
                key={`${login.loggedInAt}-${login.client}-${index}`}
                className="account-login-item"
              >
                <time
                  dateTime={new Date(login.loggedInAt * 1000).toISOString()}
                >
                  {formatLoginTime(login.loggedInAt)}
                </time>
                <span className="account-login-client">{login.client}</span>
              </div>
            ))}
          </div>
        )}
      </details>
    </li>
  );
}

function DisableDialog({
  username,
  onCancel,
  onConfirm,
}: {
  username: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="ui-scrim ui-confirm-scrim" />
        <AlertDialog.Content className="ui-dialog ui-dialog-sheet">
          <AlertDialog.Title className="ui-heading ui-dialog-title">
            Disable {username}?
          </AlertDialog.Title>
          <AlertDialog.Description className="ui-dialog-description">
            {username} is signed out everywhere and cannot sign in until you
            enable the account.
          </AlertDialog.Description>
          <div className="ui-dialog-actions">
            <AlertDialog.Cancel asChild>
              <button className="button button-secondary" type="button">
                Cancel
              </button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button
                className="button button-danger"
                type="button"
                onClick={(event) => {
                  event.preventDefault();
                  onConfirm();
                }}
              >
                Disable account
              </button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function ResetDialog({
  username,
  onCancel,
  onReset,
}: {
  username: string;
  onCancel: () => void;
  onReset: (password: string) => Promise<AdminError | null>;
}) {
  const password = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const [pending, setPending] = useState(false);
  const [invalid, setInvalid] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setInvalid(false);
    const error = await onReset(password.current?.value ?? "");
    setPending(false);
    if (error === "invalid_password") {
      setInvalid(true);
      password.current?.focus();
    }
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        // A reset in flight cannot be dismissed: its answer belongs here.
        if (!open && !pending) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="ui-scrim ui-confirm-scrim" />
        <Dialog.Content
          className="ui-dialog ui-dialog-sheet"
          onEscapeKeyDown={(event) => {
            if (pending) event.preventDefault();
          }}
        >
          <Dialog.Title className="ui-heading ui-dialog-title">
            Reset password for {username}
          </Dialog.Title>
          <Dialog.Description className="ui-dialog-description">
            {username} is signed out everywhere and signs in with the new
            password.
          </Dialog.Description>
          <form
            className="game-form"
            onSubmit={(event) => void submit(event)}
            noValidate
          >
            <div className="name-field">
              <label htmlFor="reset-password">New password</label>
              <input
                ref={password}
                id="reset-password"
                className="ui-field"
                type="password"
                autoComplete="new-password"
                aria-invalid={invalid}
                aria-describedby={invalid ? errorId : undefined}
              />
              {invalid && (
                <p id={errorId} className="ui-field-error" role="alert">
                  Use a password of 1-1024 bytes.
                </p>
              )}
            </div>
            <div className="ui-dialog-actions">
              <Dialog.Close asChild>
                <button
                  className="button button-secondary"
                  type="button"
                  disabled={pending}
                >
                  Cancel
                </button>
              </Dialog.Close>
              <button
                className="button button-primary"
                type="submit"
                disabled={pending}
              >
                {pending ? "Resetting…" : "Reset password"}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
