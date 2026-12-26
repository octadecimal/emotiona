import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it } from "vitest";
import { Chip, Dot, chipClassName, dotClassName } from "./index.ts";

it("styles a static or live dot on an existing element", () => {
  expect(dotClassName()).toBe("ui-dot");
  expect(dotClassName(true, "extra")).toBe("ui-dot ui-dot-live extra");
});

it("is neutral by default", () => {
  expect(chipClassName()).toBe("ui-chip");
});

it.each(["good", "attention", "danger", "outline"] as const)(
  "has %s",
  (variant) => {
    expect(chipClassName({ variant, className: "extra" })).toBe(
      `ui-chip ui-chip-${variant} extra`,
    );
  },
);

it("passes attributes and the ref to the chip", () => {
  const ref = createRef<HTMLSpanElement>();
  render(
    <Chip ref={ref} role="status" variant="good">
      Saved
    </Chip>,
  );
  const chip = screen.getByRole("status");
  expect(chip).toHaveClass("ui-chip", "ui-chip-good");
  expect(ref.current).toBe(chip);
});

it("hides its dot from a reader", () => {
  render(
    <>
      <Dot data-testid="still" />
      <Dot data-testid="live" live />
    </>,
  );
  expect(screen.getByTestId("still")).toHaveAttribute("aria-hidden", "true");
  expect(screen.getByTestId("still")).not.toHaveClass("ui-dot-live");
  expect(screen.getByTestId("live")).toHaveClass("ui-dot", "ui-dot-live");
});
