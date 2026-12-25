import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchAccount,
  onUnauthenticated,
  reportUnauthenticated,
  safeNext,
  signIn,
  signOut,
} from "./client";

function stubFetch(response: Response | Error) {
  const fetch = vi.fn(() =>
    response instanceof Error
      ? Promise.reject(response)
      : Promise.resolve(response),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchAccount", () => {
  it("decodes the signed-in account", async () => {
    const fetch = stubFetch(Response.json({ username: "ada", role: "root" }));
    await expect(fetchAccount()).resolves.toEqual({
      username: "ada",
      role: "root",
    });
    expect(fetch).toHaveBeenCalledWith(
      "/api/auth/me",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("returns null for 401 and throws for other statuses", async () => {
    stubFetch(Response.json({ error: {} }, { status: 401 }));
    await expect(fetchAccount()).resolves.toBeNull();
    stubFetch(new Response("", { status: 500 }));
    await expect(fetchAccount()).rejects.toThrow();
  });

  it.each([
    { username: "ada", role: "root", extra: 1 },
    { username: "ada", role: "admin" },
    { username: "", role: "member" },
    { username: 4, role: "member" },
    [],
    null,
  ])("rejects malformed bodies %j", async (body) => {
    stubFetch(Response.json(body));
    await expect(fetchAccount()).rejects.toThrow();
  });

  it("propagates network failures", async () => {
    stubFetch(new TypeError("offline"));
    await expect(fetchAccount()).rejects.toThrow();
  });
});

describe("signIn", () => {
  it("posts JSON credentials and decodes the account", async () => {
    const fetch = stubFetch(
      Response.json({ username: "tester", role: "member" }),
    );
    await expect(signIn("tester", "test")).resolves.toEqual({
      kind: "signed-in",
      account: { username: "tester", role: "member" },
    });
    expect(fetch).toHaveBeenCalledWith("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "tester", password: "test" }),
    });
  });

  it("maps 401 and 400 to invalid", async () => {
    stubFetch(Response.json({ error: {} }, { status: 401 }));
    await expect(signIn("a", "b")).resolves.toEqual({ kind: "invalid" });
    stubFetch(Response.json({ error: {} }, { status: 400 }));
    await expect(signIn("a", "b")).resolves.toEqual({ kind: "invalid" });
  });

  it("maps 429 with Retry-After, defaulting to 60", async () => {
    stubFetch(
      new Response("{}", { status: 429, headers: { "Retry-After": "900" } }),
    );
    await expect(signIn("a", "b")).resolves.toEqual({
      kind: "limited",
      retryAfterSeconds: 900,
    });
    stubFetch(new Response("{}", { status: 429 }));
    await expect(signIn("a", "b")).resolves.toEqual({
      kind: "limited",
      retryAfterSeconds: 60,
    });
    stubFetch(
      new Response("{}", { status: 429, headers: { "Retry-After": "soon" } }),
    );
    await expect(signIn("a", "b")).resolves.toEqual({
      kind: "limited",
      retryAfterSeconds: 60,
    });
  });

  it("maps network errors, unexpected statuses and bad bodies to failed", async () => {
    stubFetch(new TypeError("offline"));
    await expect(signIn("a", "b")).resolves.toEqual({ kind: "failed" });
    stubFetch(new Response("", { status: 500 }));
    await expect(signIn("a", "b")).resolves.toEqual({ kind: "failed" });
    stubFetch(Response.json({ username: "a", role: "king" }));
    await expect(signIn("a", "b")).resolves.toEqual({ kind: "failed" });
  });
});

describe("signOut", () => {
  it("posts an empty JSON object and accepts 204 and 401", async () => {
    const fetch = stubFetch(new Response(null, { status: 204 }));
    await expect(signOut()).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledWith("/api/auth/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    stubFetch(new Response("{}", { status: 401 }));
    await expect(signOut()).resolves.toBeUndefined();
  });

  it("rejects on other statuses", async () => {
    stubFetch(new Response("", { status: 500 }));
    await expect(signOut()).rejects.toThrow();
  });
});

describe("safeNext", () => {
  it.each([
    [null, "/"],
    ["/", "/"],
    ["/workspace?a=1", "/workspace?a=1"],
    ["//evil.example", "/"],
    ["/\\evil", "/"],
    ["https://evil.example", "/"],
    ["/sign-in?next=/x", "/"],
    ["/sign-in", "/"],
    ["", "/"],
  ])("maps %j to %j", (value, expected) => {
    expect(safeNext(value)).toBe(expected);
  });
});

describe("unauthenticated reports", () => {
  it("notifies listeners until unsubscribed", () => {
    const listener = vi.fn();
    const off = onUnauthenticated(listener);
    reportUnauthenticated();
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    reportUnauthenticated();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
