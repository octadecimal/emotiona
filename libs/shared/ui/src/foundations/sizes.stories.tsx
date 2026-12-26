import type { Meta, StoryObj } from "@storybook/react-vite";
import tokens from "../tokens.css?raw";

// Read from the file, so that the page cannot fall behind it.
const names = [...new Set(tokens.match(/(?<=^\s+)--[\w-]+(?=:)/gmu))];

function sample(name: string) {
  const value = `var(${name})`;
  if (name.startsWith("--font-weight")) return { fontWeight: value };
  if (name.startsWith("--font")) return { fontFamily: value };
  if (name.startsWith("--text")) return { fontSize: value };
  const block = { background: "var(--color-action)", height: 16 };
  if (name.startsWith("--radius")) {
    return { ...block, width: 48, height: 48, borderRadius: value };
  }
  if (name.includes("height")) return { ...block, width: 48, height: value };
  return { ...block, width: value };
}

function Sizes() {
  return (
    <table className="ui-body">
      <tbody>
        {names.map((name) => (
          <tr key={name}>
            <th style={{ textAlign: "left", paddingRight: 16 }}>
              <code className="ui-mono">{name}</code>
            </th>
            <td style={{ padding: "4px 0" }}>
              <div style={sample(name)}>
                {name.startsWith("--font") || name.startsWith("--text")
                  ? "Slotbench 1,234"
                  : null}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const meta = {
  title: "Foundations/Sizes",
  component: Sizes,
} satisfies Meta<typeof Sizes>;

export default meta;

export const All: StoryObj<typeof meta> = {};
