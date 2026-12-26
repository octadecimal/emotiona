import type { Meta, StoryObj } from "@storybook/react-vite";
import { Chip, Dot, chipClassName } from "./index.ts";

const meta = {
  title: "Parts/Chip",
  component: Chip,
} satisfies Meta<typeof Chip>;

export default meta;
type Story = StoryObj<typeof meta>;

const variants = ["neutral", "good", "attention", "danger", "outline"] as const;

export const Variants: Story = {
  render: () => (
    <>
      {variants.map((variant) => (
        <div
          key={variant}
          style={{ display: "flex", gap: 8, marginBottom: 12 }}
        >
          <span className="ui-label" style={{ width: 80 }}>
            {variant}
          </span>
          <Chip variant={variant}>Chip</Chip>
          <Chip variant={variant}>
            <Dot />
            With a dot
          </Chip>
          <Chip variant={variant}>
            <Dot live />
            Live
          </Chip>
          <button type="button" className={chipClassName({ variant })}>
            Press
          </button>
        </div>
      ))}
    </>
  ),
};
