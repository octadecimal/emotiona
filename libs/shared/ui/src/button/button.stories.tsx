import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button, IconButton, buttonClassName } from "./index.ts";

const meta = {
  title: "Parts/Button",
  component: Button,
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

const variants = ["quiet", "primary", "secondary", "danger"] as const;
const sizes = ["default", "small"] as const;
const row = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 8,
  marginBottom: 12,
} as const;

function Plus() {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export const Variants: Story = {
  render: () => (
    <>
      {sizes.map((size) =>
        variants.map((variant) => (
          <div key={`${size}-${variant}`} style={row}>
            <span className="ui-label" style={{ width: 120 }}>
              {variant}, {size}
            </span>
            <Button variant={variant} size={size}>
              <Plus />
              Button
            </Button>
            <Button variant={variant} size={size} disabled>
              Disabled
            </Button>
            <IconButton variant={variant} size={size} label="Add">
              <Plus />
            </IconButton>
            <a className={buttonClassName({ variant, size })} href="#link">
              Link
            </a>
            <a
              className={buttonClassName({ variant, size })}
              aria-disabled="true"
            >
              Disabled link
            </a>
          </div>
        )),
      )}
    </>
  ),
};

export const WrappingLabels: Story = {
  render: () => (
    <div style={{ ...row, width: 140 }}>
      {(["quiet", "primary", "secondary"] as const).map((variant) => (
        <Button key={variant} variant={variant} wrap>
          A longer label that wraps over multiple lines
        </Button>
      ))}
    </div>
  ),
};
