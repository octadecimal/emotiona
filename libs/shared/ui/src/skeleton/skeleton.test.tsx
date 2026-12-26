import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Skeleton, SkeletonBar } from "./index.ts";

afterEach(() => {
  vi.useRealTimers();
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

it("lets callers size a decorative bar", () => {
  render(<SkeletonBar width="50%" height={9} radius={3} data-testid="bar" />);
  expect(screen.getByTestId("bar")).toHaveStyle({
    width: "50%",
    height: "9px",
    borderRadius: "3px",
  });
  expect(screen.getByTestId("bar")).toHaveAttribute("aria-hidden", "true");
});
