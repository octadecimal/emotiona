import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it } from "vitest";
import { TabPanel, Tabs, tabsClassName } from "./index.ts";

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

it("names both looks and the caller's classes", () => {
  expect(tabsClassName()).toBe("ui-segmented");
  expect(tabsClassName({ appearance: "underline", className: "extra" })).toBe(
    "ui-tabs extra",
  );
});

it("skips unavailable tabs, wraps focus and keeps the visible label selected", async () => {
  function Example() {
    const [value, setValue] = useState("quick");
    return (
      <Tabs
        tabsId="example"
        ariaLabel="Choices"
        options={options}
        value={value}
        onChange={setValue}
      />
    );
  }

  const user = userEvent.setup();
  render(<Example />);
  const quick = screen.getByRole("tab", { name: "Quick" });
  const deep = screen.getByRole("tab", { name: "Deep" });
  const target = screen.getByRole("tab", { name: /Until target.*Continue/ });
  const custom = screen.getByRole("tab", { name: "Custom" });

  expect(deep).toBeDisabled();
  await user.tab();
  expect(quick).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(target).toHaveFocus();
  expect(target).toHaveAttribute("aria-selected", "true");
  expect(quick).toHaveAttribute("tabindex", "-1");
  await user.keyboard("{ArrowRight}");
  expect(custom).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(quick).toHaveFocus();
  expect(quick).toHaveAttribute("aria-selected", "true");
  await user.keyboard("{End}");
  expect(custom).toHaveFocus();
  await user.keyboard("{Home}");
  expect(quick).toHaveFocus();
  // Left wraps to the last choice, then steps back over the unavailable one.
  await user.keyboard("{ArrowLeft}");
  expect(custom).toHaveFocus();
  expect(custom).toHaveAttribute("aria-selected", "true");
  await user.keyboard("{ArrowLeft}{ArrowLeft}");
  expect(quick).toHaveFocus();
  // Up and down are left to the page.
  await user.keyboard("{ArrowDown}");
  expect(quick).toHaveFocus();
  await user.keyboard("{ArrowUp}");
  expect(quick).toHaveFocus();
});

it("links underlined tabs to mounted panels and preserves pending input", async () => {
  function Example() {
    const [value, setValue] = useState("quick");
    return (
      <>
        <Tabs
          appearance="underline"
          ariaLabel="Inspector views"
          tabsId="inspector"
          options={options}
          value={value}
          onChange={setValue}
        />
        <TabPanel tabsId="inspector" name="quick" active={value === "quick"}>
          <input aria-label="Priority" defaultValue="1" />
        </TabPanel>
        <TabPanel tabsId="inspector" name="deep" active={false}>
          Unavailable
        </TabPanel>
        <TabPanel tabsId="inspector" name="target" active={value === "target"}>
          Matches
        </TabPanel>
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
  expect(list).toHaveClass("ui-tabs");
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
