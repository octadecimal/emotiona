import "@fontsource-variable/inter/index.css";
import "@slotbench/ui/base.css";
import "@slotbench/ui/styles.css";
import "mechanaria-theme/mechanaria.css";
import "mechanaria-theme/product-colors.css";
import "../src/styles.css";
import type { Preview } from "@storybook/react-vite";

// A theme's colors apply under this attribute. Dialogs open at the end of the
// body, so it sits on <html>.
document.documentElement.setAttribute("data-theme", "mechanaria");

const preview: Preview = {};

export default preview;
