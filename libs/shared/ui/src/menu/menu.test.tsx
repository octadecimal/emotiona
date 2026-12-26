import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { expect, it, vi } from "vitest";
import { menuDividerClassName, menuKeyClassName } from "./index.ts";

it("provides separator and key classes for existing tags", () => {
  expect(menuDividerClassName()).toBe("ui-menu-divider");
  expect(menuKeyClassName("extra")).toBe("ui-key extra");
});
import {
  Menu,
  MenuClose,
  MenuContent,
  MenuDivider,
  MenuItem,
  MenuKey,
  MenuTrigger,
  menuClassName,
} from "./index.ts";

it("keeps the shared menu class and appends a caller class", () => {
  expect(menuClassName()).toBe("ui-menu");
  expect(menuClassName("inline-menu")).toBe("ui-menu inline-menu");
});

it("opens from its trigger and returns focus on Escape or item activation", async () => {
  const user = userEvent.setup();
  const itemRef = createRef<HTMLButtonElement>();
  function Example() {
    const [open, setOpen] = useState(false);
    return (
      <Menu open={open} onOpenChange={setOpen}>
        <MenuTrigger>Actions</MenuTrigger>
        <MenuContent aria-label="Actions">
          <MenuClose asChild>
            <MenuItem ref={itemRef}>
              Duplicate <MenuKey>D</MenuKey>
            </MenuItem>
          </MenuClose>
          <MenuDivider />
          <MenuItem disabled>Export</MenuItem>
        </MenuContent>
      </Menu>
    );
  }
  render(<Example />);
  const trigger = screen.getByRole("button", { name: "Actions" });
  await user.tab();
  expect(trigger).toHaveFocus();
  await user.keyboard("{Enter}");
  const item = screen.getByRole("button", { name: "Duplicate D" });
  expect(itemRef.current).toBe(item);
  expect(item).toHaveFocus();
  expect(screen.getByRole("separator")).toHaveClass("ui-menu-divider");
  expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();

  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(trigger).toHaveFocus());

  await user.keyboard("{Enter}");
  await user.click(screen.getByRole("button", { name: "Duplicate D" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(trigger).toHaveFocus());
});

it("lets the product open and close the menu and restores focus", async () => {
  const onOpenChange = vi.fn();
  const view = (open: boolean) => (
    <Menu open={open} onOpenChange={onOpenChange}>
      <MenuTrigger>Actions</MenuTrigger>
      <MenuContent aria-label="Actions">
        <MenuItem>Duplicate</MenuItem>
      </MenuContent>
    </Menu>
  );
  const { rerender } = render(view(false));
  const trigger = screen.getByRole("button", { name: "Actions" });
  trigger.focus();
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(view(true));
  expect(screen.getByRole("button", { name: "Duplicate" })).toHaveFocus();
  rerender(view(false));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(onOpenChange).not.toHaveBeenCalled();
  await waitFor(() => expect(trigger).toHaveFocus());
});

it("portals menu content outside the product container", () => {
  const { container } = render(
    <Menu open onOpenChange={vi.fn()}>
      <MenuContent aria-label="Actions">Duplicate</MenuContent>
    </Menu>,
  );
  expect(container).not.toContainElement(screen.getByRole("dialog"));
});
