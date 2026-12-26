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

function ActionsMenu({ stage = false }: { readonly stage?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger asChild>
        <Button variant="secondary">Game actions</Button>
      </MenuTrigger>
      <MenuContent
        aria-label="Game actions"
        align="start"
        sideOffset={8}
        style={stage ? { fontSize: "var(--text-body)" } : undefined}
      >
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
export const StageActions: StoryObj = { render: () => <ActionsMenu stage /> };
