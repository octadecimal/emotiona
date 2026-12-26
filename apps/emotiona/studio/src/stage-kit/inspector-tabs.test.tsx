import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it } from "vitest";
import { TabPanel as SegmentedPanel } from "@slotbench/ui/tabs";
import { InspectorTabs } from "./inspector-tabs";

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

it("links flat Inspector tabs to mounted panels and preserves pending input", async () => {
  function Example() {
    const [value, setValue] = useState("quick");
    return (
      <>
        <InspectorTabs
          ariaLabel="Inspector views"
          tabsId="inspector"
          options={options}
          value={value}
          onChange={setValue}
        />
        <SegmentedPanel
          tabsId="inspector"
          name="quick"
          active={value === "quick"}
        >
          <input aria-label="Priority" defaultValue="1" />
        </SegmentedPanel>
        <SegmentedPanel tabsId="inspector" name="deep" active={false}>
          Unavailable
        </SegmentedPanel>
        <SegmentedPanel
          tabsId="inspector"
          name="target"
          active={value === "target"}
        >
          Matches
        </SegmentedPanel>
      </>
    );
  }

  const user = userEvent.setup();
  render(<Example />);
  const list = screen.getByRole("tablist", { name: "Inspector views" });
  const quick = screen.getByRole("tab", { name: "Quick" });
  const target = screen.getByRole("tab", { name: /Until target/ });
  const panel = screen.getByRole("tabpanel", { name: "Quick" });
  const input = screen.getByRole("textbox", { name: "Priority" });
  expect(list).toHaveClass("studio-inspector-subtabs");
  expect(quick).toHaveAttribute("aria-controls", panel.id);
  await user.clear(input);
  await user.type(input, "12");
  quick.focus();
  await user.keyboard("{ArrowRight}");
  expect(target).toHaveFocus();
  expect(target).toHaveAttribute("aria-selected", "true");
  expect(panel).toHaveAttribute("hidden");
  expect(panel).toHaveAttribute("inert");
  await user.keyboard("{Home}");
  expect(quick).toHaveFocus();
  expect(screen.getByRole("textbox", { name: "Priority" })).toBe(input);
  expect(input).toHaveValue("12");
  await user.keyboard("{End}{ArrowRight}");
  expect(quick).toHaveFocus();
});
