import type { Meta, StoryObj } from "@storybook/react-vite";
import { Field, SelectField, TextAreaField } from "./index.ts";

const meta = {
  title: "Parts/Field",
  component: Field,
} satisfies Meta<typeof Field>;

export default meta;
type Story = StoryObj<typeof meta>;

const row = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 8,
  marginBottom: 12,
} as const;

export const Kinds: Story = {
  render: () => (
    <>
      {[
        { state: "rest", props: {} },
        { state: "disabled", props: { disabled: true } },
        { state: "invalid", props: { "aria-invalid": true } },
      ].map(({ state, props }) => (
        <div key={state} style={row}>
          <span className="ui-label" style={{ width: 80 }}>
            {state}
          </span>
          <Field {...props} aria-label={`Text, ${state}`} placeholder="Name" />
          <Field
            {...props}
            aria-label={`Password, ${state}`}
            type="password"
            defaultValue="test"
          />
          <Field
            {...props}
            aria-label={`Number, ${state}`}
            type="number"
            defaultValue={3}
          />
          <SelectField {...props} aria-label={`Select, ${state}`}>
            <option>Base game</option>
            <option>Free spins</option>
          </SelectField>
          <TextAreaField
            {...props}
            aria-label={`Text area, ${state}`}
            rows={3}
            defaultValue="A longer note"
          />
        </div>
      ))}
    </>
  ),
};
