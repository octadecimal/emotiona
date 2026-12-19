import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reportUnauthenticated } from "./client";
import { AuthGate } from "./gate";
import { stubLocation } from "./location-stub";
import type { StudioRegistry } from "../studio-preview/registry";

vi.mock("../studio-preview/production", () => ({
  studioPreviewRegistry: {
    capabilities: new Set(),
    decode: Number,
    modes: () => [],
    sources: [
      {
        id: "test",
        name: "Shell test",
        label: "From template",
        kind: "template",
        input: () => 0,
      },
    ],
    editors: { game: { requires: [], View: () => null } },
    panels: {},
  } satisfies StudioRegistry<number>,
}));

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

const emptyWorkspace: Handler = (path, init) => {
  if (path !== "/api/games") return Response.json(me);
  return init?.method === "GET"
    ? Response.json({ version: 1, context: "a".repeat(43) })
    : Response.json({
        games: [],
        next: null,
        counts: { active: 0, archived: 0 },
      });
};

afterEach(() => vi.unstubAllGlobals());

describe("AuthGate", () => {
  it("renders no Studio and redirects a signed-out deep link to sign-in", async () => {
    const { replace } = stubLocation("/workspace?a=1");
    stubApi(() => unauthenticated());
    render(<AuthGate />);
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/sign-in?next=%2Fworkspace%3Fa%3D1",
      ),
    );
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByRole("heading", { name: /Welcome to/ })).toBeNull();
  });

  it("omits next for the root path", async () => {
    const { replace } = stubLocation("/");
    stubApi(() => unauthenticated());
    render(<AuthGate />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/sign-in"));
  });

  it("renders Studio once the session is confirmed", async () => {
    const { replace } = stubLocation("/");
    stubApi(emptyWorkspace);
    render(<AuthGate />);
    expect(
      await screen.findByRole("heading", {
        name: /^Emotiona Studio$/u,
      }),
    ).toBeVisible();
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows the release version on both 1.x Welcome and the 1.x workspace", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/");
    stubApi(emptyWorkspace);
    const gate = render(<AuthGate />);
    try {
      await screen.findByRole("heading", { name: /^Emotiona Studio$/u });
      expect(
        screen.getByRole("navigation", { name: "Account" }),
      ).toHaveTextContent("Development");
      await user.click(screen.getByRole("button", { name: "From template" }));
      await screen.findByRole("heading", { name: "Game configuration" });
      expect(screen.getByRole("banner")).toHaveTextContent("Development");
    } finally {
      gate.unmount();
      window.history.replaceState(null, "", "/");
      sessionStorage.clear();
    }
  });

  it("shows a connection error when the check cannot reach the service", async () => {
    const { replace } = stubLocation("/");
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
    render(<AuthGate />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Emotiona could not be reached. Check the connection and reload.",
    );
    expect(replace).not.toHaveBeenCalled();
  });

  it("returns to sign-in with expired=1 when a request reports 401", async () => {
    const { replace } = stubLocation("/workspace");
    stubApi(() => Response.json(me));
    render(<AuthGate />);
    await screen.findByRole("heading", { name: /^Emotiona Studio$/u });
    act(() => reportUnauthenticated());
    expect(replace).toHaveBeenCalledWith(
      "/sign-in?expired=1&next=%2Fworkspace",
    );
  });

  it("omits next from the expiry redirect at the root", async () => {
    const { replace } = stubLocation("/");
    stubApi(emptyWorkspace);
    render(<AuthGate />);
    await screen.findByRole("heading", {
      name: /^Emotiona Studio$/u,
    });
    act(() => reportUnauthenticated());
    expect(replace).toHaveBeenCalledWith("/sign-in?expired=1");
  });

  it("signs out through the server then navigates", async () => {
    const { assign } = stubLocation("/");
    const user = userEvent.setup();
    const fetch = stubApi((path, init) =>
      path === "/api/auth/logout"
        ? new Response(null, { status: 204 })
        : emptyWorkspace(path, init),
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
    const { assign } = stubLocation("/");
    const user = userEvent.setup();
    stubApi((path, init) =>
      path === "/api/auth/logout"
        ? new Response("", { status: 500 })
        : emptyWorkspace(path, init),
    );
    render(<AuthGate />);
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/sign.?out/i);
    expect(assign).not.toHaveBeenCalled();
  });

  const gameId = "2feb45a0-513c-412f-8e22-2f7f30c5eff2";

  it.each([
    [`/games/${gameId}`, `/studio/1?studio-draft=${gameId}`],
    [
      `/games/${gameId}?studio-preview=targets`,
      `/studio/1?studio-preview=targets&studio-draft=${gameId}`,
    ],
    [
      `/games/${gameId}?studio-draft=${gameId}`,
      `/games/${gameId}?studio-draft=${gameId}`,
    ],
    [
      `/games/${gameId}?studio-share=${gameId}&revision=${gameId}`,
      `/games/${gameId}?studio-share=${gameId}&revision=${gameId}`,
    ],
    ["/games/not-a-game", "/games/not-a-game"],
    ["/workspace", "/workspace"],
    ["/studio/0", "/studio/0"],
  ])("opens %s as %s", async (from, to) => {
    window.history.replaceState(null, "", from);
    stubApi(emptyWorkspace);
    const gate = render(<AuthGate />);
    try {
      expect(
        await screen.findByRole("heading", { name: /^Emotiona Studio$/u }),
      ).toBeVisible();
      expect(window.location.pathname + window.location.search).toBe(to);
    } finally {
      gate.unmount();
      window.history.replaceState(null, "", "/");
      sessionStorage.clear();
    }
  });

  it("loads the linked game's Studio draft", async () => {
    window.history.replaceState(null, "", `/games/${gameId}`);
    const fetch = stubApi(emptyWorkspace);
    const gate = render(<AuthGate />);
    try {
      await waitFor(() =>
        expect(fetch).toHaveBeenCalledWith(
          "/api/games",
          expect.objectContaining({
            body: expect.stringContaining(
              `"type":"detail","gameId":"${gameId}"`,
            ) as string,
          }),
        ),
      );
    } finally {
      gate.unmount();
      window.history.replaceState(null, "", "/");
      sessionStorage.clear();
    }
  });
});
