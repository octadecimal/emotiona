import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConnectionStrip,
  reportConnectionLost,
  resetConnectionState,
} from "./connection-strip";

beforeEach(() => {
  resetConnectionState();
});

afterEach(() => {
  cleanup();
  resetConnectionState();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ConnectionStrip", () => {
  it("shows on network failure, ignores HTTP error replies and aborts, and clears when reachable again", async () => {
    const fetchMock = vi
      .fn<typeof window.fetch>()
      // Ordinary 500 error reply: server answered, strip stays hidden.
      .mockResolvedValueOnce(new Response("boom", { status: 500 }))
      // Aborted request: ignored.
      .mockRejectedValueOnce(new DOMException("Aborted", "AbortError"))
      // Unreachable network failure: strip shows.
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      // Failed retry probe: stays visible without flickering.
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      // Subsequent API response: clears strip automatically.
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<ConnectionStrip />);
    expect(
      screen.queryByRole("region", { name: "Connection status" }),
    ).toBeNull();

    await window.fetch("/api/games");
    expect(
      screen.queryByRole("region", { name: "Connection status" }),
    ).toBeNull();

    const controller = new AbortController();
    controller.abort();
    await expect(
      window.fetch("/api/games", { signal: controller.signal }),
    ).rejects.toThrow();
    expect(
      screen.queryByRole("region", { name: "Connection status" }),
    ).toBeNull();

    await expect(window.fetch("/api/games")).rejects.toThrow("Failed to fetch");
    expect(
      await screen.findByRole("region", { name: "Connection status" }),
    ).toHaveTextContent(
      "Studio lost its connection. Edits are kept in this browser.",
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      screen.getByRole("region", { name: "Connection status" }),
    ).toBeVisible();

    await window.fetch("/api/games");
    expect(
      screen.queryByRole("region", { name: "Connection status" }),
    ).toBeNull();
  });

  it("clears when Retry succeeds against /api/health", async () => {
    const fetchMock = vi
      .fn<typeof window.fetch>()
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<ConnectionStrip />);
    act(() => reportConnectionLost());
    expect(
      screen.getByRole("region", { name: "Connection status" }),
    ).toBeVisible();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      screen.queryByRole("region", { name: "Connection status" }),
    ).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/health",
      expect.objectContaining({ method: "GET", cache: "no-store" }),
    );
  });

  it("shows on browser offline and clears on online when /api/health answers", async () => {
    const fetchMock = vi
      .fn<typeof window.fetch>()
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<ConnectionStrip />);
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(
      screen.getByRole("region", { name: "Connection status" }),
    ).toBeVisible();

    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
    });
    expect(
      screen.queryByRole("region", { name: "Connection status" }),
    ).toBeNull();
  });

  it("treats 502, 504, and 520-524 as unreachable while keeping 503 as an ordinary reply", async () => {
    const fetchMock = vi
      .fn<typeof window.fetch>()
      // 503 is an ordinary Emotiona reply and must not raise the strip.
      .mockResolvedValueOnce(new Response("busy", { status: 503 }))
      // 502 raises the strip.
      .mockResolvedValueOnce(new Response("bad gateway", { status: 502 }))
      // 504 and 520-524 keep the strip up and never clear it.
      .mockResolvedValueOnce(new Response("timeout", { status: 504 }))
      .mockResolvedValueOnce(new Response("cf error", { status: 522 }))
      // 503 proves Emotiona itself answered and clears the strip.
      .mockResolvedValueOnce(new Response("busy", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<ConnectionStrip />);

    await window.fetch("/api/games");
    expect(
      screen.queryByRole("region", { name: "Connection status" }),
    ).toBeNull();

    await window.fetch("/api/games");
    expect(
      await screen.findByRole("region", { name: "Connection status" }),
    ).toBeVisible();

    await window.fetch("/api/games");
    await window.fetch("/api/games");
    expect(
      screen.getByRole("region", { name: "Connection status" }),
    ).toBeVisible();

    await window.fetch("/api/games");
    expect(
      screen.queryByRole("region", { name: "Connection status" }),
    ).toBeNull();
  });
});
