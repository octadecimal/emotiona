import type { Meta, StoryObj } from "@storybook/react-vite";
import { Status, StatusRow } from "./index.ts";

const meta = {
  title: "Parts/Status",
  component: StatusRow,
  args: { status: "passed", label: "Validation" },
} satisfies Meta<typeof StatusRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Icons: Story = {
  render: () => (
    <div style={{ display: "flex", gap: 10 }}>
      <Status status="passed" label="Passed" />
      <Status status="attention" label="Needs attention" />
      <Status status="failed" label="Failed" />
      <Status status="skipped" label="Skipped" />
    </div>
  ),
};

export const Rows: Story = {
  render: () => (
    <div style={{ maxWidth: 480 }}>
      <StatusRow status="passed" label="Validation" value="Complete" />
      <StatusRow
        status="attention"
        label="Draft"
        value="Unsaved changes"
        valueEmphasis="attention"
      />
      <StatusRow status="failed" label="Assets" value="2 missing" />
      <StatusRow status="skipped" label="Review" />
    </div>
  ),
};
