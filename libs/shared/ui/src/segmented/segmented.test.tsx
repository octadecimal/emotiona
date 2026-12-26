import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { expect, it } from "vitest";
import { Segmented, segmentedClassName } from "./index.ts";

const options = [
  { value: "quick", label: "Quick" },
  { value: "deep", label: "Deep", disabled: true },
  {
    value: "target",
    label: (
      <span>
        <strong>Until target</strong>
        <br />
        <small>Continue until the target tolerances are met</small>
      </span>
    ),
  },
  { value: "custom", label: "Custom" },
];

it("adds the caller's classes", () => {
  expect(segmentedClassName("extra")).toBe("ui-segmented extra");
});

it("skips unavailable radios, wraps focus and keeps the visible label selected", async () => {
  function Example() {
    const [value, setValue] = useState("quick");
    return (
      <Segmented
        ariaLabel="Choices"
        options={options}
        value={value}
        onChange={setValue}
      />
    );
  }

  const user = userEvent.setup();
  render(<Example />);
  const quick = screen.getByRole("radio", { name: "Quick" });
  const deep = screen.getByRole("radio", { name: "Deep" });
  const target = screen.getByRole("radio", { name: /Until target.*Continue/ });
  const custom = screen.getByRole("radio", { name: "Custom" });

  expect(deep).toBeDisabled();
  await user.tab();
  expect(quick).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(target).toHaveFocus();
  expect(target).toHaveAttribute("aria-checked", "true");
  expect(quick).toHaveAttribute("tabindex", "-1");
  await user.keyboard("{ArrowRight}");
  expect(custom).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(quick).toHaveFocus();
  expect(quick).toHaveAttribute("aria-checked", "true");
  await user.keyboard("{End}");
  expect(custom).toHaveFocus();
  await user.keyboard("{Home}");
  expect(quick).toHaveFocus();
  // Left wraps to the last choice, then steps back over the unavailable one.
  await user.keyboard("{ArrowLeft}");
  expect(custom).toHaveFocus();
  expect(custom).toHaveAttribute("aria-checked", "true");
  await user.keyboard("{ArrowLeft}{ArrowLeft}");
  expect(quick).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  expect(target).toHaveFocus();
  await user.keyboard("{ArrowUp}");
  expect(quick).toHaveFocus();
});

it("passes attributes and the ref to the group and each choice", () => {
  const ref = createRef<HTMLDivElement>();
  render(
    <Segmented
      ref={ref}
      data-step="group"
      className="extra"
      ariaLabel="Speed"
      value={2}
      onChange={() => undefined}
      options={[
        { value: 1, label: "Slow" },
        {
          value: 2,
          label: "Fast",
          attributes: { "data-step": "choice", title: "Twice as fast" },
        },
      ]}
    />,
  );
  const group = screen.getByRole("radiogroup", { name: "Speed" });
  expect(group).toHaveClass("ui-segmented", "extra");
  expect(group).toHaveAttribute("data-step", "group");
  expect(ref.current).toBe(group);
  const fast = screen.getByRole("radio", { name: "Fast" });
  expect(fast).toHaveAttribute("data-step", "choice");
  expect(fast).toHaveAttribute("title", "Twice as fast");
  expect(fast).toHaveAttribute("tabindex", "0");
});
