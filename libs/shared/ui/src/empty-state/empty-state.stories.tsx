import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../button/index.ts";
import { EmptyState } from "./index.ts";

const meta = {
  title: "Parts/Empty State",
  component: EmptyState,
} satisfies Meta<typeof EmptyState>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Centered: Story = {
  args: {
    title: "No drafts yet",
    description: "Start with a template or create a blank draft.",
    icon: (
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        fill="none"
        stroke="currentColor"
      >
        <path d="M5 4h14v16H5zM8 9h8M8 13h8" />
      </svg>
    ),
    actions: (
      <Button type="button" variant="primary">
        New draft
      </Button>
    ),
  },
};

export const StartAligned: Story = {
  args: { ...Centered.args, title: "Nothing selected", align: "start" },
};
