import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { flushSync } from "react-dom";
import { expect, it } from "vitest";
import { buildAllocationLedger } from "../targets/lines-allocation";
import { StudioPreviewEntry, StudioPreviewHost } from "./host";
import { studioPreviewRegistry } from "./production";

it("registers Pocket Lines with a complete 96% planned return", () => {
  const starter = studioPreviewRegistry.sources.find(
    ({ label }) => label === "Start Pocket Lines",
  );
  expect(starter).toBeDefined();
  const draft = studioPreviewRegistry.decode(starter?.input());
  const plan = buildAllocationLedger(draft.targets);
  expect(plan.unresolved.numerator).toBe(0n);
  expect(plan.contribution).toEqual({ numerator: 24n, denominator: 25n });
  expect(
    plan.ranges.flatMap((range) => range.exacts.map(({ payout }) => payout)),
  ).toEqual([1_000_000n, 2_000_000n, 3_000_000n, 4_000_000n]);
});

it("registers all eight template sources with mechanic badges, categories, and valid drafts", () => {
  expect(studioPreviewRegistry.sources[0]).toMatchObject({
    id: "orchard-quick",
    name: "Orchard Lines",
    label: "Quick start",
    kind: "quick",
  });

  const templates = studioPreviewRegistry.sources.slice(1);
  expect(
    templates.map(({ id, name, label, badge, category, kind }) => ({
      id,
      name,
      label,
      badge,
      category,
      kind,
    })),
  ).toEqual([
    {
      id: "orchard-lines",
      name: "Orchard Lines",
      label: "Start 5×3 Lines",
      badge: "Lines",
      category: "classic",
      kind: "template",
    },
    {
      id: "orchard-free-spins",
      name: "Orchard Free Spins",
      label: "Start Orchard Free Spins",
      badge: "Free Spins",
      category: "classic",
      kind: "template",
    },
    {
      id: "pocket-lines",
      name: "Pocket Lines",
      label: "Start Pocket Lines",
      badge: "Exact Lines",
      category: "classic",
      kind: "template",
    },
    {
      id: "pocket-free-spins",
      name: "Pocket Free Spins",
      label: "Start Pocket Free Spins",
      badge: "Exact FS",
      category: "classic",
      kind: "template",
    },
    {
      id: "solar-ways",
      name: "Solar 243 Ways",
      label: "Start 243 Ways",
      badge: "243 Ways",
      category: "showcase",
      kind: "template",
    },
    {
      id: "cascade-temple",
      name: "Cascade Temple",
      label: "Start Cascade Free Spins",
      badge: "Cascades + FS",
      category: "showcase",
      kind: "template",
    },
    {
      id: "prism-clusters",
      name: "Prism Clusters",
      label: "Start Cluster & Effects",
      badge: "Clusters",
      category: "showcase",
      kind: "template",
    },
    {
      id: "vault-hold-spin",
      name: "Vault Hold & Spin",
      label: "Start Hold & Spin",
      badge: "Hold & Spin",
      category: "showcase",
      kind: "template",
    },
  ]);

  for (const template of templates) {
    const draft = studioPreviewRegistry.decode(template.input());
    const ledger = buildAllocationLedger(draft.targets);
    expect(ledger.unresolved.numerator, `${template.id} unresolved`).toBe(0n);
  }
});

