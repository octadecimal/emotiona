import { expect, test } from "@playwright/test";
import type {} from "./pages/audio.ts";
import { listenToSpeakers, loudness, startedSounds } from "./speakers.ts";

test("audio plays into a supplied output without managing its context", async ({
  page,
}) => {
  await listenToSpeakers(page);
  await page.goto("/e2e/pages/audio.html");
  await expect(page).toHaveTitle("Ready");
  const external = await page.evaluateHandle(() => window.openExternalAudio());
  try {
    const whileSuspended = await external.evaluate(({ audio, context }) => {
      audio.system.sound({ sound: "line-win" }).play();
      return context.state;
    });
    expect(whileSuspended).toBe("suspended");
    expect(await startedSounds(page)).toBe(1);
    expect(await loudness(page)).toBe(0);

    await external.evaluate(({ context }) => context.resume());
    await expect.poll(() => loudness(page)).toBeGreaterThan(0.05);
    const leftOpen = await external.evaluate(({ context, audio }) => {
      Object.defineProperty(document, "visibilityState", { value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      audio.stop();
      return context.state;
    });
    expect(leftOpen).toBe("running");
    await expect.poll(() => loudness(page)).toBeLessThan(0.001);
  } finally {
    await external.evaluate(({ context }) => context.close());
    await external.dispose();
  }
});
