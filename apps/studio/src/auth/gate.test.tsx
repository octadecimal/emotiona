import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reportUnauthenticated } from "./client";
import { AuthGate } from "./gate";
import { stubLocation } from "./location-stub";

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
    stubApi(() => Response.json(me));
    render(<AuthGate />);
    expect(
      await screen.findByRole("heading", { name: /Welcome to/ }),
    ).toBeVisible();
    expect(replace).not.toHaveBeenCalled();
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
    await screen.findByRole("heading", { name: /Welcome to/ });
    act(() => reportUnauthenticated());
    expect(replace).toHaveBeenCalledWith(
      "/sign-in?expired=1&next=%2Fworkspace",
    );
  });

  it("omits next from the expiry redirect at the root", async () => {
    const { replace } = stubLocation("/");
    stubApi(() => Response.json(me));
    render(<AuthGate />);
    await screen.findByRole("heading", { name: /Welcome to/ });
    act(() => reportUnauthenticated());
    expect(replace).toHaveBeenCalledWith("/sign-in?expired=1");
  });

  it("signs out through the server then navigates", async () => {
    const { assign } = stubLocation("/");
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
    const { assign } = stubLocation("/");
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
