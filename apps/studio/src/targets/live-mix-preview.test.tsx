import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { flushSync } from "react-dom";
import { expect, it } from "vitest";
import { StudioPreviewEntry, StudioPreviewHost } from "../studio-preview/host";
import { studioPreviewRegistry } from "../studio-preview/production";
import { decodeLinesDraft } from "../studio-preview/lines-draft";
import { orchardLines } from "../studio-preview/lines-starter";
import { fraction } from "./allocation-fraction";

it("opens discovery directly from the unchanged production Targets draft", async () => {
  const user = userEvent.setup();
  render(
    <StudioPreviewHost registry={studioPreviewRegistry} viewer="direct-search">
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );
  await user.click(screen.getByRole("button", { name: "Quick start" }));
  await user.click(
    screen.getByRole("button", { name: "Continue to Generate" }),
  );
  expect(screen.getByRole("heading", { name: "Search console" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Start search" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
});

it("requires fresh payout-only approval after a round target edit while preserving the search budget", async () => {
  const user = userEvent.setup();
  const initial = decodeLinesDraft(orchardLines);
  const registry = {
    ...studioPreviewRegistry,
    sources: studioPreviewRegistry.sources.map((source) => ({
      ...source,
      input: () => ({
        ...initial,
        targets: {
          ...initial.targets,
          roundTargets: [
            {
              label: "Entry chance",
              constraints: [
                { metric: "visits", relation: ">=", value: fraction(1n, 150n) },
              ],
            },
            {
              label: "Feature contribution",
              constraints: [
                { metric: "bonus", relation: "=", value: fraction(1n, 4n) },
              ],
            },
          ],
        },
      }),
    })),
  };
  render(
    <StudioPreviewHost registry={registry} viewer="payout-only-approval">
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );
  await user.click(screen.getByRole("button", { name: "Quick start" }));
  await user.click(
    screen.getByRole("button", { name: "Continue to Generate" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Preview", pressed: false }),
  );
  await user.click(screen.getByRole("button", { name: "Custom" }));
  const seedLimit = screen.getByRole("spinbutton", { name: "Seed limit" });
  await user.clear(seedLimit);
  await user.type(seedLimit, "600");
  await user.click(
    screen.getByRole("checkbox", { name: "Search payout targets only" }),
  );
  expect(
    screen.getByRole("button", { name: "Start payout-only search" }),
  ).toBeEnabled();

  await user.click(screen.getByRole("button", { name: /^Targets$/u }));
  await user.click(
    screen.getByText("Current game's round targets", { exact: true }),
  );
  await user.click(
    screen.getByText("Joint round targets · 2", { exact: true }),
  );
  await user.click(screen.getByRole("button", { name: "Remove target 1" }));
  await user.click(
    screen.getByRole("button", { name: "Continue to Generate" }),
  );
  expect(
    screen.getByRole("checkbox", { name: "Search payout targets only" }),
  ).not.toBeChecked();
  expect(
    screen.getByRole("button", { name: "Start payout-only search" }),
  ).toBeDisabled();
  expect(screen.getByRole("spinbutton", { name: "Seed limit" })).toHaveValue(
    600,
  );
});

it("offers feasibility on the production Targets draft without clearing invalid input", async () => {
  const user = userEvent.setup();
  render(
    <StudioPreviewHost
      registry={studioPreviewRegistry}
      viewer="targets-feasibility-test"
    >
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );
  await user.click(screen.getByRole("button", { name: "Quick start" }));
  await user.click(screen.getByRole("button", { name: "2× payout" }));
  const chance = screen.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await user.clear(chance);
  await user.paste("8x");
  const check = screen.getByRole("button", { name: "Check feasibility" });
  expect(check).toBeEnabled();
  await user.tab();
  expect(chance).toHaveValue("8x");
  expect(screen.getByRole("alert")).toHaveTextContent("last valid mix");
});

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

  act(() => {
    flushSync(() => {
      rerender(host(false));
    });
  });
  expect(
    screen.getByRole("heading", { name: "Game configuration" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: /Targets\s*Unavailable/u }),
  ).toBeDisabled();
  expect(chance).not.toBeVisible();
  expect(chance).toHaveValue("8x");
  await user.click(screen.getByRole("button", { name: "Studio home" }));
  expect(screen.getByRole("alertdialog")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  act(() => {
    flushSync(() => {
      rerender(host(true));
    });
  });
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

it("discards just the invalid Targets text while Targets is unavailable", async () => {
  const user = userEvent.setup();
  const host = (available: boolean) => (
    <StudioPreviewHost
      registry={{
        ...studioPreviewRegistry,
        capabilities: available
          ? studioPreviewRegistry.capabilities
          : new Set(["lines-symbols"]),
      }}
      viewer="targets-discard-test"
    >
      <StudioPreviewEntry />
    </StudioPreviewHost>
  );
  const { rerender } = render(host(true));
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Symbols" }));
  await user.click(screen.getByRole("button", { name: "Diamond" }));
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Sapphire");
  await user.click(screen.getByRole("button", { name: "Apply changes" }));
  await user.click(screen.getByRole("button", { name: "Targets" }));
  await user.click(screen.getByRole("button", { name: "2× payout" }));
  const chanceLabel = "Chance (% of paid rounds)";
  const chance = screen.getByRole("textbox", { name: chanceLabel });
  await user.clear(chance);
  // Withdraw the editor with a valid live change and invalid text in the same gesture.
  await user.type(chance, "8x");
  expect(chance).toHaveValue("8x");
  act(() => {
    flushSync(() => {
      rerender(host(false));
    });
  });
  await user.click(
    screen.getByRole("button", { name: "Discard unapplied Targets input" }),
  );
  expect(screen.getByRole("button", { name: "Sapphire" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();

  act(() => {
    flushSync(() => {
      rerender(host(true));
    });
  });
  await user.click(screen.getByRole("button", { name: "Targets" }));
  expect(screen.getByRole("textbox", { name: chanceLabel })).toHaveValue("8");
  expect(screen.queryByRole("alert")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(screen.getByRole("textbox", { name: chanceLabel })).toHaveValue("7");
  await user.click(screen.getByRole("button", { name: "Game" }));
  expect(screen.getByRole("button", { name: "Sapphire" })).toBeVisible();
});

it("restores a zero-chance range using its known RTP points and highlights seed edits", async () => {
  const user = userEvent.setup();
  render(
    <StudioPreviewHost
      registry={studioPreviewRegistry}
      viewer="targets-zero-test"
    >
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );
  await user.click(screen.getByRole("button", { name: "Quick start" }));
  const range = screen.getByRole("button", { name: "1× to <5×" });
  await user.click(range);
  const chance = screen.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await user.clear(chance);
  await user.type(chance, "0");
  await user.keyboard("{Enter}");
  expect(range).toHaveAccessibleDescription(/0% chance/u);
  await user.click(screen.getByRole("button", { name: "RTP share" }));
  const points = screen.getByRole("textbox", { name: "RTP points" });
  await user.clear(points);
  await user.type(points, "34");
  await user.keyboard("{Enter}");
  expect(range).toHaveAccessibleDescription(/17% chance. 34 RTP points/u);

  const seeds = screen.getByRole("textbox", { name: "Minimum unique seeds" });
  await user.clear(seeds);
  await user.type(seeds, "100");
  await user.keyboard("{Enter}");
  expect(range).toHaveAccessibleDescription(
    /100 minimum seeds.*Changed in this edit/u,
  );
  expect(range.querySelector(".studio-mix-moved")).toHaveTextContent("100");
  expect(screen.getByText("72 → 100")).toBeVisible();
});

it("keeps locked inspector controls mounted, highlights chance edits only, and separates card undo from header undo", async () => {
  const user = userEvent.setup();
  render(
    <StudioPreviewHost
      registry={studioPreviewRegistry}
      viewer="targets-locked-and-undo-test"
    >
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );
  await user.click(screen.getByRole("button", { name: "Quick start" }));
  expect(screen.getByText("Whole round")).toBeVisible();
  expect(screen.getByText("Balanced · 96% RTP and 35% hits")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Undo target edit" })).toBeNull();

  const exact = screen.getByRole("button", { name: "2× payout" });
  await user.click(exact);
  const chanceToggle = screen.getByRole("button", { name: "Chance" });
  const rtpToggle = screen.getByRole("button", { name: "RTP share" });
  const chanceInput = screen.getByRole("textbox", {
    name: "Chance (% of paid rounds)",
  });
  await user.clear(chanceInput);
  await user.type(chanceInput, "8");
  await user.keyboard("{Enter}");

  const movedSpans = exact.querySelectorAll(".studio-mix-moved");
  expect(movedSpans).toHaveLength(1);
  expect(movedSpans[0]).toHaveTextContent("8%");
  expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Undo target edit" }),
  ).toBeEnabled();

  await user.click(
    screen.getByRole("button", { name: "Lock conditional chance" }),
  );
  const unlock = screen.getByRole("button", {
    name: "Unlock conditional chance",
  });
  expect(unlock).toBeVisible();
  expect(unlock).toHaveTextContent("◆ Unlock conditional chance");
  expect(chanceToggle).toBeVisible();
  expect(rtpToggle).toBeVisible();
  expect(chanceToggle).toBeDisabled();
  expect(rtpToggle).toBeDisabled();
  expect(chanceInput).toBeVisible();
  expect(chanceInput).toBeDisabled();

  await user.click(screen.getByRole("button", { name: "Undo target edit" }));
  expect(
    screen.getByRole("button", { name: "Lock conditional chance" }),
  ).toBeVisible();
  expect(chanceInput).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(chanceInput).toHaveValue("7");
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
});

it("switches to Feature contributions and applies a Free Spins target", async () => {
  const user = userEvent.setup();
  render(
    <StudioPreviewHost
      registry={studioPreviewRegistry}
      viewer="targets-feature-tab-test"
    >
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );
  await user.click(screen.getByRole("button", { name: "Quick start" }));
  await user.click(
    screen.getByRole("button", { name: "Feature contributions" }),
  );
  expect(
    screen.getByRole("heading", { name: "Feature contributions" }),
  ).toBeVisible();
  const cadence = screen.getByRole("spinbutton", {
    name: "One entry per N rounds",
  });
  const mean = screen.getByRole("spinbutton", {
    name: "Mean feature award ×",
  });
  await user.clear(cadence);
  await user.type(cadence, "100");
  await user.clear(mean);
  await user.type(mean, "20");
  expect(screen.getByText("Free spins 20% · Base game 76%")).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Apply feature target" }),
  );
  expect(screen.getByText("1 in 100 rounds · 20× average")).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Clear feature target" }),
  );
  await user.click(screen.getByRole("button", { name: "Payout mix" }));
  expect(
    screen.getByRole("heading", { name: "Planned payout mix" }),
  ).toBeVisible();
});
