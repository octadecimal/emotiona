import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { TabPanel, Tabs, type TabsAppearance } from "./index.ts";

const meta = {
  title: "Parts/Tabs",
  component: Tabs,
} satisfies Meta<typeof Tabs>;

export default meta;
type Story = StoryObj<typeof meta>;

const options = [
  { value: "details", label: "Details" },
  { value: "run", label: "Run" },
  { value: "history", label: "History", disabled: true },
];

function Example({ appearance }: { appearance: TabsAppearance }) {
  const [value, setValue] = useState("details");
  return (
    <div style={{ maxWidth: 320, marginBottom: 24 }}>
      <Tabs
        appearance={appearance}
        tabsId={appearance}
        ariaLabel={`Views, ${appearance}`}
        options={options}
        value={value}
        onChange={setValue}
      />
      {options.map((option) => (
        <TabPanel
          key={option.value}
          tabsId={appearance}
          name={option.value}
          active={value === option.value}
        >
          <p className="ui-body">{option.label}</p>
        </TabPanel>
      ))}
    </div>
  );
}

export const Appearances: Story = {
  args: {
    tabsId: "views",
    ariaLabel: "Views",
    options,
    value: "details",
    onChange: () => undefined,
  },
  render: () => (
    <>
      <Example appearance="segmented" />
      <Example appearance="underline" />
    </>
  ),
};
