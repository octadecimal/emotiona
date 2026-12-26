import "@fontsource-variable/inter";
import "../src/base.css";
import "../src/styles.css";
import "../src/themes/emotiona.css";
import type { Preview } from "@storybook/react-vite";

// A theme's colors apply under this attribute. Dialogs open at the end of the
// body, so it sits on <html>.
document.documentElement.dataset.theme = "emotiona";

const preview: Preview = {};

export default preview;
