import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";

export async function expectStaticLandscape(
  frame: Locator,
  variant: "c2" | "skyline" | "particles" = "c2",
) {
  const art = frame.locator(`.landscape-art[data-landscape="${variant}"]`);
  const svg = art.locator(":scope > svg");
  await expect(art).toHaveAttribute("aria-hidden", "true");
  await expect(art).toHaveCSS("pointer-events", "none");
  await expect(svg).toBeVisible();
  await expect(art.locator(".ridge-meteor")).toHaveCount(0);
  expect(
    await art.evaluate(
      (element) => element.getAnimations({ subtree: true }).length,
    ),
  ).toBe(0);
  expect(
    await art.evaluate(
      (element) => getComputedStyle(element, "::after").content,
    ),
  ).toBe("none");
  const { width, height } = await svg.evaluate((element) => {
    const { width, height } = element.getBoundingClientRect();
    return { width, height };
  });
  const frameSize = await frame.evaluate((element) => ({
    width: element.clientWidth,
    height: element.clientHeight,
  }));
  expect(Math.abs(width - frameSize.width)).toBeLessThan(1);
  expect(Math.abs(height - frameSize.height)).toBeLessThan(1);
  return svg;
}
