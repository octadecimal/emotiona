import { dialogClassName, DialogActions } from "@slotbench/ui/dialog";
import { Status } from "@slotbench/ui/status";
import { FieldError } from "@slotbench/ui/field-error";
import { Field } from "@slotbench/ui/field";
import { Panel, panelClassName } from "@slotbench/ui/panel";
import { Button, buttonClassName } from "@slotbench/ui/button";
import { Chip } from "@slotbench/ui/chip";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import * as Dialog from "@radix-ui/react-dialog";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, MouseEvent } from "react";
import type { Account } from "../auth/client";
import { createMember, listAccounts } from "./client";
import type { AdminError, AdminResult, ManagedAccount } from "./client";
import { resetPassword, revokeSessions, setAccountDisabled } from "./client";
import { OpsDashboard } from "./ops-dashboard";
import { AccountInspector } from "./inspector";
import { AccountPageFrame, Icon } from "./views";
import "./accounts.css";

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
  phone = false,
  initialTab = "accounts",
  onTabChange,
}: {
  account: Account;
  onBack: () => void;
  phone?: boolean;
  initialTab?: AdminTab;
  onTabChange?: (tab: AdminTab) => void;
}) {
  if (account.role !== "root") {
    return (
      <AccountPageFrame
        title={initialTab === "operations" ? "Operations" : "Accounts"}
        onBack={onBack}
      >
        <p className="account-error" role="alert">
          {FORBIDDEN_MESSAGE}
        </p>
      </AccountPageFrame>
    );
  }
  return (
    <RootAccounts
      onBack={onBack}
      phone={phone}
      initialTab={initialTab}
      {...(onTabChange && { onTabChange })}
    />
  );
}

type AdminTab = "accounts" | "operations";

type Selection = { kind: "add" } | { kind: "account"; username: string };