it("renders all eight templates with hidden badges, exact accessible names, and launches showcase starters with expected modes", async () => {
  const user = userEvent.setup();
  const showcaseCases = [
    {
      label: "Start 243 Ways",
      badge: "243 Ways",
      modes: ["base", "free-spins"],
    },
    {
      label: "Start Cascade Free Spins",
      badge: "Cascades + FS",
      modes: ["base", "free-spins"],
    },
    {
      label: "Start Cluster & Effects",
      badge: "Clusters",
      modes: ["base"],
    },
    {
      label: "Start Hold & Spin",
      badge: "Hold & Spin",
      modes: ["base", "hold-spin"],
    },
  ] as const;

  const { unmount } = render(
    <StudioPreviewHost
      registry={studioPreviewRegistry}
      viewer="showcase-welcome-test"
    >
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );

  const templatesRegion = screen.getByRole("region", { name: "Templates" });
  const buttons = within(templatesRegion).getAllByRole("button");
  expect(buttons).toHaveLength(8);

  for (const template of studioPreviewRegistry.sources.slice(1)) {
    const button = within(templatesRegion).getByRole("button", {
      name: template.label,
    });
    expect(button).toHaveAttribute("data-category", template.category);
    const badge = button.querySelector(".studio-preview-source-badge");
    expect(badge).not.toBeNull();
    expect(badge).toHaveAttribute("aria-hidden", "true");
    expect(badge).toHaveTextContent(template.badge ?? "");
  }
  unmount();

  for (const starter of showcaseCases) {
    const rendered = render(
      <StudioPreviewHost
        registry={studioPreviewRegistry}
        viewer={`showcase-launch-${starter.label}`}
      >
        <StudioPreviewEntry />
      </StudioPreviewHost>,
    );
    await user.click(screen.getByRole("button", { name: starter.label }));
    expect(
      screen.getByRole("heading", { name: "Game overview" }),
    ).toBeVisible();
    const modeSelect = screen.getByRole("combobox", { name: "Game mode" });
    const optionValues = Array.from(modeSelect.querySelectorAll("option")).map(
      (option) => option.value,
    );
    expect(optionValues).toEqual([...starter.modes]);
    rendered.unmount();
  }
});

it("opens Export on Readiness after opting into Studio", async () => {
  const user = userEvent.setup();
  render(
    <StudioPreviewHost registry={studioPreviewRegistry} viewer="export-test">
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );
  await user.click(screen.getByRole("button", { name: "Quick start" }));
  await user.click(screen.getByRole("button", { name: "Export" }));
  expect(screen.getByRole("heading", { name: "Readiness" })).toBeVisible();
});

it("guides the feature example through optional fitting with stage-aware tour help", async () => {
  const user = userEvent.setup();
  render(
    <StudioPreviewHost registry={studioPreviewRegistry} viewer="guide-test">
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );
  await user.click(
    screen.getByRole("button", { name: "Start Pocket Free Spins" }),
  );
  async function readHelp(stage: string, subsection?: string) {
    const trigger = screen.getByRole("button", { name: "Help" });
    trigger.focus();
    await user.keyboard("{Enter}");
    const dialog = screen.getByRole("dialog", { name: "Live tour" });
    expect(dialog).toBeVisible();
    const current = within(dialog).getByRole("button", {
      name: new RegExp(`^${stage}\\s+Current$`, "u"),
    });
    expect(current).toHaveAttribute("aria-current", "location");
    if (subsection) {
      expect(
        within(dialog).getByRole("button", {
          name: new RegExp(`^${subsection}`, "u"),
        }),
      ).toBeVisible();
    }
    await user.keyboard("{Escape}");
    expect(dialog).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  }

  await readHelp("Game", "Overview");
  await user.click(screen.getByRole("button", { name: "Continue to Targets" }));
  await readHelp("Targets");
  expect(
    screen.getByRole("button", { name: "Continue to Generate" }),
  ).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "Open Optimize" }));
  await readHelp("Optimize");
  await user.click(
    screen.getByRole("button", { name: "Continue to Generate" }),
  );
  await readHelp("Generate");
  for (const [stage, subsection] of [
    ["Analyze", "Results"],
    ["Export", "Readiness"],
  ] as const) {
    screen.getByRole("button", { name: stage }).focus();
    await user.keyboard("{Enter}");
    expect(
      screen.getByRole("heading", { name: stage, level: 1 }),
    ).toHaveFocus();
    await readHelp(stage, subsection);
  }
});

