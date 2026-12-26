import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ErrorState } from "./index.ts";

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
