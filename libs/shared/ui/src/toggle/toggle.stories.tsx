import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Toggle } from "./index.ts";

const meta = {
  title: "Parts/Toggle",
  component: Toggle,
} satisfies Meta<typeof Toggle>;

export default meta;
type Story = StoryObj<typeof meta>;

function Example({
  initial,
  disabled,
}: {
  initial: boolean;
  disabled: boolean;
}) {
  const [checked, setChecked] = useState(initial);
  const name = `${initial ? "on" : "off"}${disabled ? ", disabled" : ""}`;
  return (
    <div style={{ display: "flex", gap: 12, marginBottom: 12 }}>
      <Toggle
        aria-label={name}
        checked={checked}
        disabled={disabled}
        onCheckedChange={setChecked}
      />
      <span className="ui-label">{name}</span>
    </div>
  );
}

export const States: Story = {
  args: { checked: false },
  render: () => (
    <>
      <Example initial={false} disabled={false} />
      <Example initial disabled={false} />
      <Example initial={false} disabled />
      <Example initial disabled />
    </>
  ),
};
