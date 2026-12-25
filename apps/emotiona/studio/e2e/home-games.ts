export async function mockOwnedGames(
  page: import("@playwright/test").Page,
  games: unknown[],
  summaries?: () => Promise<readonly unknown[]>,
) {
  await page.route("**/api/games", async (route) => {
    const request = route.request();
    const payload =
      request.method() === "POST"
        ? (request.postDataJSON() as {
            operation?: { type?: string; scope?: string };
          } | null)
        : null;
    if (
      payload?.operation?.type === "list" &&
      payload.operation.scope === "owned"
    ) {
      await route.fulfill({
        json: {
          games,
          next: null,
          counts: { active: games.length, archived: 0 },
        },
      });
    } else if (payload?.operation?.type === "studioSummaries" && summaries) {
      await route.fulfill({ json: { games: await summaries() } });
    } else {
      await route.continue();
    }
  });
}
