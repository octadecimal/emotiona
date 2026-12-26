import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastHost, dismissToast, resetToasts, showToast } from "./index.ts";

afterEach(() => {
  cleanup();
  dismissToast();
  vi.useRealTimers();
});

describe("resetToasts", () => {
  beforeEach(() => {
    showToast({ message: "Previous test", durationMs: 0 });
  });
  beforeEach(resetToasts);

  it("clears the active toast when used directly as a test hook", () => {
    render(<ToastHost />);
    expect(screen.queryByText("Previous test")).toBeNull();
  });
});

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function pauseToast(interaction: "hover" | "focus") {
  const dismiss = screen.getByRole("button", { name: "Dismiss" });
  if (interaction === "hover") fireEvent.mouseEnter(dismiss);
  else act(() => dismiss.focus());
}

it.each(["hover", "focus"] as const)(
  "resumes after a host unmounts during %s",
  (interaction) => {
    vi.useFakeTimers();
    const first = render(<ToastHost />);
    act(() => {
      showToast({ message: "Saved", durationMs: 1000 });
    });
    advance(400);
    pauseToast(interaction);
    advance(1000);
    expect(screen.getByText("Saved")).toBeVisible();
    first.unmount();
    render(<ToastHost />);
    advance(599);
    expect(screen.getByText("Saved")).toBeVisible();
    advance(1);
    expect(screen.queryByText("Saved")).toBeNull();
  },
);

it.each(["hover", "focus"] as const)(
  "starts a new timer when replacing a toast during %s",
  (interaction) => {
    vi.useFakeTimers();
    render(<ToastHost />);
    act(() => {
      showToast({ message: "First", durationMs: 1000 });
    });
    pauseToast(interaction);
    act(() => {
      showToast({ message: "Second", durationMs: 1000 });
    });
    expect(screen.queryByText("First")).toBeNull();
    advance(400);
    pauseToast("hover");
    advance(1000);
    expect(screen.getByText("Second")).toBeVisible();
    fireEvent.mouseLeave(screen.getByRole("button", { name: "Dismiss" }));
    advance(599);
    expect(screen.getByText("Second")).toBeVisible();
    advance(1);
    expect(screen.queryByText("Second")).toBeNull();
  },
);

it.each(["Undo", "Dismiss"])("closes the toast when clicking %s", (button) => {
  const action = vi.fn();
  render(<ToastHost />);
  act(() => {
    showToast({
      message: "Archived",
      durationMs: 0,
      action: { label: "Undo", onClick: action },
    });
  });
  fireEvent.click(screen.getByRole("button", { name: button }));
  expect(action).toHaveBeenCalledTimes(button === "Undo" ? 1 : 0);
  expect(screen.queryByText("Archived")).toBeNull();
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

it("resumes only after both hover and focus leave", () => {
  vi.useFakeTimers();
  const action = vi.fn();
  render(
    <>
      <button type="button">Outside</button>
      <ToastHost />
    </>,
  );
  act(() => {
    showToast({
      message: "Saved",
      durationMs: 1000,
      action: { label: "Open", onClick: action },
    });
  });
  act(() => {
    vi.advanceTimersByTime(400);
  });
  const dismiss = screen.getByRole("button", { name: "Dismiss" });
  const open = screen.getByRole("button", { name: "Open" });
  const outside = screen.getByRole("button", { name: "Outside" });
  const toast = screen.getByText("Saved").parentElement!;
  fireEvent.mouseEnter(toast);
  act(() => open.focus());
  fireEvent.mouseLeave(toast);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(screen.getByText("Saved")).toBeVisible();
  act(() => dismiss.focus());
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(screen.getByText("Saved")).toBeVisible();
  fireEvent.mouseEnter(toast);
  act(() => outside.focus());
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(screen.getByText("Saved")).toBeVisible();
  fireEvent.mouseLeave(toast);
  act(() => {
    vi.advanceTimersByTime(599);
  });
  expect(screen.getByText("Saved")).toBeVisible();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(screen.queryByText("Saved")).toBeNull();
});
