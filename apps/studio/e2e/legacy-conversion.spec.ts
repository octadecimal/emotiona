import { expect, test } from "@playwright/test";
import fixed from "../src/legacy-conversion/fixtures/fixed.json" with { type: "json" };
import reels from "../src/legacy-conversion/fixtures/reels.json" with { type: "json" };
import symbols from "../src/legacy-conversion/fixtures/symbols.json" with { type: "json" };

test("verifies original legacy bundles through the signed-in services before drafting", async ({
  page,
}) => {
  await page.goto("/studio/0");
  await expect(
    page.getByRole("heading", { name: "Welcome to Emotiona Studio" }),
  ).toBeVisible();

  const cases = [
    {
      bundle: fixed.bundle,
      stake: "total-wager",
      status: "needs-authoring",
      format: "fixed-payouts",
    },
    {
      bundle: symbols.bundle,
      stake: "one-stake-per-line",
      status: "needs-authoring",
      format: "symbols",
    },
    {
      bundle: reels.bundle,
      stake: "one-stake-per-line",
      status: "ready-for-resolution",
      format: "reel-strips",
    },
  ] as const;

  for (const { bundle, stake, status, format } of cases) {
    const raw = JSON.stringify(bundle, null, 2);
    const result = await page.evaluate(
      async ({ raw, stake, format }) => {
        const path = "/src/legacy-conversion/legacy-conversion.ts";
        const { readLegacy } = (await import(
          path
        )) as typeof import("../src/legacy-conversion/legacy-conversion");
        const archive = await readLegacy(
          new TextEncoder().encode(raw),
          new AbortController().signal,
        );
        return {
          preserved: new TextDecoder().decode(archive.originalBytes),
          format: archive.historical.format,
          status: archive.convert({ draftId: "copy-" + format, stake }).report
            .status,
        };
      },
      { raw, stake, format },
    );
    expect(result).toEqual({ preserved: raw, format, status });
  }

  const changed = JSON.stringify({
    ...reels.bundle,
    fingerprint: "0".repeat(64),
  });
  const replay = page.waitForResponse("**/api/v3/replay");
  await expect(
    page.evaluate(async (raw) => {
      const path = "/src/legacy-conversion/legacy-conversion.ts";
      const { readLegacy } = (await import(
        path
      )) as typeof import("../src/legacy-conversion/legacy-conversion");
      await readLegacy(
        new TextEncoder().encode(raw),
        new AbortController().signal,
      );
    }, changed),
  ).rejects.toThrow();
  expect((await replay).status()).toBe(422);
});
