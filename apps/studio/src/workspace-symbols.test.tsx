import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { Workspace } from "./workspace";

it("restores the raw fixed-payout draft after visiting Symbols", async () => {
  vi.stubGlobal("fetch", () => new Promise<Response>(() => {}));
  try {
    const user = userEvent.setup();
    const sessionOnly = vi.fn();
    const { unmount } = render(
      <Workspace
        game={{ id: "personal", kind: "personal", name: "Workshop" }}
        actions={undefined}
        onSessionOnlyChange={sessionOnly}
      />,
    );
    const model = screen.getByRole("combobox", { name: "Generation model" });
    expect(model).toHaveDisplayValue("Fixed payouts");
    const budget = screen.getByRole("spinbutton", { name: "Candidate budget" });
    await user.clear(budget);
    await user.selectOptions(model, "Symbols");
    expect(screen.getByText("Symbol starter")).toBeVisible();
    expect(screen.getByText("Session only")).toBeVisible();
    expect(sessionOnly).toHaveBeenLastCalledWith(true);
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Generation model" }),
      "Fixed payouts",
    );
    expect(
      screen.getByRole("spinbutton", { name: "Candidate budget" }),
    ).toHaveDisplayValue("");
    expect(sessionOnly).toHaveBeenLastCalledWith(true);
    unmount();
    expect(sessionOnly).toHaveBeenLastCalledWith(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