it("keeps edits and undo when a partial Orchard preview gains new stages", async () => {
  const user = userEvent.setup();
  const viewer = "preview-upgrade";
  const host = (registry: typeof studioPreviewRegistry) => (
    <StudioPreviewHost registry={registry} viewer={viewer}>
      <StudioPreviewEntry />
    </StudioPreviewHost>
  );
  const { rerender } = render(
    host({
      ...studioPreviewRegistry,
      capabilities: new Set(["lines-symbols", "lines-targets"]),
    }),
  );
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Symbols" }));
  await user.click(screen.getByRole("button", { name: "Diamond" }));
  await user.click(screen.getByText("Symbol settings"));
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Sapphire");
  await user.click(screen.getByRole("button", { name: "Apply changes" }));
  expect(screen.getByRole("button", { name: /Export/u })).toBeDisabled();

  rerender(host(studioPreviewRegistry));
  expect(name).toHaveValue("Sapphire");
  expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "Export" }));
  expect(screen.getByRole("heading", { name: "Readiness" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Game" }));
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Sapphire");
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Diamond");
});

it("opens Game overview with a 5×3 grid and Symbols editor through the production opt-in", async () => {
  const user = userEvent.setup();
  render(
    <StudioPreviewHost registry={studioPreviewRegistry} viewer="preview-test">
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );
  expect(screen.queryByRole("heading", { name: "Game overview" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  expect(screen.getByRole("heading", { name: "Game overview" })).toBeVisible();
  expect(screen.getByText(/Target RTP/u)).toBeVisible();
  expect(screen.getByText(/Hit rate/u)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Symbols" }));
  expect(screen.getByRole("heading", { name: "Symbol library" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Diamond" }));
  expect(screen.getByRole("heading", { name: "Diamond" })).toBeVisible();
  await user.click(screen.getByText("Symbol settings"));
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Diamond ");
  await user.click(screen.getByRole("button", { name: "Apply changes" }));
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
  expect(name).toHaveValue("Diamond");
});

it("holds unapplied input and exact selection when capability is withdrawn", async () => {
  const user = userEvent.setup();
  function host(available: boolean) {
    return (
      <StudioPreviewHost
        registry={
          available
            ? studioPreviewRegistry
            : { ...studioPreviewRegistry, capabilities: new Set() }
        }
        viewer="rollback-test"
      >
        <StudioPreviewEntry />
      </StudioPreviewHost>
    );
  }
  const { rerender } = render(host(true));
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Symbols" }));
  await user.click(screen.getByRole("button", { name: "Diamond" }));
  await user.click(screen.getByText("Symbol settings"));
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Unapplied");

  act(() => {
    flushSync(() => {
      rerender(host(false));
    });
  });
  expect(
    screen.getByRole("heading", { name: "Editors unavailable" }),
  ).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Symbol library" })).toBeNull();
  expect(name).not.toBeVisible();
  expect(name).toHaveValue("Unapplied");
  await user.click(screen.getByRole("button", { name: "Studio home" }));
  expect(screen.getByRole("alertdialog")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  act(() => {
    flushSync(() => {
      rerender(host(true));
    });
  });
  await user.click(screen.getByRole("button", { name: "Apply changes" }));
  expect(screen.getByRole("heading", { name: "Unapplied" })).toBeVisible();
  expect(screen.getByRole("combobox", { name: "Game mode" })).toHaveValue(
    "base",
  );
});

it("discards unapplied symbol text while Game is unavailable and preserves applied edits", async () => {
  const user = userEvent.setup();
  const host = (available: boolean) => (
    <StudioPreviewHost
      registry={{
        ...studioPreviewRegistry,
        capabilities: available
          ? studioPreviewRegistry.capabilities
          : new Set(["lines-targets"]),
      }}
      viewer="symbol-discard-test"
    >
      <StudioPreviewEntry />
    </StudioPreviewHost>
  );
  const { rerender } = render(host(true));
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Symbols" }));
  await user.click(screen.getByRole("button", { name: "Diamond" }));
  await user.click(screen.getByText("Symbol settings"));
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Sapphire");
  await user.click(screen.getByRole("button", { name: "Apply changes" }));
  const appliedName = screen.getByRole("textbox", { name: "Name" });
  await user.clear(appliedName);
  await user.type(appliedName, "Unapplied");
  act(() => {
    flushSync(() => {
      rerender(host(false));
    });
  });
  await user.click(
    screen.getByRole("button", { name: "Discard unapplied Game input" }),
  );
  expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "2× payout" }));
  expect(screen.getByRole("heading", { name: "2× payout" })).toBeVisible();
  act(() => {
    flushSync(() => {
      rerender(host(true));
    });
  });
  await user.click(screen.getByRole("button", { name: "Game" }));
  await user.click(screen.getByRole("button", { name: "Sapphire" }));
  await user.click(screen.getByText("Symbol settings"));
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Sapphire");
});
