import type { Meta, StoryObj } from "@storybook/react-vite";
import { Panel, PanelBody, PanelFooter, PanelHeader } from "./index.ts";

const meta = {
  title: "Parts/Panel",
  component: Panel,
} satisfies Meta<typeof Panel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Parts: Story = {
  render: () => (
    <Panel style={{ maxWidth: 420 }}>
      <PanelHeader>
        <h2 className="ui-heading">Results</h2>
      </PanelHeader>
      <PanelBody>
        <p className="ui-body">A panel holds one group of related things.</p>
      </PanelBody>
      <PanelFooter>
        <p>
          <strong>Estimate.</strong> A footer says what the figures mean or what
          they lack.
        </p>
      </PanelFooter>
    </Panel>
  ),
};
