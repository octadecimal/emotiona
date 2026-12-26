import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { Button, IconButton, buttonClassName } from "./index.ts";

describe("buttonClassName", () => {
  it("is quiet by default", () => {
    expect(buttonClassName()).toBe("button");
  });

  it("names the variant, size, icon form and the caller's classes", () => {
    expect(
      buttonClassName({
        variant: "primary",
        size: "small",
        icon: true,
        className: "extra",
      }),
    ).toBe("button button-primary button-small button-icon extra");
  });

  it.each(["primary", "secondary", "danger"] as const)("has %s", (variant) => {
    expect(buttonClassName({ variant })).toBe(`button button-${variant}`);
  });
});

describe("Button", () => {
  it("opts into wrapping without emitting a DOM attribute", () => {
    render(
      <Button variant="secondary" wrap>
        A longer button label
      </Button>,
    );
    const button = screen.getByRole("button", {
      name: "A longer button label",
    });
    expect(button.className).toBe(
      buttonClassName({ variant: "secondary", wrap: true }),
    );
    expect(button).toHaveClass("button-wrap");
    expect(button).not.toHaveAttribute("wrap");
  });

  it("passes attributes, events and the ref to the button", async () => {
    const ref = createRef<HTMLButtonElement>();
    const onClick = vi.fn();
    render(
      <Button ref={ref} type="submit" data-step="one" onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toHaveAttribute("type", "submit");
    expect(button).toHaveAttribute("data-step", "one");
    expect(ref.current).toBe(button);
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe("IconButton", () => {
  it("takes its name from the label", () => {
    render(
      <IconButton label="Close" size="small">
        <svg aria-hidden="true" />
      </IconButton>,
    );
    expect(screen.getByRole("button", { name: "Close" })).toHaveClass(
      "button",
      "button-small",
      "button-icon",
    );
  });

  it("requires a label", () => {
    // @ts-expect-error An icon button has no text, so it needs a label.
    render(<IconButton />);
  });
});
