import { render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AuthGate } from "./studio/gate";
import { ReleaseList } from "./release-history/release-list";

afterEach(() => vi.unstubAllGlobals());

it("shows Development beside the account controls when the build has no stamp", async () => {
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) =>
    Promise.resolve(
      Response.json(
        path === "/api/auth/me"
          ? { username: "ada", role: "root" }
          : init?.method === "GET"
            ? { version: 1, context: "a".repeat(43) }
            : { games: [], next: null, counts: { active: 0, archived: 0 } },
      ),
    ),
  );
  render(<AuthGate />);
  await screen.findByRole("heading", { name: "Emotiona Studio" });
  const controls = within(screen.getByRole("navigation", { name: "Account" }));
  expect(controls.getByText("Development", { exact: true })).toBeVisible();
  expect(controls.getByRole("button", { name: "Accounts" })).toBeVisible();
  expect(controls.getByRole("button", { name: "Your account" })).toBeVisible();
  expect(controls.getByRole("button", { name: "Sign out" })).toBeVisible();
  expect(screen.queryByRole("button", { name: /changelog/i })).toBeNull();
});

it("preserves integration order when calendar dates interleave", () => {
  const entries = [
    {
      date: "2026-12-14",
      summary: "feat(studio)!: open the dialog",
      subjects: ["A commit"],
    },
    {
      date: "2026-12-13",
      summary: "Welcome: open Studio",
      subjects: ["A commit"],
    },
    {
      date: "2026-12-14",
      summary: "docs: explain the new dialog",
      subjects: ["A commit"],
    },
  ].map((entry, index) => ({
    ...entry,
    sha: String(index).repeat(40),
    version: `0.18.${2 - index}`,
  }));

  render(<ReleaseList entries={entries} />);
  expect(
    screen.getAllByRole("heading").map((heading) => heading.textContent),
  ).toEqual(["Dec 14, 2026", "Dec 13, 2026", "Dec 14, 2026"]);
  expect(screen.getAllByRole("article").map((row) => row.textContent)).toEqual([
    "v0.18.2 Open the dialogCommit",
    "v0.18.1 Welcome: open StudioCommit",
    "v0.18.0 Explain the new dialogCommit",
  ]);
});