function RootAccounts({
  onBack,
  phone,
  initialTab,
  onTabChange,
}: {
  onBack: () => void;
  phone: boolean;
  initialTab: AdminTab;
  onTabChange?: (tab: AdminTab) => void;
}) {
  const [localTab, setLocalTab] = useState(initialTab);
  const activeTab = onTabChange ? initialTab : localTab;
  const [selection, setSelection] = useState<Selection | null>(null);
  const inspectorTrigger = useRef<HTMLElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const confirmTrigger = useRef<HTMLElement>(null);
  const tabsId = useId();
  const [opsActionHost, setOpsActionHost] = useState<HTMLDivElement | null>(
    null,
  );
  const [opsInspectorHost, setOpsInspectorHost] =
    useState<HTMLDivElement | null>(null);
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
      if (result.ok) {
        setLoad({ kind: "ready", accounts: result.value });
        setSelection((item) =>
          item?.kind === "account" &&
          !result.value.some(({ username }) => username === item.username)
            ? null
            : item,
        );
      } else if (result.error === "forbidden") setForbidden(true);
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

  const selectTab = useCallback(
    (next: AdminTab, focusTab = false) => {
      if (onTabChange) onTabChange(next);
      else setLocalTab(next);
      setSelection(null);
      if (focusTab) {
        const target =
          next === "accounts"
            ? accountsTabRef.current
            : operationsTabRef.current;
        target?.focus();
      }
    },
    [onTabChange],
  );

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
      <AccountPageFrame
        title={activeTab === "operations" ? "Operations" : "Accounts"}
        onBack={onBack}
      >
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

  const accounts = load.kind === "ready" ? load.accounts : [];
  const selected =
    selection?.kind === "account"
      ? accounts.find((row) => row.username === selection.username)
      : undefined;
  const adding = selection?.kind === "add";
  const closeDetails = () => setSelection(null);
  const memberCount = accounts.filter(({ role }) => role === "member").length;
  const addAction = (
    <div className="account-dock">
      <Button
        ref={addButton}
        variant={adding || confirm?.kind === "reset" ? "secondary" : "primary"}
        type="button"
        aria-disabled={adding || confirm?.kind === "reset"}
        onClick={(event) => {
          if (adding || confirm?.kind === "reset") return;
          inspectorTrigger.current = event.currentTarget;
          setSelection({ kind: "add" });
        }}
      >
        <Icon size={14}>
          <path d="M12 5v14M5 12h14" />
        </Icon>
        Add member
      </Button>
    </div>
  );
  const tabs = (
    <div
      className={phone ? "admin-tabs ui-strip" : "admin-tabs ui-segments"}
      role="tablist"
      aria-label="Admin sections"
    >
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
  );
  const inspector = activeTab === "accounts" && (
    <AccountInspector
      title={adding ? "Add a member" : "Account"}
      phone={phone}
      trigger={inspectorTrigger}
      onClose={adding || selected ? closeDetails : undefined}
    >
      {adding ? (
        <AddMember
          onCancel={() => {
            closeDetails();
            if (!phone) addButton.current?.focus();
          }}
          onAdded={(added) => {
            add(added);
            setSelection((current) =>
              current?.kind === "add" ? null : current,
            );
            setMessage({ kind: "status", text: `Added ${added.username}.` });
            if (!phone) addButton.current?.focus();
          }}
          onForbidden={handleForbidden}
        />
      ) : selected ? (
        <AccountDetails
          key={selected.username}
          account={selected}
          busy={busy.has(selected.username)}
          onDisable={(event) => {
            confirmTrigger.current = event.currentTarget;
            setConfirm({ kind: "disable", username: selected.username });
          }}
          onEnable={() =>
            void act(
              selected.username,
              () => setAccountDisabled(selected.username, false),
              `Enabled ${selected.username}.`,
            )
          }
          onReset={(event) => {
            confirmTrigger.current = event.currentTarget;
            setConfirm({ kind: "reset", username: selected.username });
          }}
          onRevoke={() =>
            void act(
              selected.username,
              () => revokeSessions(selected.username),
              `Signed out ${selected.username} everywhere.`,
            )
          }
        />
      ) : load.kind === "ready" ? (
        <>
          <div>
            <p className="ui-eyebrow">Nothing selected</p>
            <h3 className="ui-heading">Accounts summary</h3>
          </div>
          <dl className="account-summary-stats">
            <div>
              <dt>Accounts</dt>
              <dd>{accounts.length}</dd>
            </div>
            <div>
              <dt>Members</dt>
              <dd>{memberCount}</dd>
            </div>
            <div>
              <dt>Disabled</dt>
              <dd>{accounts.filter(({ disabled }) => disabled).length}</dd>
            </div>
            <div>
              <dt>Signed in now</dt>
              <dd>{accounts.filter(({ sessions }) => sessions > 0).length}</dd>
            </div>
          </dl>
          <p className="ui-label">Select an account to manage it here.</p>
        </>
      ) : null}
    </AccountInspector>
  );
  function restoreConfirmFocus(event: Event) {
    event.preventDefault();
    const trigger = confirmTrigger.current;
    if (trigger?.isConnected && !trigger.matches(":disabled")) trigger.focus();
    else if (trigger?.isConnected)
      trigger.closest<HTMLElement>(".account-details")?.focus();
  }

  return (
    <AccountPageFrame
      title={activeTab === "accounts" ? "Accounts" : "Operations"}
      onBack={onBack}
      className={
        activeTab === "accounts" ? "account-page-admin" : "account-page-ops"
      }
      subtitle={
        <p className="ui-label">
          {activeTab === "operations"
            ? "Workers, storage and sign-ins on this server"
            : load.kind === "ready"
              ? `${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}${phone ? "" : memberCount === 0 ? " · the root account" : ` · ${memberCount} ${memberCount === 1 ? "member" : "members"} and the root account`}`
              : load.kind === "loading"
                ? "Loading accounts…"
                : null}
        </p>
      }
      before={phone ? tabs : null}
      afterTitle={phone ? null : tabs}
      action={
        activeTab === "accounts" ? (
          addAction
        ) : !phone ? (
          <div ref={setOpsActionHost} />
        ) : undefined
      }
      inspector={
        activeTab === "operations" && !phone ? (
          <div ref={setOpsInspectorHost} className="account-ops-inspector" />
        ) : (
          inspector
        )
      }
    >
      {activeTab === "accounts" ? (
        <div
          id={accountsPanelId}
          role="tabpanel"
          aria-labelledby={accountsTabId}
        >
          {message && (
            <p
              className={
                message.kind === "error" ? "account-error" : "account-status"
              }
              role={message.kind === "error" ? "alert" : "status"}
            >
              <Status status={message.kind === "error" ? "failed" : "passed"} />
              {message.text}
            </p>
          )}
          <Panel className="account-list-panel">
            <h2
              className={panelClassName({
                part: "header",
                className: "ui-heading account-list-heading",
              })}
            >
              All accounts
            </h2>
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
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => reload()}
                >
                  Try again
                </Button>
              </div>
            )}
            {load.kind === "ready" && (
              <>
                <div
                  className="account-grid account-grid-labels"
                  aria-hidden="true"
                >
                  <span>Account</span>
                  <span>Role</span>
                  <span>Status</span>
                  <span>Signed in</span>
                  <span>Last session</span>
                  <span />
                </div>
                <ul className="account-list" aria-label="Accounts">
                  {accounts.map((row) => (
                    <AccountRow
                      key={row.username}
                      account={row}
                      selected={selected?.username === row.username}
                      onSelect={(event) => {
                        inspectorTrigger.current = event.currentTarget;
                        setSelection({
                          kind: "account",
                          username: row.username,
                        });
                      }}
                    />
                  ))}
                </ul>
                {memberCount === 0 && (
                  <div className="account-empty">
                    <h3 className="ui-heading">No members yet</h3>
                    <p className="ui-label">
                      Add a member so that someone else can sign in to this
                      Studio.
                    </p>
                  </div>
                )}
              </>
            )}
          </Panel>
          {confirm?.kind === "disable" && (
            <DisableDialog
              username={confirm.username}
              onCancel={() => setConfirm(null)}
              onCloseAutoFocus={restoreConfirmFocus}
              onConfirm={() => {
                const { username } = confirm;
                setConfirm(null);
                void act(
                  username,
                  () => setAccountDisabled(username, true),
                  `Disabled ${username}.`,
                ).then((error) => {
                  if (!error && phone)
                    setSelection((current) =>
                      current?.kind === "account" &&
                      current.username === username
                        ? null
                        : current,
                    );
                });
              }}
            />
          )}
          {confirm?.kind === "reset" && (
            <ResetDialog
              username={confirm.username}
              onCancel={() => setConfirm(null)}
              onCloseAutoFocus={restoreConfirmFocus}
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
          <OpsDashboard
            onForbidden={handleForbidden}
            phone={phone}
            actionHost={opsActionHost}
            inspectorHost={opsInspectorHost}
          />
        </div>
      )}
    </AccountPageFrame>
  );
}

