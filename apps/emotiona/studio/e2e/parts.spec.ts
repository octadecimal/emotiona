import { expect, test, type Locator, type Page } from "@playwright/test";

async function styles(elements: Locator) {
  return elements.evaluateAll((nodes) => {
    const result: Record<string, Record<string, string>> = {};
    for (const [index, node] of nodes.entries()) {
      const name = Array.from(node.classList)
        .filter((token) => token !== "studio-preview")
        .join(" ");
      // Compare inherited text metrics where text is drawn, including in fields.
      const hasText =
        node.matches("input, select, textarea") ||
        Array.from(node.childNodes).some(
          (child) =>
            child.nodeType === Node.TEXT_NODE && child.textContent?.trim(),
        );
      for (const pseudo of ["", "::before", "::after"]) {
        const style = getComputedStyle(node, pseudo);
        if (pseudo && style.content === "none") continue;
        result[`${index} ${name || node.tagName}${pseudo}`] =
          Object.fromEntries(
            Array.from(style)
              .filter(
                (prop) =>
                  hasText || (prop !== "font-size" && prop !== "line-height"),
              )
              .filter((name) => !name.startsWith("--"))
              .map((name) => [name, style.getPropertyValue(name)]),
          );
      }
    }
    return result;
  });
}

async function sample(page: Page, studio: boolean) {
  const results = [];
  for (const [surface, ready] of [
    ["parts", ".ui-toast"],
    ["menu", ".ui-menu-item"],
    ["dialog", ".ui-dialog"],
    ["confirm", ".ui-field-error"],
  ] as const) {
    await page.goto(
      `/e2e/parts.html?surface=${surface}${studio ? "&studio" : ""}`,
    );
    await page.locator(ready).first().waitFor();
    await page.addStyleTag({
      content:
        "*, *::before, *::after { transition: none !important; animation: none !important; }",
    });
    await page.evaluate(() => document.fonts.ready);
    const parts = page.locator("body [class]:not(main), body [class] *");
    results.push(await styles(parts));
    if (surface === "dialog" || surface === "confirm") continue;
    for (const selector of surface === "menu"
      ? [".ui-menu-item"]
      : [
          ".button-primary",
          "button.ui-chip",
          ".ui-field",
          ".ui-toggle",
          ".ui-segmented > button",
          ".ui-tabs > button",
        ]) {
      const control = page.locator(selector).first();
      await page.keyboard.press("Tab");
      await control.focus();
      expect(
        await control.evaluate((node) => node.matches(":focus-visible")),
      ).toBe(true);
      results.push(await styles(control));
      await control.blur();
      await control.hover();
      expect(await control.evaluate((node) => node.matches(":hover"))).toBe(
        true,
      );
      results.push(await styles(control));
    }
    if (surface === "parts") {
      // Both resets share defaults. Vary the surrounding text to expose missing declarations.
      if (!studio) {
        await page.addStyleTag({
          content:
            "main { font-size: 16px; line-height: 1.6; font-weight: 700; color: var(--color-warning); }",
        });
      }
      const messages = page.locator(
        ".ui-status-row, .ui-empty-copy, .ui-error, .ui-field-error, .ui-toast, .ui-panel-footer",
      );
      results.push(
        await messages.evaluateAll((nodes) =>
          nodes.map((node) => {
            const { color, fontSize, lineHeight } = getComputedStyle(node);
            return { color, fontSize, lineHeight };
          }),
        ),
        await page
          .locator(".ui-toast")
          .evaluate((node) => getComputedStyle(node).fontWeight),
      );
    }
  }
  return results;
}

test("shared parts look the same with Studio and the standalone reset", async ({
  page,
}, testInfo) => {
  const phone = testInfo.project.name === "narrow-phone";
  await page.setViewportSize({
    width: phone ? 390 : 1440,
    height: phone ? 844 : 900,
  });
  const studio = await sample(page, true);
  expect(await sample(page, false)).toEqual(studio);
});
