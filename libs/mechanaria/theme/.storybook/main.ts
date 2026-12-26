import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  // The shared library's own stories. A new part's stories need no edit here.
  stories: ["../../../shared/ui/src/**/*.stories.tsx"],
  framework: "@storybook/react-vite",
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
};

export default config;
