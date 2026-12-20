import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(resolve("apps/studio/package.json"));
const { chromium, expect } = require("@playwright/test");
const base = process.env.STUDIO_EVIDENCE_URL ?? "http://127.0.0.1:5182";
const directory = dirname(fileURLToPath(import.meta.url));
const approved = pathToFileURL(
  resolve(directory, "approved-draft-1.html"),
).href;
const frames = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 390, height: 844 },
];

const entry = await (await fetch(base + "/src/main.tsx")).text();
const react = entry.match(/"([^"]*\/react\.js[^"]*)"/u)?.[1];
const reactDom = entry.match(/"([^"]*\/react-dom_client\.js[^"]*)"/u)?.[1];
const inter = entry.match(/"([^"]*inter\/index\.css[^"]*)"/u)?.[1];
if (!react || !reactDom || !inter)
  throw new Error("Expected the worktree Vite preview.");

const fixture = `<!DOCTYPE html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Studio multiline choices</title>
<style>
  #fixture { margin: 16px; width: min(286px, calc(100vw - 32px)); }
  .studio-preview .budget-fixture { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 0; border: 0; background: none; }
  .studio-preview .ui-segmented.budget-fixture > button { padding: 10px 12px; border: 1px solid var(--color-line); text-align: left; overflow-wrap: break-word; }
  .budget-fixture b, .budget-fixture small { display: block; }
  .budget-fixture small { margin-top: 4px; font-size: 12px; }
  @media (max-width: 640px) { #fixture { width: calc(100vw - 32px); } }
</style>
<div id="fixture" class="studio-preview"></div>
<script type="module">
  import { injectIntoGlobalHook } from "/@react-refresh";
  injectIntoGlobalHook(window);
  window.$RefreshReg$ = () => {};
  window.$RefreshSig$ = () => (type) => type;
</script>
<script type="module">
  import "${inter}";
  import "/src/styles.css";
  import React from "${react}";
  import ReactDOM from "${reactDom}";
  import { SegmentedRadioGroup } from "/src/stage-kit/segmented.tsx";
  const rows = [
    ["quick", "Quick", "16×16 · 256r"],
    ["standard", "Standard", "24×24 · 512r"],
    ["deep", "Deep", "40×32 · 1024r"],
    ["target", "Until target", "Continue until the target tolerances are met"],
  ];
  const options = rows.map(([value, title, detail]) => ({
    value,
    disabled: value === "deep",
    label: React.createElement("span", null,
      React.createElement("b", null, title),
      React.createElement("small", null, detail),
    ),
  }));
  function Example() {
    const [value, onChange] = React.useState("standard");
    return React.createElement(SegmentedRadioGroup, {
      ariaLabel: "GA budget presets",
      className: "budget-fixture",
      value,
      options,
      onChange,
    });
  }
  ReactDOM.createRoot(document.getElementById("fixture")).render(React.createElement(Example));
</script>`;

const browser = await chromium.launch();
async function capture(locator, name) {
  await locator.screenshot({
    path: resolve(directory, name + ".jpg"),
    type: "jpeg",
    quality: 90,
    animations: "disabled",
  });
}

async function multiline(viewport) {
  const { width } = viewport;
  const studio = await browser.newPage({ viewport });
  const mock = await browser.newPage({ viewport });
  try {
    const fixtureUrl = base + "/slice-2-multiline-fixture";
    await studio.route(fixtureUrl, (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture }),
    );
    await studio.goto(fixtureUrl);
    const studioOptions = studio.getByRole("radiogroup", {
      name: "GA budget presets",
    });
    await studioOptions
      .getByRole("radio", { name: /Standard/u })
      .press("ArrowRight");
    const studioTarget = studioOptions.getByRole("radio", {
      name: /Until target/u,
    });
    await expect(studioTarget).toBeFocused();

    await mock.goto(approved);
    await mock.getByLabel("Review scene").selectOption("cards");
    if (width === 390) {
      await mock
        .getByRole("button", { name: "Inspector", exact: true })
        .filter({ visible: true })
        .first()
        .click();
    }
    const mockOptions = mock.locator('[data-control="preset"]');
    const mockStandard = mockOptions.getByRole("radio", { name: /Standard/u });
    await mockStandard.click();
    await mockStandard.press("ArrowRight");
    for (const [options, suffix] of [
      [studioOptions, "studio"],
      [mockOptions, "approved"],
    ]) {
      await expect(
        options.getByRole("radio", { name: /Deep/u }),
      ).toBeDisabled();
      const selected = options.getByRole("radio", { name: /Until target/u });
      await expect(selected).toBeChecked();
      await selected.blur();
      await capture(options, `cards-${width}-default-${suffix}`);
    }
  } finally {
    await studio.close();
    await mock.close();
  }
}

async function locked(viewport, password) {
  const page = await browser.newPage({ viewport });
  try {
    await page.goto(base);
    await page
      .getByLabel("Username")
      .fill(process.env.STUDIO_EVIDENCE_USERNAME ?? "test");
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page
      .getByRole("button", { name: "Start Orchard Free Spins" })
      .waitFor();
    await page.goto(base + "/?studio-preview=export");
    await page
      .getByRole("button", { name: "Quick start", exact: true })
      .click();
    await page.getByRole("button", { name: "2× payout", exact: true }).click();
    const lock = page.getByRole("button", { name: "Lock conditional chance" });
    await lock.click();
    const group = page.getByRole("radiogroup", { name: "Edit quantity" });
    const chance = group.getByRole("radio", { name: "Chance", exact: true });
    const rtp = group.getByRole("radio", { name: "RTP share" });
    await expect(chance).toBeChecked();
    for (const option of [chance, rtp]) {
      await expect(option).toBeDisabled();
      await expect(option).toHaveAttribute("tabindex", "-1");
    }
    await expect(chance).toHaveCSS(
      "box-shadow",
      "rgb(104, 229, 202) 0px -2px 0px 0px inset",
    );
    await page.mouse.move(1, 1);
    await page.screenshot({
      path: resolve(directory, `mix-${viewport.width}-locked-studio.jpg`),
      type: "jpeg",
      quality: 90,
      animations: "disabled",
    });
    await page
      .getByRole("button", { name: "Unlock conditional chance" })
      .click();
    await expect(chance).toBeEnabled();
    await expect(rtp).toBeEnabled();
  } finally {
    await page.close();
  }
}

try {
  for (const viewport of frames) await multiline(viewport);
  const password = process.env.STUDIO_EVIDENCE_PASSWORD;
  if (password) {
    for (const viewport of frames.filter(
      ({ width }) => width === 1440 || width === 390,
    )) {
      await locked(viewport, password);
    }
  }
} finally {
  await browser.close();
}
