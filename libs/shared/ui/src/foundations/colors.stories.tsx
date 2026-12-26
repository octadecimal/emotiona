import type { Meta, StoryObj } from "@storybook/react-vite";
import { colorNames } from "../themes/color-names.ts";

function Colors() {
  return (
    <ul
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
        gap: 12,
        padding: 0,
        listStyle: "none",
      }}
    >
      {colorNames.map((name) => (
        <li key={name} style={{ display: "flex", alignItems: "center" }}>
          <span
            style={{
              flex: "none",
              width: 40,
              height: 40,
              marginRight: 10,
              border: "1px solid var(--color-line-strong)",
              borderRadius: "var(--radius-control)",
              background: `var(${name})`,
            }}
          />
          <code className="ui-mono">{name}</code>
        </li>
      ))}
    </ul>
  );
}

const meta = {
  title: "Foundations/Colors",
  component: Colors,
} satisfies Meta<typeof Colors>;

export default meta;

export const All: StoryObj<typeof meta> = {};
