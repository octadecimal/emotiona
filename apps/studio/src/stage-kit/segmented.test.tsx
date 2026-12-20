import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it } from "vitest";
import { SegmentedRadioGroup, SegmentedTabs } from "./segmented";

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
];

it.each(["radio", "tab"] as const)(
  "skips unavailable %ss, wraps focus and keeps the visible label selected",
  async (role) => {
    function Example() {
      const [value, setValue] = useState("quick");
      const props = {
        ariaLabel: "Choices",
        options,
        value,
        onChange: setValue,
      };
      return role === "radio" ? (
        <SegmentedRadioGroup {...props} />
      ) : (
        <SegmentedTabs tabsId="example" {...props} />
      );
    }

    const user = userEvent.setup();
    render(<Example />);
    const quick = screen.getByRole(role, { name: "Quick" });
    const deep = screen.getByRole(role, { name: "Deep" });
    const target = screen.getByRole(role, { name: /Until target.*Continue/ });
    const selection = role === "radio" ? "aria-checked" : "aria-selected";

    expect(deep).toBeDisabled();
    await user.tab();
    expect(quick).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(target).toHaveFocus();
    expect(target).toHaveAttribute(selection, "true");
    expect(quick).toHaveAttribute("tabindex", "-1");
    await user.keyboard("{ArrowRight}");
    expect(quick).toHaveFocus();
    expect(quick).toHaveAttribute(selection, "true");
    await user.keyboard("{End}");
    expect(target).toHaveFocus();
    await user.keyboard("{Home}");
    expect(quick).toHaveFocus();
  },
);
