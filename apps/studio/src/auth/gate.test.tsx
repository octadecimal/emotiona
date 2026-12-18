import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reportUnauthenticated } from "./client";
import { AuthGate } from "./gate";
import { stubLocation } from "./location-stub";
import type { StudioRegistry } from "../studio-preview/registry";

const { navigateStudio } = vi.hoisted(() => ({
  navigateStudio: vi.fn<(path: string) => void>(),
}));

vi.mock("@tanstack/react-router", async (load) => {
  const router = await load<typeof import("@tanstack/react-router")>();
  return {
    ...router,
    createMemoryHistory: (
      ...args: Parameters<typeof router.createMemoryHistory>
    ) => {
      const history = router.createMemoryHistory(...args);
      navigateStudio.mockImplementation((path) => history.push(path));
      return history;
    },
  };
});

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

  it("keeps a failed legacy save recoverable across sign-in expiry", async () => {
    const user = userEvent.setup();
    const gameId = "2feb45a0-513c-412f-8e22-2f7f30c5eff2";
    const receipt = {
      gameId,
      contentRevision: 1,
      visibility: "private",
      visibilityRevision: 1,
    };
    const game = {
      ...receipt,
      access: "owner",
      title: "Pending work",
      owner: me.username,
      createdAt: 2,
      savedAt: 2,
      archivedAt: null,
      hasStudioDraft: false,
      lastOpenedAt: null,
      working: {
        activeModel: "solar-ridge",
        view: "targets",
        selectedRunId: null,
        drafts: {},
      },
    };
    const writes: string[] = [];
    let failSave = true;
    window.history.replaceState(null, "", `/games/${gameId}`);
    stubApi((path, init) => {
      if (path === "/api/auth/me" || path === "/api/auth/login")
        return Response.json(me);
      if (path !== "/api/games") return new Response(null, { status: 404 });
      if (init?.method === "GET")
        return Response.json({ version: 1, context: "a".repeat(43) });
      if (typeof init?.body !== "string")
        throw new Error("Missing game request");
      const { operation } = JSON.parse(init.body) as {
        operation: { type: string };
      };
      if (operation.type === "detail" || operation.type === "open")
        return Response.json(game);
      if (operation.type === "saveDraft") {
        writes.push(init.body);
        return failSave
          ? Response.json(
              {
                error: {
                  code: "internal_error",
                  message: "Draft write interrupted.",
                  path: null,
                },
              },
              { status: 500 },
            )
          : Response.json({ ...receipt, contentRevision: 2 });
      }
      return new Response(null, { status: 404 });
    });
    const gate = render(<AuthGate />);
    try {
      const seed = await screen.findByRole("spinbutton", {
        name: "Starting seed",
      });
      await user.clear(seed);
      await user.type(seed, "473");
      await user.tab();
      await screen.findByText(
        "Draft write interrupted.",
        {},
        { timeout: 3500 },
      );

      act(() => reportUnauthenticated());
      expect(
        await screen.findByText(/Pending work is locked in this tab/),
      ).toBeVisible();
      failSave = false;
      await user.type(screen.getByLabelText("Username"), me.username);
      await user.type(screen.getByLabelText("Password"), "test");
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(writes).toHaveLength(2));
      expect(writes[1]).toBe(writes[0]);
      expect(
        await screen.findByRole("spinbutton", { name: "Starting seed" }),
      ).toHaveValue(473);
    } finally {
      gate.unmount();
      window.history.replaceState(null, "", "/");
      sessionStorage.clear();
    }
  });
});
