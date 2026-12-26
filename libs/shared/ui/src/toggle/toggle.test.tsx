import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { expect, it, vi } from "vitest";
import { Toggle, toggleClassName } from "./index.ts";

it("adds the caller's classes", () => {
  expect(toggleClassName("extra")).toBe("ui-toggle extra");
});

it("is a switch that reports the next state", async () => {
  const ref = createRef<HTMLButtonElement>();
  function Example() {
    const [on, setOn] = useState(false);
    return (
      <Toggle
        ref={ref}
        aria-label="Ante bet"
        data-step="one"
        checked={on}
        onCheckedChange={setOn}
      />
    );
  }
  const user = userEvent.setup();
  render(<Example />);
  const toggle = screen.getByRole("switch", { name: "Ante bet" });
  expect(toggle).toHaveClass("ui-toggle");
  expect(toggle).toHaveAttribute("type", "button");
  expect(toggle).toHaveAttribute("data-step", "one");
  expect(ref.current).toBe(toggle);
  expect(toggle).not.toBeChecked();
  await user.click(toggle);
  expect(toggle).toBeChecked();
  await user.keyboard(" ");
  expect(toggle).not.toBeChecked();
});

it("does not change when disabled or when the click is prevented", async () => {
  const change = vi.fn();
  render(
    <>
      <Toggle
        aria-label="Disabled"
        checked={false}
        disabled
        onCheckedChange={change}
      />
      <Toggle
        aria-label="Held"
        checked={false}
        onClick={(event) => event.preventDefault()}
        onCheckedChange={change}
      />
    </>,
  );
  await userEvent.click(screen.getByRole("switch", { name: "Disabled" }));
  await userEvent.click(screen.getByRole("switch", { name: "Held" }));
  expect(change).not.toHaveBeenCalled();
});
