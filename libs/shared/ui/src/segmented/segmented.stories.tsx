import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Segmented } from "./index.ts";

const meta = {
  title: "Parts/Segmented",
  component: Segmented,
} satisfies Meta<typeof Segmented>;

export default meta;
type Story = StoryObj<typeof meta>;

const options = [
  { value: "quick", label: "Quick" },
  { value: "deep", label: "Deep" },
  { value: "exact", label: "Exact", disabled: true },
];

function Example() {
  const [value, setValue] = useState("quick");
  return (
    <Segmented
      ariaLabel="Run length"
      options={options}
      value={value}
      onChange={setValue}
    />
  );
}

export const Choosing: Story = {
  args: {
    ariaLabel: "Run length",
    options,
    value: "quick",
    onChange: () => undefined,
  },
  render: () => <Example />,
};
