import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ConfirmDialog } from "./draft-confirm-dialog";

it("marks both confirmation portals for Studio's dialog styles", () => {
  render(
    <ConfirmDialog
      open
      title="Remove draft?"
      description="This is permanent."
      confirmLabel="Remove"
      onConfirm={() => {}}
      onCancel={() => {}}
    />,
  );
  expect(screen.getByRole("alertdialog")).toHaveAttribute("data-studio-dialog");
  expect(document.querySelector(".ui-confirm-scrim")).toHaveAttribute(
    "data-studio-dialog",
  );
});
