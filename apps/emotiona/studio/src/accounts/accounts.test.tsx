import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountPage } from "./account-page";
import { AccountsPage } from "./accounts-page";
import type { ManagedAccount } from "./client";
import type { AdminOpsSnapshot } from "./ops-client";

const emptyOpsSnapshot: AdminOpsSnapshot = {
  schemaVersion: 1,
  server: {
    release: "dev",
    startedAt: 1700000000,
    now: 1700000120,
    uptimeSeconds: 120,
    sqlite: {
      pageCount: 16,
      pageSize: 4096,
      freelistCount: 0,
      databaseBytes: 65536,
      freelistBytes: 0,
      walBytes: 0,
    },
  },
  workers: {
    runSlots: { inUse: 0, capacity: 2 },
    workerSlots: { active: 0, cap: 2 },
    budgets: {
      workBatchesPerMinute: 0,
      workBatchesCap: 1024,
      inputSubmissionsPerMinute: 0,
      inputSubmissionsCap: 128,
    },
    queue: {
      realActive: 0,
      realCap: 32,
      realRetainedRows: 0,
      realRowsCap: 512,
      ephemeralActive: 0,
      ephemeralCap: 16,
      ephemeralRetainedRows: 0,
      ephemeralRowsCap: 128,
      warmCheckpoints: 0,
      warmCheckpointsCap: 8,
    },
    countsByKind: {
      generation: {
        queued: 0,
        running: 0,
        paused: 0,
        succeeded: 0,
        failed: 0,
        cancelled: 0,
      },
      optimizer: {
        queued: 0,
        running: 0,
        paused: 0,
        succeeded: 0,
        failed: 0,
        cancelled: 0,
      },
      sweep: {
        queued: 0,
        running: 0,
        paused: 0,
        succeeded: 0,
        failed: 0,
        cancelled: 0,
      },
      stub: {
        queued: 0,
        running: 0,
        paused: 0,
        succeeded: 0,
        failed: 0,
        cancelled: 0,
      },
    },
    recentFailures: [],
    jobs: [],
  },
  storage: {
    realQuota: {
      reservedBytes: 0,
      actualArtifactBytes: 0,
      capBytes: 536870912,
      ownerCapBytes: 67108864,
    },
    ephemeralQuota: {
      reservedBytes: 0,
      capBytes: 67108864,
      ownerCapBytes: 16777216,
    },
    leases: {
      activeReadLeases: 0,
      activeReservationLeases: 0,
      activeExportReservations: 0,
      stagedExports: 0,
      stagedExportBytes: 0,
    },
    protected: { bookmarkedJobs: 0, bookmarkedBytes: 0 },
    reclaimable: {
      expiredJobs: 0,
      expiredJobBytes: 0,
      expiredReservations: 0,
      expiredReservationBytes: 0,
      deferredByLeaseJobs: 0,
    },
    games: { active: 0, archived: 0, publicActive: 0 },
    assets: {
      totalAssets: 0,
      totalBytes: 0,
      templateAssets: 0,
      templateBytes: 0,
      perGameAssetCap: 32,
      perGameByteCap: 4194304,
      perAccountAssetCap: 256,
      perAccountByteCap: 33554432,
    },
    accounts: [],
  },
  auth: {
    activeSessions: 1,
    staleSessions: 0,
    idleTimeoutSeconds: 43200,
    absoluteTimeoutSeconds: 604800,
    sessions: [],
    recentEvents: [],
    rateLimits: {
      windowSeconds: 900,
      usernameLimit: 5,
      addressLimit: 20,
      activeBucketCount: 0,
      lockedBucketCount: 0,
      activeBuckets: [],
      recentFailures: [],
    },
  },
};

const root: ManagedAccount = {
  username: "studio-root",
  role: "root",
  disabled: false,
  createdAt: 1,
  sessions: 1,
  recentLogins: [],
};
const bob: ManagedAccount = {
  username: "bob",
  role: "member",
  disabled: false,
  createdAt: 2,
  sessions: 2,
  recentLogins: [
    { loggedInAt: 1700000200, client: "10.0.0.2" },
    { loggedInAt: 1700000100, client: "10.0.0.1" },
  ],
};

type Handler = (path: string, init: RequestInit) => Response | undefined;

