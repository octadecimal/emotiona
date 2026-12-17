import { afterEach, describe, expect, it, vi } from "vitest";
import { onUnauthenticated } from "../auth/client";
import {
  changePassword,
  createMember,
  listAccounts,
  resetPassword,
  revokeSessions,
  setAccountDisabled,
} from "./client";

const bob = {
  username: "bob",
  role: "member",
  disabled: false,
  createdAt: 1700000000,
  sessions: 2,
  recentLogins: [{ loggedInAt: 1700000100, client: "127.0.0.1" }],
};

function stubFetch(response: Response | Error) {
  const fetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(
    () =>
      response instanceof Error
        ? Promise.reject(response)
        : Promise.resolve(response),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function apiError(code: string, status: number) {
  return Response.json({ error: { code, message: "x" } }, { status });
}

afterEach(() => vi.unstubAllGlobals());

describe("listAccounts", () => {
  it("decodes the list with a GET", async () => {
    const fetch = stubFetch(Response.json({ accounts: [bob] }));
    await expect(listAccounts()).resolves.toEqual({
      ok: true,
      value: [bob],
    });
    expect(fetch).toHaveBeenCalledWith(
      "/api/admin/accounts",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it.each([
    { accounts: [{ ...bob, extra: 1 }] },
    { accounts: [{ username: "bob", role: "member", disabled: false }] },
    { accounts: [{ ...bob, role: "admin" }] },
    { accounts: [{ ...bob, sessions: -1 }] },
    { accounts: [{ ...bob, sessions: 1.5 }] },
    { accounts: [{ ...bob, disabled: "no" }] },
    { accounts: [{ ...bob, recentLogins: "none" }] },
    {
      accounts: [
        { ...bob, recentLogins: [{ loggedInAt: -1, client: "127.0.0.1" }] },
      ],
    },
    { accounts: [{ ...bob, recentLogins: [{ loggedInAt: 1, client: "" }] }] },
    { accounts: "none" },
    { accounts: [], extra: true },
    [],
    null,
  ])("rejects malformed bodies %j", async (body) => {
    stubFetch(Response.json(body));
    await expect(listAccounts()).resolves.toEqual({
      ok: false,
      error: "failed",
    });
  });

  it("maps 403 forbidden", async () => {
    stubFetch(apiError("forbidden", 403));
    await expect(listAccounts()).resolves.toEqual({
      ok: false,
      error: "forbidden",
    });
  });

  it("reports 401 and fails", async () => {
    const listener = vi.fn();
    const off = onUnauthenticated(listener);
    stubFetch(apiError("unauthenticated", 401));
    await expect(listAccounts()).resolves.toEqual({
      ok: false,
      error: "failed",
    });
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  it("fails on network errors and unknown codes", async () => {
    stubFetch(new TypeError("offline"));
    await expect(listAccounts()).resolves.toEqual({
      ok: false,
      error: "failed",
    });
    stubFetch(apiError("surprise", 409));
    await expect(listAccounts()).resolves.toEqual({
      ok: false,
      error: "failed",
    });
  });
});

describe("account mutations", () => {
  it("creates a member with a JSON POST", async () => {
    const fetch = stubFetch(Response.json(bob, { status: 201 }));
    await expect(createMember("bob", "pw")).resolves.toEqual({
      ok: true,
      value: bob,
    });
    const [path, init] = fetch.mock.calls[0] ?? [];
    expect(path).toBe("/api/admin/accounts");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(init?.body).toBe(
      JSON.stringify({ username: "bob", password: "pw" }),
    );
  });

  it.each([
    ["username_taken", 409],
    ["invalid_username", 422],
    ["invalid_password", 422],
  ] as const)("maps %s", async (code, status) => {
    stubFetch(apiError(code, status));
    await expect(createMember("bob", "pw")).resolves.toEqual({
      ok: false,
      error: code,
    });
  });

  it("posts disable and enable with an empty JSON body and encoded path", async () => {
    const fetch = stubFetch(Response.json(bob));
    await setAccountDisabled("a/b c", true);
    await setAccountDisabled("a/b c", false);
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
      "/api/admin/accounts/a%2Fb%20c/disable",
      "/api/admin/accounts/a%2Fb%20c/enable",
    ]);
    for (const [, init] of fetch.mock.calls) {
      expect(init?.method).toBe("POST");
      expect(init?.body).toBe("{}");
      expect(init?.headers).toEqual({ "Content-Type": "application/json" });
    }
  });

  it("posts a reset password and a revoke", async () => {
    const fetch = stubFetch(Response.json(bob));
    await resetPassword("bob", "new");
    await revokeSessions("bob");
    expect(fetch.mock.calls[0]?.[0]).toBe("/api/admin/accounts/bob/password");
    expect(fetch.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ password: "new" }),
    );
    expect(fetch.mock.calls[1]?.[0]).toBe(
      "/api/admin/accounts/bob/sessions/revoke",
    );
    expect(fetch.mock.calls[1]?.[1]?.body).toBe("{}");
  });

  it.each(["root_protected", "account_not_found"] as const)(
    "maps %s",
    async (code) => {
      stubFetch(apiError(code, code === "root_protected" ? 409 : 404));
      await expect(revokeSessions("bob")).resolves.toEqual({
        ok: false,
        error: code,
      });
    },
  );

  it("rejects an invalid success body", async () => {
    stubFetch(Response.json({ ...bob, extra: 1 }));
    await expect(revokeSessions("bob")).resolves.toEqual({
      ok: false,
      error: "failed",
    });
  });
});

describe("changePassword", () => {
  it("posts both passwords and treats 204 as changed", async () => {
    const fetch = stubFetch(new Response(null, { status: 204 }));
    await expect(changePassword("old", "new")).resolves.toEqual({
      kind: "changed",
    });
    const [path, init] = fetch.mock.calls[0] ?? [];
    expect(path).toBe("/api/auth/password");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(
      JSON.stringify({ currentPassword: "old", newPassword: "new" }),
    );
  });

  it("maps 403, 422, 429 and 500", async () => {
    stubFetch(apiError("incorrect_password", 403));
    await expect(changePassword("a", "b")).resolves.toEqual({
      kind: "incorrect",
    });
    stubFetch(apiError("invalid_password", 422));
    await expect(changePassword("a", "b")).resolves.toEqual({
      kind: "invalid",
    });
    stubFetch(
      new Response("{}", { status: 429, headers: { "Retry-After": "120" } }),
    );
    await expect(changePassword("a", "b")).resolves.toEqual({
      kind: "limited",
      retryAfterSeconds: 120,
    });
    stubFetch(new Response("", { status: 500 }));
    await expect(changePassword("a", "b")).resolves.toEqual({
      kind: "failed",
    });
    stubFetch(new TypeError("offline"));
    await expect(changePassword("a", "b")).resolves.toEqual({
      kind: "failed",
    });
  });

  it("maps 409 credentials_changed to a conflict", async () => {
    stubFetch(apiError("credentials_changed", 409));
    await expect(changePassword("a", "b")).resolves.toEqual({
      kind: "conflict",
    });
    stubFetch(apiError("other", 409));
    await expect(changePassword("a", "b")).resolves.toEqual({
      kind: "failed",
    });
  });

  it("reports 401", async () => {
    const listener = vi.fn();
    const off = onUnauthenticated(listener);
    stubFetch(apiError("unauthenticated", 401));
    await expect(changePassword("a", "b")).resolves.toEqual({ kind: "failed" });
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });
});
