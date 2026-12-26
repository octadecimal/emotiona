import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";
import { Status, StatusRow, statusClassName } from "./index.ts";

it("provides the marker class for a status with its own icon", () => {
  expect(statusClassName()).toBe("ui-status");
  expect(statusClassName("extra")).toBe("ui-status extra");
});

it("names the status using its label", () => {
  type Props = Parameters<typeof Status>[0];
  expectTypeOf<Props>().not.toHaveProperty("role");
  expectTypeOf<Props["aria-label"]>().toEqualTypeOf<undefined>();
  expectTypeOf<Props["aria-labelledby"]>().toEqualTypeOf<undefined>();
  expectTypeOf<Props["aria-hidden"]>().toEqualTypeOf<undefined>();

  render(<Status status="attention" label="Check the draft" />);
  expect(screen.getByRole("img", { name: "Check the draft" })).toHaveAttribute(
    "data-status",
    "attention",
  );
});

it("uses a custom status label or hides the icon for an empty one", () => {
  const { rerender } = render(
    <StatusRow status="failed" label="Validation" statusLabel="Check failed" />,
  );
  expect(screen.getByRole("img", { name: "Check failed" })).toBeVisible();
  rerender(
    <StatusRow status="failed" label="Validation failed" statusLabel="" />,
  );
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByText("Validation failed")).toBeVisible();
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

it("forwards native attributes and the ref to status", () => {
  const ref = createRef<HTMLSpanElement>();
  render(
    <Status
      status="failed"
      ref={ref}
      data-testid="failure"
      className="extra"
    />,
  );
  expect(ref.current).toBe(screen.getByTestId("failure"));
  expect(ref.current).toHaveClass("ui-status", "extra");
  expect(ref.current).toHaveAttribute("aria-hidden", "true");
});
