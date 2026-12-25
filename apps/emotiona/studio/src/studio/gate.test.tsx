import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reportUnauthenticated } from "../auth/client";
import { resetConnectionState } from "../stage-kit/connection-strip";
import { phoneMediaQuery } from "../stage-kit/sticky-chrome";
import { AuthGate } from "./gate";
import { stubLocation } from "../auth/location-stub";
import type { StudioRegistry } from "../model/registry";

vi.mock("./production", () => ({
  studioRegistry: {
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
    editors: {
      game: {
        requires: [],
        // Unapplied input shows whether the same draft stayed mounted.
        View: ({ draft }) => (
          <>
            <input aria-label="Scratch" />
            <button
              type="button"
              onClick={() => draft.setPending(true, "game")}
            >
              Leave an unapplied edit
            </button>
          </>
        ),
      },
    },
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
    expect(screen.queryByRole("heading", { name: "Your games" })).toBeNull();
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
        name: /^Your games$/u,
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
      await screen.findByRole("heading", { name: /^Your games$/u });
      expect(
        screen.getByRole("navigation", { name: "Account" }),
      ).toHaveTextContent("Development");
      await user.click(screen.getByRole("button", { name: "From template" }));
      await screen.findByRole("heading", { name: "Game configuration" });
      await user.click(screen.getByRole("button", { name: /^Account menu/u }));
      expect(screen.getByRole("dialog", { name: "Account" })).toHaveTextContent(
        "Development",
      );
    } finally {
      gate.unmount();
      window.history.replaceState(null, "", "/");
      sessionStorage.clear();
    }
  });

  it.each(["desktop", "phone", "account"] as const)(
    "returns to Welcome from the %s logo through the draft guard",
    async (surface) => {
      const user = userEvent.setup();
      window.history.replaceState(null, "", "/");
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: surface === "phone" && query === phoneMediaQuery,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
      stubApi(emptyWorkspace);
      const gate = render(<AuthGate />);
      try {
        await user.click(
          await screen.findByRole("button", { name: "From template" }),
        );
        await user.click(
          await screen.findByRole("button", {
            name: "Leave an unapplied edit",
          }),
        );
        if (surface === "account") {
          await user.click(
            screen.getByRole("button", { name: /^Account menu/u }),
          );
          await user.click(
            screen.getByRole("button", { name: "Your account" }),
          );
          await screen.findByRole("heading", { name: "Your account" });
        }
        const logo = screen.getByRole("button", {
          name: "Emotiona Studio home",
        });
        if (surface === "phone") {
          logo.focus();
          await user.keyboard("{Enter}");
        } else if (surface === "desktop") {
          await user.click(within(logo).getByAltText(""));
        } else {
          await user.click(within(logo).getByText("Emotiona"));
        }
        expect(
          await screen.findByRole("alertdialog", {
            name: "Discard session-only changes?",
          }),
        ).toBeVisible();
        await user.click(screen.getByRole("button", { name: "Cancel" }));
        expect(screen.getByRole("textbox", { name: "Scratch" })).toBeVisible();
        const workspaceLogo = screen.getByRole("button", {
          name: "Emotiona Studio home",
        });
        if (surface !== "account") expect(workspaceLogo).toHaveFocus();
        await user.click(workspaceLogo);
        await user.click(
          screen.getByRole("button", { name: "Discard and return" }),
        );
        expect(
          await screen.findByRole("heading", { name: "Your games" }),
        ).toBeVisible();
        expect(window.location.pathname + window.location.search).toBe(
          "/studio/1",
        );
      } finally {
        gate.unmount();
        window.history.replaceState(null, "", "/");
        sessionStorage.clear();
      }
    },
  );

  it.each(["account menu", "phone More sheet"] as const)(
    "explains the development build from Home and the %s without closing it",
    async (menu) => {
      const user = userEvent.setup();
      window.history.replaceState(null, "", "/");
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: menu === "phone More sheet" && query === phoneMediaQuery,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
      stubApi(emptyWorkspace);
      const gate = render(<AuthGate />);
      const popover = () =>
        screen.queryByRole("dialog", { name: "Development build" });
      async function openAndDismiss() {
        const trigger = screen.getByRole("button", { name: "Development" });
        await user.click(trigger);
        await user.click(screen.getByText(/This copy was built from source/u));
        expect(popover()).toBeVisible();
        await user.keyboard("{Escape}");
        expect(popover()).toBeNull();
        await waitFor(() => expect(trigger).toHaveFocus());
        return trigger;
      }
      try {
        await screen.findByRole("heading", { name: /^Your games$/u });
        await openAndDismiss();

        await user.click(screen.getByRole("button", { name: "From template" }));
        await screen.findByRole("heading", { name: "Game configuration" });
        await user.click(
          screen.getByRole("button", {
            name: menu === "account menu" ? /^Account menu/u : "More",
          }),
        );
        const holder = screen.getByRole("dialog");
        const trigger = await openAndDismiss();
        expect(holder).toBeVisible();
        // A click elsewhere in the menu closes only the popover.
        await user.click(trigger);
        await user.click(holder);
        expect(popover()).toBeNull();
        expect(holder).toBeVisible();
      } finally {
        gate.unmount();
        window.history.replaceState(null, "", "/");
        sessionStorage.clear();
      }
    },
  );

  it("shows a connection error when the check cannot reach the service", async () => {
    const { replace } = stubLocation("/");
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
    const { container } = render(<AuthGate />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Emotiona could not be reached. Check the connection and reload.",
    );
    expect(
      container.querySelector(
        '.sign-in-page .sign-in .ui-panel.sign-in-panel .ui-status[data-status="failed"]',
      ),
    ).not.toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it("returns to sign-in with expired=1 when a request reports 401", async () => {
    const { replace } = stubLocation("/workspace");
    stubApi(() => Response.json(me));
    render(<AuthGate />);
    await screen.findByRole("heading", { name: /^Your games$/u });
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
      name: /^Your games$/u,
    });
    act(() => reportUnauthenticated());
    expect(replace).toHaveBeenCalledWith("/sign-in?expired=1");
  });

  it("offers Accounts to root only", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/");
    stubApi(emptyWorkspace);
    const member = render(<AuthGate />);
    await screen.findByRole("button", { name: "Your account" });
    expect(screen.queryByRole("button", { name: "Accounts" })).toBeNull();
    member.unmount();

    stubApi((path, init) =>
      path === "/api/auth/me"
        ? Response.json({ username: "ada", role: "root" })
        : emptyWorkspace(path, init),
    );
    render(<AuthGate />);
    await user.click(
      await screen.findByRole("button", { name: "Your account" }),
    );
    expect(await screen.findByText("Root", { exact: false })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Back to Studio" }));
    await user.click(await screen.findByRole("button", { name: "Accounts" }));
    expect(
      await screen.findByRole("heading", { name: "Accounts" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Back to Studio" }));
    expect(
      await screen.findByRole("heading", { name: /^Your games$/u }),
    ).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Accounts" })).toBeNull();
  });

  it("keeps a draft open behind an account page", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/");
    stubApi(emptyWorkspace);
    const gate = render(<AuthGate />);
    try {
      await user.click(
        await screen.findByRole("button", { name: "From template" }),
      );
      await user.type(
        await screen.findByRole("textbox", { name: "Scratch" }),
        "half typed",
      );
      // Browser Back shows Welcome and keeps the draft behind it.
      act(() => window.history.back());
      await user.click(
        await screen.findByRole("button", { name: "Your account" }),
      );
      await screen.findByRole("heading", { name: "Your account" });
      expect(screen.queryByRole("textbox", { name: "Scratch" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "Back to Studio" }));
      act(() => window.history.forward());
      expect(
        await screen.findByRole("textbox", { name: "Scratch" }),
      ).toHaveValue("half typed");
    } finally {
      gate.unmount();
      window.history.replaceState(null, "", "/");
      sessionStorage.clear();
    }
  });

  it.each(["Home", "an account page"])(
    "asks before signing out from %s over an edited draft",
    async (from) => {
      const user = userEvent.setup();
      window.history.replaceState(null, "", "/");
      const fetch = stubApi((path, init) =>
        path === "/api/auth/logout"
          ? new Response("", { status: 500 })
          : emptyWorkspace(path, init),
      );
      const signedOut = () =>
        fetch.mock.calls.some(([path]) => path === "/api/auth/logout");
      const gate = render(<AuthGate />);
      try {
        await user.click(
          await screen.findByRole("button", { name: "From template" }),
        );
        await user.click(
          await screen.findByRole("button", {
            name: "Leave an unapplied edit",
          }),
        );
        act(() => window.history.back());
        await screen.findByRole("heading", { name: "Your games" });
        if (from !== "Home") {
          await user.click(
            screen.getByRole("button", { name: "Your account" }),
          );
          await screen.findByRole("heading", { name: "Your account" });
        }
        const signOut = async () => {
          if (from !== "Home")
            await user.click(
              screen.getByRole("button", { name: /^Account menu/u }),
            );
          await user.click(screen.getByRole("button", { name: "Sign out" }));
          return screen.findByRole("alertdialog", {
            name: "Discard session-only changes?",
          });
        };
        const ask = await signOut();
        expect(ask).toHaveAccessibleDescription(
          "Signing out clears unsaved changes in this tab.",
        );
        await user.click(within(ask).getByRole("button", { name: "Cancel" }));
        await waitFor(() =>
          expect(
            screen.getByRole("button", {
              name: from === "Home" ? "Sign out" : /^Account menu/u,
            }),
          ).toHaveFocus(),
        );
        expect(signedOut()).toBe(false);
        await user.click(
          within(await signOut()).getByRole("button", {
            name: "Discard and sign out",
          }),
        );
        await waitFor(() => expect(signedOut()).toBe(true));
      } finally {
        gate.unmount();
        window.history.replaceState(null, "", "/");
        sessionStorage.clear();
      }
    },
  );

  it("shows no game on an account page opened from Home", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/");
    stubApi(emptyWorkspace);
    const gate = render(<AuthGate />);
    try {
      await user.click(
        await screen.findByRole("button", { name: "From template" }),
      );
      await screen.findByRole("textbox", { name: "Scratch" });
      act(() => window.history.back());
      await user.click(
        await screen.findByRole("button", { name: "Your account" }),
      );
      await screen.findByRole("heading", { name: "Your account" });
      const bar = document.querySelector<HTMLElement>(
        ".studio-account-shell header",
      )!;
      expect(bar).not.toHaveTextContent("Shell test");
      expect(within(bar).queryByRole("button", { name: /Jump/u })).toBeNull();
      await user.keyboard("{Control>}k{/Control}");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(window.location.search).toBe("?account-page=account");
      await user.click(screen.getByRole("button", { name: "Back to Studio" }));
      await screen.findByRole("heading", { name: "Your games" });
    } finally {
      gate.unmount();
      window.history.replaceState(null, "", "/");
      sessionStorage.clear();
    }
  });

  it("still loads the entry path’s game after Studio moves to its own path", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", `/?studio-draft=${gameId}`);
    window.history.pushState(null, "", "/");
    const fetch = stubApi((path, init) =>
      typeof init?.body === "string" && init.body.includes('"type":"detail"')
        ? new Response("", { status: 500 })
        : emptyWorkspace(path, init),
    );
    const loads = () =>
      operations(fetch).filter(({ type }) => type === "detail").length;
    const gate = render(<AuthGate />);
    try {
      await user.click(
        await screen.findByRole("button", { name: "From template" }),
      );
      await screen.findByRole("textbox", { name: "Scratch" });
      expect(window.location.pathname).toBe("/studio/1");
      await user.click(
        screen.getByRole("button", { name: "Emotiona Studio home" }),
      );
      // The account page renders Studio again at its own path.
      await user.click(
        await screen.findByRole("button", { name: "Your account" }),
      );
      await user.click(
        await screen.findByRole("button", { name: "Back to Studio" }),
      );
      await screen.findByRole("heading", { name: "Your games" });
      expect(loads()).toBe(0);
      act(() => window.history.go(-2));
      await waitFor(() => expect(loads()).toBe(1));
      expect(window.location.pathname + window.location.search).toBe(
        `/?studio-draft=${gameId}`,
      );
    } finally {
      gate.unmount();
      window.history.replaceState(null, "", "/");
      sessionStorage.clear();
    }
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
  const otherId = "7c1f0f2a-9d55-4a6e-9c2b-1f3a5d8e4b10";

  it.each([
    [`/games/${gameId}`, `/studio/1?studio-draft=${gameId}`],
    [
      `/games/${gameId}?studio-preview=targets`,
      `/studio/1?studio-preview=targets&studio-draft=${gameId}`,
    ],
    [
      `/games/${gameId}?studio-draft=${otherId}`,
      `/studio/1?studio-draft=${otherId}`,
    ],
    [
      `/games/${gameId}?studio-share=${otherId}&revision=${otherId}`,
      `/studio/1?studio-share=${otherId}&revision=${otherId}`,
    ],
    [`/games/${gameId}?studio-draft=`, `/studio/1?studio-draft=${gameId}`],
    [
      `/games/${gameId}?studio-share=`,
      `/studio/1?studio-share=&studio-draft=${gameId}`,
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
        await screen.findByRole("heading", { name: /^Your games$/u }),
      ).toBeVisible();
      expect(window.location.pathname + window.location.search).toBe(to);
    } finally {
      gate.unmount();
      window.history.replaceState(null, "", "/");
      sessionStorage.clear();
    }
  });

  const operations = (fetch: ReturnType<typeof stubApi>) =>
    fetch.mock.calls.flatMap(([path, init]) =>
      path === "/api/games" && typeof init?.body === "string"
        ? [(JSON.parse(init.body) as { operation: { type: string } }).operation]
        : [],
    );

  it("loads the shared revision of an old link", async () => {
    window.history.replaceState(
      null,
      "",
      `/games/${gameId}?studio-share=${otherId}&revision=${otherId}`,
    );
    const fetch = stubApi(emptyWorkspace);
    const gate = render(<AuthGate />);
    try {
      await waitFor(() =>
        expect(operations(fetch)).toContainEqual({
          type: "revision",
          gameId: otherId,
          revisionId: otherId,
        }),
      );
    } finally {
      gate.unmount();
      window.history.replaceState(null, "", "/");
      sessionStorage.clear();
    }
  });

  it("does not retry a failed draft parameter after a remount", async () => {
    window.history.replaceState(
      null,
      "",
      `/games/${gameId}?studio-draft=${gameId}`,
    );
    const fetch = stubApi((path, init) => {
      const body = typeof init?.body === "string" ? init.body : "";
      if (body.includes('"type":"detail"'))
        return Response.json({
          access: "owner",
          gameId,
          title: "Old Reels",
          owner: me.username,
          createdAt: 1,
          savedAt: 2,
          contentRevision: 1,
          visibility: "private",
          visibilityRevision: 1,
          archivedAt: null,
          hasStudioDraft: false,
          lastOpenedAt: null,
          working: {
            activeModel: "solar-ridge",
            view: "targets",
            selectedRunId: null,
            drafts: {},
          },
        });
      if (body.includes('"type":"versionedDraft"'))
        return Response.json({
          gameId,
          draftVersion: 0,
          definition: "",
          editor: "",
        });
      return emptyWorkspace(path, init);
    });
    const count = (type: string) =>
      operations(fetch).filter((operation) => operation.type === type).length;
    const first = render(<AuthGate />);
    let second: ReturnType<typeof render> | undefined;
    try {
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "This game has no Studio draft",
      );
      expect(window.location.pathname + window.location.search).toBe(
        "/studio/1",
      );
      first.unmount();
      second = render(<AuthGate />);
      // A retried load would be sent before Welcome asks for its list.
      await waitFor(() => expect(count("list")).toBe(2));
      expect(count("detail")).toBe(1);
    } finally {
      first.unmount();
      second?.unmount();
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

  it("shows one connection strip on account pages and keeps sign-out failure separate", async () => {
    resetConnectionState();
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/");
    stubApi((path, init) => {
      if (path === "/api/auth/logout") {
        return Promise.reject(new TypeError("Failed to fetch"));
      }
      return emptyWorkspace(path, init);
    });
    const gate = render(<AuthGate />);
    try {
      await user.click(await screen.findByRole("button", { name: "Sign out" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Sign-out failed. Check the connection and try again.",
      );
      expect(document.querySelectorAll("[data-connection-strip]")).toHaveLength(
        1,
      );

      await user.click(screen.getByRole("button", { name: "Your account" }));
      expect(
        await screen.findByRole("heading", { name: "Your account" }),
      ).toBeVisible();
      expect(document.querySelectorAll("[data-connection-strip]")).toHaveLength(
        1,
      );
    } finally {
      gate.unmount();
      resetConnectionState();
      window.history.replaceState(null, "", "/");
      sessionStorage.clear();
    }
  });
});
