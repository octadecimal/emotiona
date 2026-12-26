import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import { Status, StatusRow } from "./index.ts";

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
