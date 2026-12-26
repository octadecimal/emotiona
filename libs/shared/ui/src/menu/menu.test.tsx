import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { expect, it } from "vitest";
import {
  Menu,
  MenuClose,
  MenuContent,
  MenuDivider,
  MenuItem,
  MenuKey,
  MenuTrigger,
} from "./index.ts";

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
