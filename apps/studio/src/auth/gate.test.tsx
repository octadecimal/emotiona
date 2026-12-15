import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportUnauthenticated } from "./client";
import { AuthGate } from "./gate";

const me = { username: "tester", role: "member" };
const unauthenticated = () =>
  Response.json(
    { error: { code: "unauthenticated", message: "Sign in.", path: null } },
    { status: 401 },
  );

type Handler = (
  path: string,
  init?: RequestInit,
) => Response | Promise<Response>;

function stubApi(handler: Handler) {
  const fetch = vi.fn(async (path: string, init?: RequestInit) =>
    handler(path, init),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function visit(url: string) {
  window.history.replaceState(null, "", url);
}

const realLocation = window.location;
const assign = vi.fn();

beforeEach(() => {
  assign.mockReset();
  vi.stubGlobal("location", {
    get pathname() {
      return realLocation.pathname;
    },
    get search() {
      return realLocation.search;
    },
    assign,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  visit("/");
});

describe("AuthGate", () => {
  it("shows only the sign-in screen and rewrites a deep link", async () => {
    visit("/workspace?a=1");
    stubApi(() => unauthenticated());
    render(<AuthGate />);
    expect(
      await screen.findByRole("heading", {
        name: "Sign in to Emotiona Studio",
      }),
    ).toBeVisible();
    expect(window.location.pathname + window.location.search).toBe(
      "/sign-in?next=%2Fworkspace%3Fa%3D1",
    );
    expect(
      screen.queryByRole("heading", { name: /Welcome to Emotiona Studio/ }),
    ).toBeNull();
    expect(
      screen.getByText(
        "Emotiona Studio is private. Use the account you were given.",
      ),
    ).toBeVisible();
  });

  it("omits next for the root path", async () => {
    visit("/");
    stubApi(() => unauthenticated());
    render(<AuthGate />);
    await screen.findByRole("heading", { name: "Sign in to Emotiona Studio" });
    expect(window.location.pathname + window.location.search).toBe("/sign-in");
  });

  it("signs in and returns to the requested path", async () => {
    visit("/workspace?a=1");
    const user = userEvent.setup();
    stubApi((path) =>
      path === "/api/auth/login" ? Response.json(me) : unauthenticated(),
    );
    render(<AuthGate />);
    await user.type(await screen.findByLabelText("Username"), "tester");
    await user.type(screen.getByLabelText("Password"), "test{Enter}");
    expect(
      await screen.findByRole("heading", { name: /Welcome to/ }),
    ).toBeVisible();
    expect(window.location.pathname + window.location.search).toBe(
      "/workspace?a=1",
    );
  });

  it("shows an alert and focuses Password after a wrong password", async () => {
    visit("/");
    const user = userEvent.setup();
    stubApi((path) =>
      path === "/api/auth/login"
        ? Response.json(
            {
              error: { code: "invalid_credentials", message: "x", path: null },
            },
            { status: 401 },
          )
        : unauthenticated(),
    );
    render(<AuthGate />);
    await user.type(await screen.findByLabelText("Username"), "tester");
    await user.type(screen.getByLabelText("Password"), "nope{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The username or password is incorrect.",
    );
    expect(screen.getByLabelText("Password")).toHaveFocus();
    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription(
      "The username or password is incorrect.",
    );
  });

  it("reports the wait in minutes when limited", async () => {
    visit("/");
    const user = userEvent.setup();
    stubApi((path) =>
      path === "/api/auth/login"
        ? new Response("{}", { status: 429, headers: { "Retry-After": "900" } })
        : unauthenticated(),
    );
    render(<AuthGate />);
    await user.type(await screen.findByLabelText("Username"), "tester");
    await user.type(screen.getByLabelText("Password"), "x{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many sign-in attempts. Try again in 15 minutes.",
    );
  });

  it("uses the singular for one minute", async () => {
    visit("/");
    const user = userEvent.setup();
    stubApi((path) =>
      path === "/api/auth/login"
        ? new Response("{}", { status: 429, headers: { "Retry-After": "30" } })
        : unauthenticated(),
    );
    render(<AuthGate />);
    await user.type(await screen.findByLabelText("Username"), "tester");
    await user.type(screen.getByLabelText("Password"), "x{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Try again in 1 minute.",
    );
  });

  it("shows a connection error when the check cannot reach the service", async () => {
    visit("/");
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
    render(<AuthGate />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Emotiona could not be reached. Check the connection and reload.",
    );
  });

  it("leaves the sign-in page when already signed in", async () => {
    visit("/sign-in?next=%2Fx");
    stubApi(() => Response.json(me));
    render(<AuthGate />);
    expect(
      await screen.findByRole("heading", { name: /Welcome to/ }),
    ).toBeVisible();
    expect(window.location.pathname + window.location.search).toBe("/x");
  });

  it("returns to sign-in with a notice when a request reports 401", async () => {
    visit("/workspace");
    stubApi(() => Response.json(me));
    render(<AuthGate />);
    await screen.findByRole("heading", { name: /Welcome to/ });
    act(() => reportUnauthenticated());
    expect(
      await screen.findByRole("heading", {
        name: "Sign in to Emotiona Studio",
      }),
    ).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Your session ended. Sign in again to continue.",
    );
    expect(window.location.pathname + window.location.search).toBe(
      "/sign-in?next=%2Fworkspace",
    );
    expect(screen.getByLabelText("Username")).toHaveFocus();
  });

  it("shows the signed-out notice", async () => {
    visit("/sign-in?signed-out=1");
    stubApi(() => unauthenticated());
    render(<AuthGate />);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "You signed out.",
    );
  });

  it("signs out through the server then navigates", async () => {
    visit("/");
    const user = userEvent.setup();
    const fetch = stubApi((path) =>
      path === "/api/auth/logout"
        ? new Response(null, { status: 204 })
        : Response.json(me),
    );
    render(<AuthGate />);
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("/sign-in?signed-out=1"),
    );
    expect(fetch).toHaveBeenCalledWith(
      "/api/auth/logout",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("stays signed in and reports a failed sign-out", async () => {
    visit("/");
    const user = userEvent.setup();
    stubApi((path) =>
      path === "/api/auth/logout"
        ? new Response("", { status: 500 })
        : Response.json(me),
    );
    render(<AuthGate />);
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/sign.?out/i);
    expect(assign).not.toHaveBeenCalled();
  });
});
