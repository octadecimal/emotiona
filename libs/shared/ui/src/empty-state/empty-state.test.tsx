import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EmptyState } from "./index.ts";

describe("EmptyState", () => {
  it("renders centred and start-aligned empty states with optional actions", () => {
    const { container } = render(
      <>
        <EmptyState
          title="No saved games yet"
          description="Start from a template."
          icon={<span data-testid="empty-icon" />}
          actions={
            <button type="button" className="button button-primary">
              New game
            </button>
          }
        />
        <EmptyState
          align="start"
          title="Nothing selected"
          description="Select a symbol to edit it."
        />
      </>,
    );

    expect(screen.getByText("No saved games yet")).toBeVisible();
    expect(screen.getByRole("button", { name: "New game" })).toBeVisible();
    expect(container.querySelectorAll(".ui-empty")[1]).toHaveAttribute(
      "data-align",
      "start",
    );
  });
});
