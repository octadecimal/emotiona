import type { Meta, StoryObj } from "@storybook/react-vite";
import { Skeleton, SkeletonBar } from "./index.ts";

const meta = {
  title: "Parts/Skeleton",
  component: Skeleton,
} satisfies Meta<typeof Skeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Rows: Story = { args: { label: "Loading drafts" } };

export const WithoutIcons: Story = {
  args: { label: "Loading results", showIcon: false, rowWidths: [67, 42] },
};

export const Bar: Story = {
  render: () => <SkeletonBar width={120} height={12} radius={4} />,
};
