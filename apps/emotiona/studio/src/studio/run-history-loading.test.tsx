// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { orchardLines } from "../model/lines-starter";
import { DefaultRunHistory } from "./saved-history";

const chunk = vi.hoisted(() => ({ failures: 1 }));
vi.mock("./run-history", () => ({
  get RunHistory() {
    if (chunk.failures-- > 0) throw new Error("Failed to fetch module");
    return () => <p>Run rows</p>;
  },
}));

it("retries a run history that failed to load", async () => {
  const user = userEvent.setup();
  vi.spyOn(console, "error").mockImplementation(() => {});
  render(
    <DefaultRunHistory owner="owner" draft={orchardLines} gameId="game" />,
  );
  await user.click(await screen.findByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Run rows")).toBeVisible();
});