function stubApi(handler: Handler, accounts: ManagedAccount[] = [root, bob]) {
  const fetch = vi.fn((path: string, init: RequestInit = {}) => {
    const answer = handler(path, init);
    if (answer) return Promise.resolve(answer);
    if (path === "/api/admin/accounts" && init.method === "GET") {
      return Promise.resolve(Response.json({ accounts }));
    }
    return Promise.resolve(new Response("", { status: 500 }));
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function apiError(code: string, status: number) {
  return Response.json({ error: { code, message: "x" } }, { status });
}

function body(fetch: ReturnType<typeof stubApi>, path: string): unknown {
  const call = fetch.mock.calls.find(
    ([p, init]) => p === path && init?.method === "POST",
  );
  return JSON.parse(
    typeof call?.[1]?.body === "string" ? call[1].body : "null",
  );
}

afterEach(() => vi.unstubAllGlobals());

async function selectAccount(username: string) {
  await userEvent.click(
    await screen.findByRole("button", { name: `View ${username}` }),
  );
}

async function fillMember(username: string, password: string) {
  await userEvent.click(screen.getByRole("button", { name: "Add member" }));
  await userEvent.type(screen.getByLabelText("Username"), username);
  await userEvent.type(screen.getByLabelText("Initial password"), password);
  await userEvent.click(
    within(
      screen.getByRole("complementary", { name: "Add a member" }),
    ).getByRole("button", { name: "Add member" }),
  );
}

const renderAccounts = (role: "root" | "member" = "root") =>
  render(
    <AccountsPage
      account={{ username: "studio-root", role }}
      onBack={() => {}}
    />,
  );

describe("AccountsPage", () => {
  it("attributes an invalid initial password to the password field", async () => {
    stubApi((path, init) =>
      path === "/api/admin/accounts" && init.method === "POST"
        ? apiError("invalid_password", 422)
        : undefined,
    );
    renderAccounts();
    await screen.findByRole("list", { name: "Accounts" });
    await fillMember("carol", "test");
    const alert = await screen.findByRole("alert");
    const password = screen.getByLabelText("Initial password");
    const username = screen.getByLabelText("Username");
    expect(password).toHaveFocus();
    expect(password).toBeInvalid();
    expect(password).toHaveAttribute("aria-describedby", alert.id);
    expect(username).not.toBeInvalid();
    expect(username).not.toHaveAttribute("aria-describedby");
  });
  it("lists accounts and shows no actions on the root row", async () => {
    stubApi(() => undefined);
    renderAccounts();
    const list = await screen.findByRole("list", { name: "Accounts" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    const [rootRow, bobRow] = rows;
    if (!rootRow || !bobRow) throw new Error("rows");
    expect(within(rootRow).getByText("studio-root")).toBeVisible();
    expect(within(rootRow).getByText("Root")).toBeVisible();
    await selectAccount("studio-root");
    const panel = screen.getByRole("complementary", { name: "Account" });
    expect(
      within(panel).queryByRole("button", {
        name: /Disable|Reset password|Sign out/u,
      }),
    ).toBeNull();
    expect(
      within(panel).getByText(
        "Change this account's password from Your account.",
      ),
    ).toBeVisible();
    expect(within(bobRow).getByText("Member")).toBeVisible();
    expect(within(bobRow).getByText("Active")).toBeVisible();
    expect(within(bobRow).getByText("Signed in on 2 devices")).toBeVisible();
    expect(within(rootRow).getByText("No sessions recorded")).toBeVisible();
    await selectAccount("bob");
    expect(within(panel).getByText("Last 2 sessions")).toBeVisible();
    expect(within(panel).getByText("10.0.0.2")).toBeVisible();
    expect(within(panel).getByText("10.0.0.1")).toBeVisible();
  });

  it("shows only an alert and does not fetch for members", () => {
    const fetch = stubApi(() => undefined);
    renderAccounts("member");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Only the root account can manage accounts.",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("offers a retry when the list fails", async () => {
    let calls = 0;
    stubApi((path, init) => {
      if (path === "/api/admin/accounts" && init.method === "GET") {
        calls += 1;
        return calls === 1
          ? new Response("", { status: 500 })
          : Response.json({ accounts: [root] });
      }
      return undefined;
    });
    renderAccounts();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Accounts could not be loaded.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list", { name: "Accounts" })).toBeVisible();
  });

  it("adds a member and announces it", async () => {
    const carol: ManagedAccount = { ...bob, username: "carol", sessions: 0 };
    const fetch = stubApi((path, init) =>
      path === "/api/admin/accounts" && init.method === "POST"
        ? Response.json(carol, { status: 201 })
        : undefined,
    );
    renderAccounts();
    await screen.findByRole("list", { name: "Accounts" });
    await fillMember("carol", "secret");
    expect(await screen.findByText("Added carol.")).toBeVisible();
    expect(body(fetch, "/api/admin/accounts")).toEqual({
      username: "carol",
      password: "secret",
    });
    expect(screen.queryByLabelText("Username")).toBeNull();
    expect(screen.getByRole("button", { name: "Add member" })).toHaveFocus();
    expect(screen.getByText("carol")).toBeVisible();
    expect(
      within(screen.getByRole("list", { name: "Accounts" })).getByText(
        "Not signed in",
      ),
    ).toBeVisible();
  });

  it("keeps a member created while the first list is still loading", async () => {
    const carol: ManagedAccount = { ...bob, username: "carol", sessions: 0 };
    let releaseList: (response: Response) => void = () => {};
    let listCalls = 0;
    const fetch = vi.fn((path: string, init: RequestInit = {}) => {
      if (path === "/api/admin/accounts" && init.method === "GET") {
        listCalls += 1;
        if (listCalls === 1) {
          return new Promise<Response>((resolve) => {
            releaseList = resolve;
          });
        }
        return Promise.resolve(Response.json({ accounts: [root, bob, carol] }));
      }
      if (path === "/api/admin/accounts" && init.method === "POST") {
        return Promise.resolve(Response.json(carol, { status: 201 }));
      }
      return Promise.resolve(new Response("", { status: 500 }));
    });
    vi.stubGlobal("fetch", fetch);
    renderAccounts();
    await fillMember("carol", "secret");
    expect(await screen.findByText("Added carol.")).toBeVisible();
    releaseList(Response.json({ accounts: [root, bob] }));
    const list = await screen.findByRole("list", { name: "Accounts" });
    await waitFor(() => expect(within(list).getByText("carol")).toBeVisible());
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
  });

  it("keeps a row blocked while its own request is pending", async () => {
    const alice: ManagedAccount = { ...bob, username: "alice", sessions: 1 };
    let releaseRevoke: (response: Response) => void = () => {};
    stubApi(
      (path) => {
        if (path === "/api/admin/accounts/alice/sessions/revoke") {
          return new Promise<Response>((resolve) => {
            releaseRevoke = resolve;
          }) as unknown as Response;
        }
        if (path === "/api/admin/accounts/bob/disable") {
          return Response.json({ ...bob, disabled: true, sessions: 0 });
        }
        return undefined;
      },
      [root, alice, bob],
    );
    renderAccounts();
    await selectAccount("alice");
    await userEvent.click(
      await screen.findByRole("button", { name: "Sign out alice everywhere" }),
    );
    // Alice's row is blocked until her own request settles.
    expect(
      screen.getByRole("button", { name: "Disable alice" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Reset password for alice" }),
    ).toBeDisabled();

    await selectAccount("bob");
    await userEvent.click(screen.getByRole("button", { name: "Disable bob" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Disable account" }),
    );
    expect(await screen.findByText("Disabled bob.")).toBeVisible();
    await selectAccount("alice");
    expect(
      screen.getByRole("button", { name: "Disable alice" }),
    ).toBeDisabled();

    releaseRevoke(Response.json({ ...alice, sessions: 0 }));
    expect(
      await screen.findByText("Signed out alice everywhere."),
    ).toBeVisible();
    const aliceRow = within(screen.getByRole("list", { name: "Accounts" }))
      .getByText("alice")
      .closest("li");
    const bobRow = within(screen.getByRole("list", { name: "Accounts" }))
      .getByText("bob")
      .closest("li");
    if (!aliceRow || !bobRow) throw new Error("rows");
    expect(within(aliceRow).getByText("Not signed in")).toBeVisible();
    expect(within(aliceRow).getByText("Active")).toBeVisible();
    expect(within(bobRow).getByText("Disabled")).toBeVisible();
    expect(screen.getByRole("button", { name: "Disable alice" })).toBeEnabled();
  });

  it("cannot dismiss a pending reset, so it never closes another member's dialog", async () => {
    const alice: ManagedAccount = { ...bob, username: "alice", sessions: 1 };
    let releaseReset: (response: Response) => void = () => {};
    stubApi(
      (path) =>
        path === "/api/admin/accounts/alice/password"
          ? (new Promise<Response>((resolve) => {
              releaseReset = resolve;
            }) as unknown as Response)
          : undefined,
      [root, alice, bob],
    );
    renderAccounts();
    await selectAccount("alice");
    await userEvent.click(
      await screen.findByRole("button", { name: "Reset password for alice" }),
    );
    let dialog = await screen.findByRole("dialog", {
      name: "Reset password for alice",
    });
    await userEvent.type(within(dialog).getByLabelText("New password"), "pw");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Reset password" }),
    );
    expect(
      await within(dialog).findByRole("button", { name: "Resetting…" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    expect(
      screen.getByRole("dialog", { name: "Reset password for alice" }),
    ).toBeVisible();

    releaseReset(Response.json({ ...alice, sessions: 0 }));
    expect(
      await screen.findByText("Reset the password for alice."),
    ).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await selectAccount("bob");
    await userEvent.click(
      screen.getByRole("button", { name: "Reset password for bob" }),
    );
    dialog = await screen.findByRole("dialog", {
      name: "Reset password for bob",
    });
    await userEvent.type(within(dialog).getByLabelText("New password"), "keep");
    expect(within(dialog).getByLabelText("New password")).toHaveValue("keep");
  });

  it("shows a duplicate username error", async () => {
    stubApi((path, init) =>
      path === "/api/admin/accounts" && init.method === "POST"
        ? apiError("username_taken", 409)
        : undefined,
    );
    renderAccounts();
    await screen.findByRole("list", { name: "Accounts" });
    await fillMember("BOB", "x");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That username is already taken.",
    );
  });

  it("disables a member through the confirmation dialog", async () => {
    const fetch = stubApi((path) =>
      path === "/api/admin/accounts/bob/disable"
        ? Response.json({ ...bob, disabled: true, sessions: 0 })
        : undefined,
    );
    renderAccounts();
    await selectAccount("bob");
    await userEvent.click(
      await screen.findByRole("button", { name: "Disable bob" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Disable bob?",
    });
    expect(dialog).toHaveTextContent(
      "bob is signed out everywhere and cannot sign in until you enable the account.",
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Disable account" }),
    );
    expect(await screen.findByText("Disabled bob.")).toBeVisible();
    expect(
      within(screen.getByRole("list", { name: "Accounts" })).getByText(
        "Disabled",
      ),
    ).toBeVisible();
    expect(fetch).toHaveBeenCalledWith(
      "/api/admin/accounts/bob/disable",
      expect.objectContaining({ method: "POST" }),
    );
    expect(screen.getByRole("button", { name: "Enable bob" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Sign out bob everywhere" }),
    ).toBeDisabled();
  });

  it("enables directly", async () => {
    stubApi(
      (path) =>
        path === "/api/admin/accounts/bob/enable"
          ? Response.json({ ...bob, sessions: 0 })
          : undefined,
      [root, { ...bob, disabled: true, sessions: 0 }],
    );
    renderAccounts();
    await selectAccount("bob");
    await userEvent.click(
      await screen.findByRole("button", { name: "Enable bob" }),
    );
    expect(await screen.findByText("Enabled bob.")).toBeVisible();
    const bobRow = within(screen.getByRole("list", { name: "Accounts" }))
      .getByText("bob")
      .closest("li");
    if (!bobRow) throw new Error("row");
    expect(within(bobRow).getByText("Active")).toBeVisible();
  });

  it("resets a password from the dialog", async () => {
    const fetch = stubApi((path) =>
      path === "/api/admin/accounts/bob/password"
        ? Response.json({ ...bob, sessions: 0 })
        : undefined,
    );
    renderAccounts();
    await selectAccount("bob");
    await userEvent.click(
      await screen.findByRole("button", { name: "Reset password for bob" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Reset password for bob",
    });
    await userEvent.type(
      within(dialog).getByLabelText("New password"),
      "fresh",
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Reset password" }),
    );
    expect(
      await screen.findByText("Reset the password for bob."),
    ).toBeVisible();
    expect(body(fetch, "/api/admin/accounts/bob/password")).toEqual({
      password: "fresh",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      within(screen.getByRole("list", { name: "Accounts" })).getByText(
        "Not signed in",
      ),
    ).toBeVisible();
  });

  it("signs a member out everywhere and disables the button at 0 sessions", async () => {
    stubApi((path) =>
      path === "/api/admin/accounts/bob/sessions/revoke"
        ? Response.json({ ...bob, sessions: 0 })
        : undefined,
    );
    renderAccounts();
    await selectAccount("bob");
    const button = await screen.findByRole("button", {
      name: "Sign out bob everywhere",
    });
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(await screen.findByText("Signed out bob everywhere.")).toBeVisible();
    await waitFor(() => expect(button).toBeDisabled());
  });

  it("reports an action failure", async () => {
    stubApi((path) =>
      path === "/api/admin/accounts/bob/sessions/revoke"
        ? new Response("", { status: 500 })
        : undefined,
    );
    renderAccounts();
    await selectAccount("bob");
    await selectAccount("bob");
    await userEvent.click(
      await screen.findByRole("button", { name: "Sign out bob everywhere" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That change failed. Try again.",
    );
  });

  it("defaults to Accounts with zero ops fetches and loads Operations on tab switch", async () => {
    const fetch = stubApi((path, init) =>
      path === "/api/admin/ops" && init.method === "GET"
        ? Response.json(emptyOpsSnapshot)
        : undefined,
    );
    renderAccounts();
    await screen.findByRole("list", { name: "Accounts" });

    const tablist = screen.getByRole("tablist", { name: "Admin sections" });
    const accountsTab = within(tablist).getByRole("tab", { name: "Accounts" });
    const operationsTab = within(tablist).getByRole("tab", {
      name: "Operations",
    });

    expect(accountsTab).toHaveAttribute("aria-selected", "true");
    expect(operationsTab).toHaveAttribute("aria-selected", "false");
    expect(
      fetch.mock.calls.filter(([path]) => path === "/api/admin/ops"),
    ).toHaveLength(0);
    expect(screen.getByRole("main")).not.toHaveClass("account-page-ops");

    await userEvent.click(operationsTab);
    expect(operationsTab).toHaveAttribute("aria-selected", "true");
    expect(accountsTab).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("main")).toHaveClass("account-page-ops");
    expect(
      await screen.findByRole("heading", { name: "Operations" }),
    ).toBeVisible();
    expect(await screen.findByText("dev")).toBeVisible();
    expect(
      fetch.mock.calls.filter(([path]) => path === "/api/admin/ops"),
    ).toHaveLength(1);
  });

  it("supports keyboard navigation between Accounts and Operations tabs", async () => {
    stubApi((path, init) =>
      path === "/api/admin/ops" && init.method === "GET"
        ? Response.json(emptyOpsSnapshot)
        : undefined,
    );
    renderAccounts();
    await screen.findByRole("list", { name: "Accounts" });

    const accountsTab = screen.getByRole("tab", { name: "Accounts" });
    const operationsTab = screen.getByRole("tab", { name: "Operations" });

    accountsTab.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(operationsTab).toHaveFocus();
    expect(operationsTab).toHaveAttribute("aria-selected", "true");
    expect(
      await screen.findByRole("heading", { name: "Operations" }),
    ).toBeVisible();

    await userEvent.keyboard("{ArrowLeft}");
    expect(accountsTab).toHaveFocus();
    expect(accountsTab).toHaveAttribute("aria-selected", "true");

    await userEvent.keyboard("{End}");
    expect(operationsTab).toHaveFocus();
    expect(operationsTab).toHaveAttribute("aria-selected", "true");

    await userEvent.keyboard("{Home}");
    expect(accountsTab).toHaveFocus();
    expect(accountsTab).toHaveAttribute("aria-selected", "true");
  });

  it("aborts in-flight ops fetches when switching back to Accounts", async () => {
    let opsSignal: AbortSignal | undefined;
    const fetch = vi.fn((path: string, init: RequestInit = {}) => {
      if (path === "/api/admin/accounts" && init.method === "GET") {
        return Promise.resolve(Response.json({ accounts: [root, bob] }));
      }
      if (path === "/api/admin/ops" && init.method === "GET") {
        opsSignal = init.signal ?? undefined;
        return new Promise<Response>(() => {});
      }
      return Promise.resolve(new Response("", { status: 500 }));
    });
    vi.stubGlobal("fetch", fetch);

    renderAccounts();
    await screen.findByRole("list", { name: "Accounts" });

    await userEvent.click(screen.getByRole("tab", { name: "Operations" }));
    expect(opsSignal).toBeDefined();
    expect(opsSignal?.aborted).toBe(false);

    await userEvent.click(screen.getByRole("tab", { name: "Accounts" }));
    expect(opsSignal?.aborted).toBe(true);
    expect(screen.getByRole("main")).not.toHaveClass("account-page-ops");
  });

  it("shows no tabs and fetches nothing for non-root members", () => {
    const fetch = stubApi(() => undefined);
    renderAccounts("member");
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab", { name: "Operations" })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows the forbidden alert if Operations returns 403 forbidden", async () => {
    stubApi((path, init) =>
      path === "/api/admin/ops" && init.method === "GET"
        ? apiError("forbidden", 403)
        : undefined,
    );
    renderAccounts();
    await screen.findByRole("list", { name: "Accounts" });
    await userEvent.click(screen.getByRole("tab", { name: "Operations" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Only the root account can manage accounts.",
    );
    expect(screen.getByRole("heading", { name: "Operations" })).toBeVisible();
    expect(screen.queryByRole("tablist")).toBeNull();
  });
});

describe("AccountPage", () => {
  const renderPage = () =>
    render(
      <AccountPage
        account={{ username: "bob", role: "member" }}
        onBack={() => {}}
      />,
    );

  async function fill(current: string, next: string, confirm: string) {
    await userEvent.type(screen.getByLabelText("Current password"), current);
    if (next) await userEvent.type(screen.getByLabelText("New password"), next);
    if (confirm) {
      await userEvent.type(
        screen.getByLabelText("Confirm new password"),
        confirm,
      );
    }
    await userEvent.click(
      screen.getByRole("button", { name: "Change password" }),
    );
  }

  it("shows who is signed in", () => {
    renderPage();
    expect(screen.getByText("bob")).toBeVisible();
    expect(screen.getByText(/Member/u)).toBeVisible();
  });

  it("blocks a mismatched confirmation without calling the API", async () => {
    const fetch = stubApi(() => undefined);
    renderPage();
    await fill("old", "one", "two");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The new passwords do not match.",
    );
    const confirm = screen.getByLabelText("Confirm new password");
    expect(confirm).toHaveFocus();
    expect(confirm).toBeInvalid();
    expect(confirm).toHaveAttribute(
      "aria-describedby",
      screen.getByRole("alert").id,
    );
    expect(screen.getByLabelText("Current password")).not.toBeInvalid();
    expect(
      screen.getByLabelText("New password", { exact: true }),
    ).not.toBeInvalid();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("blocks an empty new password", async () => {
    const fetch = stubApi(() => undefined);
    renderPage();
    await fill("old", "", "");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a new password.",
    );
    expect(
      screen.getByLabelText("New password", { exact: true }),
    ).toHaveFocus();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("blocks a new password over 1024 bytes", async () => {
    const fetch = stubApi(() => undefined);
    renderPage();
    const long = "é".repeat(513);
    await userEvent.type(screen.getByLabelText("Current password"), "old");
    await userEvent.click(screen.getByLabelText("New password"));
    await userEvent.paste(long);
    await userEvent.click(screen.getByLabelText("Confirm new password"));
    await userEvent.paste(long);
    await userEvent.click(
      screen.getByRole("button", { name: "Change password" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Use at most 1024 bytes.",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows an alert for an incorrect current password", async () => {
    stubApi((path) =>
      path === "/api/auth/password"
        ? apiError("incorrect_password", 403)
        : undefined,
    );
    renderPage();
    await fill("bad", "new", "new");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The current password is incorrect.",
    );
    expect(screen.getByLabelText("Current password")).toHaveFocus();
  });

  it("shows the limit in minutes", async () => {
    stubApi((path) =>
      path === "/api/auth/password"
        ? new Response("{}", {
            status: 429,
            headers: { "Retry-After": "900" },
          })
        : undefined,
    );
    renderPage();
    await fill("bad", "new", "new");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many attempts. Try again in 15 minutes.",
    );
  });

  it("tells the user to sign in again after a conflict", async () => {
    stubApi((path) =>
      path === "/api/auth/password"
        ? apiError("credentials_changed", 409)
        : undefined,
    );
    renderPage();
    await fill("old", "new", "new");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your password or account changed elsewhere. Sign in again to continue.",
    );
  });

  it("confirms success and clears the fields", async () => {
    const fetch = stubApi((path) =>
      path === "/api/auth/password"
        ? new Response(null, { status: 204 })
        : undefined,
    );
    renderPage();
    await fill("old", "new", "new");
    expect(
      await screen.findByText(
        "Password changed. Your other sessions were signed out.",
      ),
    ).toBeVisible();
    expect(body(fetch, "/api/auth/password")).toEqual({
      currentPassword: "old",
      newPassword: "new",
    });
    expect(screen.getByLabelText("Current password")).toHaveValue("");
    expect(screen.getByLabelText("New password")).toHaveValue("");
    expect(screen.getByLabelText("Confirm new password")).toHaveValue("");
  });
});
