import { expect, test } from "@playwright/test";
import { expectStaticLandscape } from "./landscape-assertions";

test("renders each skyline selection as distinct static artwork", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/e2e/landscape/");
  const paths: (string | null)[][] = [];

  for (const [name, variant] of [
    ["C2", "c2"],
    ["Skyline", "skyline"],
    ["Particles", "particles"],
  ] as const) {
    const frame = page.getByRole("region", { name, exact: true });
    const svg = await expectStaticLandscape(frame, variant);
    const geometry = await svg
      .locator("path")
      .evaluateAll((elements) =>
        elements.map((element) => element.getAttribute("d")),
      );
    expect(geometry.length).toBeGreaterThan(0);
    for (const previous of paths) expect(geometry).not.toEqual(previous);
    paths.push(geometry);
  }
});

test("keeps Welcome mountain timing and honors reduced motion", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/e2e/landscape/");
  const mountain = page.getByRole("region", { name: "Mountains" });
  const art = mountain.locator('.landscape-art[data-landscape="mountains"]');
  const svg = art.locator(":scope > svg");
  await expect(svg).toHaveAttribute("viewBox", "0 0 1600 560");
  expect(
    await art.evaluate(
      (element) => getComputedStyle(element, "::after").backgroundImage,
    ),
  ).toContain("linear-gradient");
  await expect(svg).toHaveCSS("transform", isMobile ? /^matrix\(/ : "none");

  const meteor = art.locator(".ridge-meteor");
  const twinkle = art.locator(".ridge-stars circle").first();
  await expect(meteor).toHaveCSS("animation-name", "meteor");
  await expect(meteor).toHaveCSS("animation-delay", "6s");
  await expect(meteor).toHaveCSS("animation-duration", "24s");
  await expect(twinkle).toHaveCSS("animation-name", "twinkle");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(meteor).toHaveCSS("animation-name", "none");
  await expect(twinkle).toHaveCSS("animation-name", "none");
});
