import type { Meta, StoryObj } from "@storybook/react-vite";

function TextStyles() {
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <p className="ui-display">ui-display</p>
      <p className="ui-title">ui-title</p>
      <p className="ui-heading">ui-heading</p>
      <p className="ui-figure">ui-figure 1,234.56</p>
      <p className="ui-body">ui-body 1,234.56</p>
      <p className="ui-label">ui-label</p>
      <p className="ui-eyebrow">ui-eyebrow</p>
      <p className="ui-mono">ui-mono 1,234.56</p>
      <p className="ui-number">ui-number 1,234.56</p>
    </div>
  );
}

const meta = {
  title: "Foundations/Text",
  component: TextStyles,
} satisfies Meta<typeof TextStyles>;

export default meta;

export const All: StoryObj<typeof meta> = {};
