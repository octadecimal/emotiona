import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { PropertyRow, Section } from "./inspector.tsx";

it("folds the reference rows while leaving the root reachable", async () => {
  const user = userEvent.setup();
  const revert = vi.fn();
  render(
    <Section
      title="Scene references"
      fold="closed"
      beforeFold={{
        content: (
          <PropertyRow label="Root" changed onRevert={revert}>
            <button type="button">Reel area</button>
          </PropertyRow>
        ),
        foldTitle: "5 parts",
      }}
    >
      <button type="button">Cells</button>
    </Section>,
  );
  const fold = screen.getByRole("button", { name: "5 parts", expanded: false });
  expect(screen.queryByRole("button", { name: "Cells" })).toBeNull();
  await user.click(fold);
  expect(screen.getByRole("button", { name: "Cells" })).toBeTruthy();
  await user.click(fold);
  expect(screen.queryByRole("button", { name: "Cells" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Revert Root" }));
  expect(revert).toHaveBeenCalledOnce();
});
