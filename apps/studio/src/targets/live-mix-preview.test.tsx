import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { StudioPreviewEntry, StudioPreviewHost } from "../studio-preview/host";
import { studioPreviewRegistry } from "../studio-preview/production";

it("holds invalid Targets text and the last valid mix when Targets is withdrawn", async () => {
  const user = userEvent.setup();
  function host(targetsEnabled: boolean) {
    const registry = targetsEnabled
      ? studioPreviewRegistry
      : {
          ...studioPreviewRegistry,
          capabilities: new Set(
            [...studioPreviewRegistry.capabilities].filter(
              (capability) => capability !== "lines-targets",
            ),
          ),
        };
    return (
      <StudioPreviewHost registry={registry} viewer="targets-rollback-test">
        <StudioPreviewEntry />
      </StudioPreviewHost>
    );
  }

  const { rerender } = render(host(true));
  await user.click(screen.getByRole("button", { name: "Try Studio preview" }));
  await user.click(screen.getByRole("button", { name: "Quick start" }));
  await user.click(screen.getByRole("button", { name: "2× payout" }));
  const chance = screen.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await user.clear(chance);
  await user.type(chance, "8");
  await user.keyboard("{Enter}");
  await user.clear(chance);
  await user.paste("8x");
  expect(screen.getByRole("alert")).toHaveTextContent("last valid mix");
  expect(screen.getByRole("button", { name: "2× payout" })).toHaveTextContent(
    "8%",
  );

  await act(() => Promise.resolve(rerender(host(false))));
  expect(
    screen.getByRole("heading", { name: "Game configuration" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: /Targets\s*Unavailable/u }),
  ).toBeDisabled();
  expect(chance).not.toBeVisible();
  expect(chance).toHaveValue("8x");
  await user.click(
    screen.getByRole("button", { name: "Return to existing Studio" }),
  );
  expect(screen.getByRole("alertdialog")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  await act(() => Promise.resolve(rerender(host(true))));
  expect(chance).toBeVisible();
  expect(chance).toHaveValue("8x");
  await user.click(
    screen.getByRole("button", { name: "Restore valid values" }),
  );
  expect(chance).toHaveValue("8");
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(chance).toHaveValue("7");
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
});
