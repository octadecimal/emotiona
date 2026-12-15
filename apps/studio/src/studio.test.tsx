import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Studio } from "./studio";

describe("Studio session", () => {
  it("starts on Welcome and creates a personal game with a trimmed name", async () => {
    const user = userEvent.setup();
    render(<Studio />);
    expect(
      await screen.findByRole("heading", {
        name: "Welcome to Emotiona Studio",
      }),
    ).toBeVisible();
    expect(screen.getByText(/reload/i)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Create your game" }));
    const name = screen.getByRole("textbox", { name: "Game name" });
    expect(name).toHaveFocus();
    expect(name).toHaveValue("");
    await user.type(name, "   {Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent(/enter a game name/i);
    expect(name).toHaveFocus();

    await user.clear(name);
    await user.type(name, "  Solar Ridge  {Enter}");
    const heading = await screen.findByRole("heading", { name: "Solar Ridge" });
    expect(heading).toHaveFocus();
    expect(heading.textContent).toBe("Solar Ridge");
    expect(screen.queryByText("Example")).toBeNull();
  });

  it("preserves a personal game when discarding or replacing it is canceled", async () => {
    const user = userEvent.setup();
    render(<Studio />);
    await user.click(
      await screen.findByRole("button", { name: "Create your game" }),
    );
    await user.type(
      screen.getByRole("textbox", { name: "Game name" }),
      "Cedar{Enter}",
    );
    const heading = await screen.findByRole("heading", { name: "Cedar" });
    const newGame = screen.getByRole("button", { name: "New game" });

    await user.click(newGame);
    expect(screen.getByRole("alertdialog")).toBeVisible();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(heading).toBeVisible();
    expect(newGame).toHaveFocus();

    await user.click(newGame);
    await user.click(
      screen.getByRole("button", { name: "Discard and continue" }),
    );
    expect(screen.getByRole("textbox", { name: "Game name" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(heading).toBeVisible();
    expect(newGame).toHaveFocus();

    const welcome = screen.getByRole("button", { name: "Welcome" });
    await user.click(welcome);
    expect(screen.getByRole("alertdialog")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Discard and return" }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "Welcome to Emotiona Studio",
      }),
    ).toHaveFocus();
  });

  it("shows Solar Ridge as a labeled example that can be left without a warning", async () => {
    const user = userEvent.setup();
    render(<Studio />);
    await user.click(
      await screen.findByRole("button", { name: /explore solar ridge/i }),
    );
    expect(
      await screen.findByRole("heading", { name: "Solar Ridge" }),
    ).toBeVisible();
    expect(screen.getByRole("banner")).toHaveTextContent("Example");
    expect(screen.getByText("500,000")).toBeVisible();
    expect(screen.getAllByText("Example")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "New game" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Game name" })).toHaveValue("");
  });
});
