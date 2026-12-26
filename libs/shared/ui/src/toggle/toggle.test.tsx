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

it.each([true, "true"] as const)(
  "does not change when aria-disabled is %j",
  async (disabled) => {
    const change = vi.fn();
    const click = vi.fn();
    const user = userEvent.setup();
    render(
      <Toggle
        aria-label="Locked"
        aria-disabled={disabled}
        checked={false}
        onClick={click}
        onCheckedChange={change}
      />,
    );
    await user.tab();
    await user.keyboard(" {Enter}");
    await user.click(screen.getByRole("switch", { name: "Locked" }));
    expect(click).toHaveBeenCalledTimes(3);
    expect(change).not.toHaveBeenCalled();
  },
);

it('stays usable when aria-disabled is "false"', async () => {
  const change = vi.fn();
  render(
    <Toggle
      aria-label="Open"
      aria-disabled="false"
      checked={false}
      onCheckedChange={change}
    />,
  );
  await userEvent.click(screen.getByRole("switch", { name: "Open" }));
  expect(change).toHaveBeenCalledExactlyOnceWith(true);
});
