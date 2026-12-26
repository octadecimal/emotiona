import { render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Page } from "./page.tsx";

it("announces that the game is opening before the file arrives", () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockReturnValue(new Promise(() => {}));
  try {
    render(<Page />);
    const main = screen.getByRole("main", { name: "Mechanaria studio" });
    expect(within(main).getByRole("status").textContent).toBe(
      "Opening the game",
    );
  } finally {
    fetch.mockRestore();
  }
});
