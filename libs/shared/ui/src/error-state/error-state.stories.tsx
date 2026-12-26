import type { Meta, StoryObj } from "@storybook/react-vite";
import { ErrorState } from "./index.ts";

const meta = {
  title: "Parts/Error State",
  component: ErrorState,
} satisfies Meta<typeof ErrorState>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithRecovery: Story = {
  args: {
    title: "Could not load drafts",
    description: "The service did not answer.",
    details: "GET /api/drafts → 503",
    onRetry: () => window.location.reload(),
  },
};

export const TitleOnly: Story = { args: { title: "Draft unavailable" } };
