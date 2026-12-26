import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorState } from "./index.ts";

afterEach(() => {
  vi.useRealTimers();
});

it("announces a title without a description", () => {
  render(<ErrorState title="Draft unavailable" />);
  expect(screen.getByRole("alert")).toHaveTextContent("Draft unavailable");
});

it.each(["allowed", "refused"])(
  "shows copy feedback when clipboard access is %s",
  async (access) => {
    vi.useFakeTimers();
    const writeText = vi.fn();
    if (access === "allowed") writeText.mockResolvedValue(undefined);
    else
      writeText.mockRejectedValue(
        new DOMException("Refused", "NotAllowedError"),
      );
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<ErrorState title="Draft unavailable" details="Request failed" />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledExactlyOnceWith("Request failed");
    if (access === "allowed") {
      act(() => {
        vi.advanceTimersByTime(1999);
      });
      expect(screen.getByRole("button", { name: "Copied" })).toBeVisible();
      act(() => {
        vi.advanceTimersByTime(1);
      });
    }
    expect(screen.getByRole("button", { name: "Copy details" })).toBeVisible();
  },
);

describe("ErrorState", () => {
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
});
