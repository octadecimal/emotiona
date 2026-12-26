import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../button/index.ts";
import { ToastHost, showToast } from "./index.ts";

const meta = {
  title: "Parts/Toast",
  component: ToastHost,
} satisfies Meta<typeof ToastHost>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Messages: Story = {
  render: () => (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
      <Button
        type="button"
        onClick={() => showToast({ message: "Draft saved" })}
      >
        Show saved toast
      </Button>
      <Button
        type="button"
        onClick={() =>
          showToast({
            message: "Draft archived",
            action: {
              label: "Undo",
              onClick: () => showToast({ message: "Draft restored" }),
            },
          })
        }
      >
        Show toast with action
      </Button>
      <Button
        type="button"
        onClick={() =>
          showToast({
            message:
              "Unable to save this draft. Check the connection and try again.",
            status: "attention",
            durationMs: 0,
          })
        }
      >
        Show persistent warning
      </Button>
      <ToastHost />
    </div>
  ),
};
