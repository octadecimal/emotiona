import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "./confirm-dialog";
import {
  ConnectionStrip,
  reportConnectionLost,
  resetConnectionState,
} from "./connection-strip";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { FieldError } from "./field-error";
import { Skeleton } from "./skeleton";
import { StatusRow } from "./status-row";
import { ToastHost, dismissToast, resetToasts, showToast } from "./toast";

beforeEach(() => {
  resetToasts();
  resetConnectionState();
});

afterEach(() => {
  cleanup();
  resetToasts();
  resetConnectionState();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("StatusRow", () => {
  it("renders all four Rule 3a status values with neutral label and value text", () => {
    render(
      <div>
        <StatusRow status="passed" label="RTP check" value="96.00%" />
        <StatusRow
          status="attention"
          label="Draft state"
          value="Not saved"
          valueEmphasis="attention"
        />
        <StatusRow status="failed" label="Payouts" value="2 missing" />
        <StatusRow status="skipped" label="Replay" value="Not run" />
      </div>,
    );

    expect(screen.getByRole("img", { name: "Passed" })).toHaveAttribute(
      "data-status",
      "passed",
    );
    expect(
      screen.getByRole("img", { name: "Needs attention" }),
    ).toHaveAttribute("data-status", "attention");
    expect(screen.getByRole("img", { name: "Failed" })).toHaveAttribute(
      "data-status",
      "failed",
    );
    expect(screen.getByRole("img", { name: "Skipped" })).toHaveAttribute(
      "data-status",
      "skipped",
    );
    expect(screen.getByText("Not saved")).toHaveAttribute(
      "data-emphasis",
      "attention",
    );
    expect(screen.getByText("96.00%")).not.toHaveAttribute("data-emphasis");
  });
});

describe("EmptyState", () => {
  it("renders centred and start-aligned empty states with optional actions", () => {
    const { container } = render(
      <>
        <EmptyState
          title="No saved games yet"
          description="Start from a template."
          icon={<span data-testid="empty-icon" />}
          actions={
            <button type="button" className="button button-primary">
              New game
            </button>
          }
        />
        <EmptyState
          align="start"
          title="Nothing selected"
          description="Select a symbol to edit it."
        />
      </>,
    );

    expect(screen.getByText("No saved games yet")).toBeVisible();
    expect(screen.getByRole("button", { name: "New game" })).toBeVisible();
    expect(container.querySelectorAll(".ui-empty")[1]).toHaveAttribute(
      "data-align",
      "start",
    );
  });
});

describe("Skeleton", () => {
  it("announces status immediately and reveals skeleton bars after 300ms", () => {
    vi.useFakeTimers();
    const { container } = render(
      <Skeleton label="Loading Analyze…" rows={3} />,
    );

    expect(screen.getByText("Loading Analyze…")).toHaveAttribute(
      "role",
      "status",
    );
    expect(container.querySelector(".ui-skeleton-rows")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(container.querySelector(".ui-skeleton-rows")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container.querySelectorAll(".ui-skeleton-row")).toHaveLength(3);
  });
});

describe("ErrorState and FieldError", () => {
  it("announces load failure, supports Try again and Copy details", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(
      <ErrorState
        title="Could not load run 62d230f0"
        description="The service did not answer. Your draft is safe in this browser."
        details="GET /api/generation/jobs/62d230f0 -> 503"
        onRetry={onRetry}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not load run 62d230f0 The service did not answer. Your draft is safe in this browser.",
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Copy details" }));
    expect(writeText).toHaveBeenCalledWith(
      "GET /api/generation/jobs/62d230f0 -> 503",
    );
    expect(await screen.findByRole("button", { name: "Copied" })).toBeVisible();
  });

  it("renders field errors with alert role and omits empty ones", () => {
    const { rerender } = render(<FieldError>{""}</FieldError>);
    expect(screen.queryByRole("alert")).toBeNull();

    rerender(
      <FieldError id="rtp-err">Enter a value from 50 to 99.9.</FieldError>,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveAttribute("id", "rtp-err");
    expect(alert).toHaveTextContent("Enter a value from 50 to 99.9.");
  });
});

describe("ConfirmDialog", () => {
  it("closes on Escape unless pending, and keeps error visible", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    const { rerender } = render(
      <ConfirmDialog
        open
        title="Delete Night Market 243?"
        description="This cannot be undone."
        confirmLabel="Delete game"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    );

    const dialog = screen.getByRole("alertdialog", {
      name: "Delete Night Market 243?",
    });
    expect(dialog).toHaveAttribute("data-studio-dialog", "");
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);

    onCancel.mockClear();
    rerender(
      <ConfirmDialog
        open
        pending
        error="Temporary failure."
        title="Delete Night Market 243?"
        description="This cannot be undone."
        confirmLabel="Deleting…"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Temporary failure.");
    await user.keyboard("{Escape}");
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Deleting…" })).toBeDisabled();
  });
});

describe("ToastHost", () => {
  it("announces once without stealing focus, replaces one at a time, and pauses on hover", () => {
    vi.useFakeTimers();
    const undo = vi.fn();
    render(
      <>
        <button type="button">Keep focus</button>
        <ToastHost />
      </>,
    );
    const button = screen.getByRole("button", { name: "Keep focus" });
    button.focus();
    expect(button).toHaveFocus();

    act(() => {
      showToast({
        message: "Champion A applied · 22 edits",
        action: { label: "Undo", onClick: undo },
      });
    });

    expect(button).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Champion A applied · 22 edits",
    );

    // Pausing on hover prevents premature dismissal.
    const toast = document.querySelector("[data-toast]")!;
    fireEvent.mouseEnter(toast);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByText("Champion A applied · 22 edits")).toBeVisible();

    fireEvent.mouseLeave(toast);
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.queryByText("Champion A applied · 22 edits")).toBeNull();

    // Only one toast at a time.
    act(() => {
      showToast({ message: "First" });
      showToast({ message: "Second" });
    });
    expect(screen.queryByText("First")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Second");
    act(() => dismissToast());
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("keeps remaining duration when switching hosts and still pauses on hover", () => {
    vi.useFakeTimers();
    const first = render(<ToastHost />);
    act(() => {
      showToast({ message: "Saved draft", durationMs: 6000 });
    });

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByText("Saved draft")).toBeVisible();

    // Unmounting Host A and mounting Host B keeps only the remaining 2000ms.
    first.unmount();
    render(<ToastHost />);
    expect(screen.getByText("Saved draft")).toBeVisible();

    // Hover on the new host pauses the remaining 2000ms.
    const toast = document.querySelector("[data-toast]")!;
    fireEvent.mouseEnter(toast);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText("Saved draft")).toBeVisible();

    // Leaving resumes with the remaining 2000ms (not a restarted 6000ms).
    fireEvent.mouseLeave(toast);
    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(screen.getByText("Saved draft")).toBeVisible();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText("Saved draft")).toBeNull();
  });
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
