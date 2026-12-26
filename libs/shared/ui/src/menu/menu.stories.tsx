import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Button } from "../button/index.ts";
import {
  Menu,
  MenuClose,
  MenuContent,
  MenuDivider,
  MenuItem,
  MenuKey,
  MenuTrigger,
} from "./index.ts";

const meta = { title: "Parts/Menu", component: Menu } satisfies Meta<
  typeof Menu
>;
export default meta;

function ActionsMenu() {
  const [open, setOpen] = useState(false);
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger asChild>
        <Button variant="secondary">Game actions</Button>
      </MenuTrigger>
      <MenuContent aria-label="Game actions" align="start" sideOffset={8}>
        <MenuClose asChild>
          <MenuItem>
            Duplicate <MenuKey>D</MenuKey>
          </MenuItem>
        </MenuClose>
        <MenuDivider />
        <MenuItem disabled>Export</MenuItem>
      </MenuContent>
    </Menu>
  );
}

export const Actions: StoryObj = { render: () => <ActionsMenu /> };