function AddMember({
  onAdded,
  onForbidden,
  onCancel,
}: {
  onCancel: () => void;
  onAdded: (account: ManagedAccount) => void;
  onForbidden: () => void;
}) {
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{
    message: string;
    field?: "username" | "password" | undefined;
  } | null>(null);
  const usernameError = error?.field === "username";
  const passwordError = error?.field === "password";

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
      const field =
        result.error === "invalid_password"
          ? "password"
          : result.error === "invalid_username" ||
              result.error === "username_taken"
            ? "username"
            : undefined;
      setError({
        message:
          ADD_ERRORS[result.error] ?? "The member was not added. Try again.",
        field,
      });
      if (field) (field === "username" ? username : password).current?.focus();
    }
  }

  return (
    <>
      <p className="ui-label">They sign in with this username and password.</p>
      <form
        aria-label="Add a member"
        className="account-form"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <div className="account-field">
          <label htmlFor="member-username">Username</label>
          <Field
            ref={username}
            id="member-username"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={usernameError}
            aria-describedby={usernameError ? errorId : undefined}
          />
          {usernameError && (
            <FieldError id={errorId}>{error.message}</FieldError>
          )}
        </div>
        <div className="account-field">
          <label htmlFor="member-password">Initial password</label>
          <Field
            ref={password}
            id="member-password"
            type="password"
            autoComplete="new-password"
            aria-invalid={passwordError}
            aria-describedby={passwordError ? errorId : undefined}
          />
          {passwordError && (
            <FieldError id={errorId}>{error.message}</FieldError>
          )}
        </div>
        {error && !error.field && (
          <p className="account-error" role="alert">
            {error.message}
          </p>
        )}
        <div className="account-form-actions">
          <Button
            variant="secondary"
            type="button"
            disabled={pending}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            className="account-submit"
            type="submit"
            disabled={pending}
          >
            {pending ? "Adding…" : "Add member"}
          </Button>
        </div>
      </form>
    </>
  );
}

function formatLoginTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString();
}

function AccountStatus({ disabled }: { disabled: boolean }) {
  return (
    <span className="account-state">
      <Status status={disabled ? "skipped" : "passed"} />
      {disabled ? "Disabled" : "Active"}
    </span>
  );
}

function AccountRow({
  account,
  selected,
  onSelect,
}: {
  account: ManagedAccount;
  selected: boolean;
  onSelect: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const recent = account.recentLogins[0];
  return (
    <li>
      <button
        type="button"
        className="account-grid account-row-button"
        aria-label={`View ${account.username}`}
        aria-expanded={selected}
        onClick={onSelect}
      >
        <strong className="account-name">{account.username}</strong>
        <Chip className="account-role">
          {account.role === "root" ? "Root" : "Member"}
        </Chip>
        <AccountStatus disabled={account.disabled} />
        <span className="account-sessions">
          {sessionsText(account.sessions)}
        </span>
        <span className="account-latest">
          {recent ? formatLoginTime(recent.loggedInAt) : "No sessions recorded"}
        </span>
        <Icon size={14}>
          <path d="m9 6 6 6-6 6" />
        </Icon>
      </button>
    </li>
  );
}

function AccountDetails({
  account,
  busy,
  onDisable,
  onEnable,
  onReset,
  onRevoke,
}: {
  account: ManagedAccount;
  busy: boolean;
  onDisable: (event: MouseEvent<HTMLButtonElement>) => void;
  onEnable: () => void;
  onReset: (event: MouseEvent<HTMLButtonElement>) => void;
  onRevoke: () => void;
}) {
  const { username, recentLogins } = account;
  const root = account.role === "root";
  return (
    <div className="account-details" tabIndex={-1}>
      <div className="account-detail-name">
        <h3 className="ui-heading">{username}</h3>
        <Chip>{root ? "Root" : "Member"}</Chip>
      </div>
      <div className="account-detail-meta">
        <AccountStatus disabled={account.disabled} />
        <span>{sessionsText(account.sessions)}</span>
      </div>
      {root ? (
        <p className="account-note">
          Change this account's password from Your account.
        </p>
      ) : (
        <div className="account-actions">
          <Button
            variant="secondary"
            type="button"
            aria-label={`Reset password for ${username}`}
            disabled={busy}
            onClick={onReset}
          >
            Reset password
          </Button>
          <Button
            variant="secondary"
            type="button"
            aria-label={`Sign out ${username} everywhere`}
            disabled={busy || account.sessions === 0}
            onClick={onRevoke}
          >
            Sign out everywhere
          </Button>
        </div>
      )}
      <div className="account-logins">
        <h4 className="ui-eyebrow">
          {recentLogins.length === 0
            ? "Sessions"
            : `Last ${recentLogins.length} ${recentLogins.length === 1 ? "session" : "sessions"}`}
        </h4>
        {recentLogins.length === 0 && (
          <p className="ui-label">No sessions recorded</p>
        )}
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
      </div>
      {!root &&
        (account.disabled ? (
          <Button
            variant="secondary"
            className="account-disable"
            type="button"
            aria-label={`Enable ${username}`}
            disabled={busy}
            onClick={onEnable}
          >
            Enable
          </Button>
        ) : (
          <Button
            variant="danger"
            className="account-disable"
            type="button"
            aria-label={`Disable ${username}`}
            disabled={busy}
            onClick={onDisable}
          >
            Disable
          </Button>
        ))}
    </div>
  );
}

function DisableDialog({
  username,
  onCancel,
  onConfirm,
  onCloseAutoFocus,
}: {
  username: string;
  onCancel: () => void;
  onConfirm: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  return (
    <AlertDialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay
          className={dialogClassName({ part: "modalBackdrop" })}
          data-studio-dialog=""
        />
        <AlertDialog.Content
          className={dialogClassName({ part: "sheet" })}
          data-studio-dialog=""
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <AlertDialog.Title className={dialogClassName({ part: "title" })}>
            Disable {username}?
          </AlertDialog.Title>
          <AlertDialog.Description
            className={dialogClassName({ part: "description" })}
          >
            {username} is signed out everywhere and cannot sign in until you
            enable the account.
          </AlertDialog.Description>
          <DialogActions>
            <AlertDialog.Cancel asChild>
              <button
                className={buttonClassName({ variant: "secondary" })}
                type="button"
              >
                Cancel
              </button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button
                className={buttonClassName({ variant: "danger" })}
                type="button"
                onClick={(event) => {
                  event.preventDefault();
                  onConfirm();
                }}
              >
                Disable account
              </button>
            </AlertDialog.Action>
          </DialogActions>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function ResetDialog({
  username,
  onCancel,
  onReset,
  onCloseAutoFocus,
}: {
  username: string;
  onCancel: () => void;
  onReset: (password: string) => Promise<AdminError | null>;
  onCloseAutoFocus: (event: Event) => void;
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
        <Dialog.Overlay
          className={dialogClassName({ part: "modalBackdrop" })}
          data-studio-dialog=""
        />
        <Dialog.Content
          className={dialogClassName({ part: "sheet" })}
          data-studio-dialog=""
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={(event) => {
            if (pending) event.preventDefault();
          }}
        >
          <Dialog.Title className={dialogClassName({ part: "title" })}>
            Reset password for {username}
          </Dialog.Title>
          <Dialog.Description
            className={dialogClassName({ part: "description" })}
          >
            {username} is signed out everywhere and signs in with the new
            password.
          </Dialog.Description>
          <form
            className="game-form"
            onSubmit={(event) => void submit(event)}
            noValidate
          >
            <div className="account-field">
              <label htmlFor="reset-password">New password</label>
              <Field
                ref={password}
                id="reset-password"
                type="password"
                autoComplete="new-password"
                aria-invalid={invalid}
                aria-describedby={invalid ? errorId : undefined}
              />
              {invalid && (
                <FieldError id={errorId}>
                  Use a password of 1-1024 bytes.
                </FieldError>
              )}
            </div>
            <DialogActions>
              <Dialog.Close asChild>
                <button
                  className={buttonClassName({ variant: "secondary" })}
                  type="button"
                  disabled={pending}
                >
                  Cancel
                </button>
              </Dialog.Close>
              <Button variant="primary" type="submit" disabled={pending}>
                {pending ? "Resetting…" : "Reset password"}
              </Button>
            </DialogActions>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
