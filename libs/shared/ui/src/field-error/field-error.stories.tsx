import type { Meta, StoryObj } from "@storybook/react-vite";
import { FieldError } from "./index.ts";

const meta = {
  title: "Parts/FieldError",
  component: FieldError,
} satisfies Meta<typeof FieldError>;
export default meta;

export const Message: StoryObj<typeof meta> = {
  args: { children: "Enter a value from 50 to 99.9." },
};
