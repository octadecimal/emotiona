import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vitest";
import type { StudioSource } from "../model/registry";
import { buildAllocationLedger } from "../model/lines-allocation";
import { StudioHost } from "./host";
import { studioRegistry } from "./production";
import { loadOnDemandCode } from "../tour/test-helpers";

beforeAll(loadOnDemandCode, 60_000);

it("registers Pocket Lines with a complete 96% planned return", () => {
  const starter = studioRegistry.sources.find(
    ({ label }) => label === "Start Pocket Lines",
  );
  expect(starter).toBeDefined();
  const draft = studioRegistry.decode(starter?.input());
  const plan = buildAllocationLedger(draft.targets);
  expect(plan.unresolved.numerator).toBe(0n);
  expect(plan.contribution).toEqual({ numerator: 24n, denominator: 25n });
  expect(
    plan.ranges.flatMap((range) => range.exacts.map(({ payout }) => payout)),
  ).toEqual([1_000_000n, 2_000_000n, 3_000_000n, 4_000_000n]);
});

it("registers all eight template sources with mechanic badges, categories, and valid drafts", () => {
  expect(studioRegistry.sources[0]).toMatchObject({
    id: "orchard-quick",
    name: "Orchard Lines",
    label: "Quick start",
    kind: "quick",
  });

  const templates = studioRegistry.sources.slice(1);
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
    const draft = studioRegistry.decode(template.input());
    const ledger = buildAllocationLedger(draft.targets);
    expect(ledger.unresolved.numerator, `${template.id} unresolved`).toBe(0n);
  }
});

it("keeps the labels and launch stages of reordered sources without a live tour", async () => {
  const user = userEvent.setup();
  const template = studioRegistry.sources.find(
    ({ kind }) => kind === "template",
  );
  expect(template).toBeDefined();
  const sources: readonly StudioSource[] = [
    { ...template!, id: "test-template", label: "From template" },
    {
      ...template!,
      id: "test-custom",
      kind: "custom",
      label: "From custom input",
    },
    {
      ...template!,
      id: "test-quick",
      kind: "quick",
      label: "Open quick draft",
    },
  ];
  const registry = { ...studioRegistry, sources };
  delete registry.tourSource;

  for (const [source, heading] of [
    ["From template", "Game overview"],
    ["From custom input", "Game overview"],
    ["Open quick draft", "Payout mix"],
  ] as const) {
    const { unmount } = render(
      <StudioHost registry={registry} viewer={source} />,
    );
    await user.click(screen.getByRole("button", { name: source }));
    expect(await screen.findByRole("heading", { name: heading })).toBeVisible();
    unmount();
  }
});

it("renders all eight templates with hidden badges, exact accessible names, and launches showcase starters with expected modes", async () => {
  const user = userEvent.setup();
  const showcaseCases = [
    {
      label: "Start 243 Ways",
      modes: ["base", "free-spins"],
    },
    {
      label: "Start Cascade Free Spins",
      modes: ["base", "free-spins"],
    },
    {
      label: "Start Cluster & Effects",
      modes: ["base"],
    },
    {
      label: "Start Hold & Spin",
      modes: ["base", "hold-spin"],
    },
  ] as const;

  const { unmount } = render(
    <StudioHost registry={studioRegistry} viewer="showcase-welcome-test" />,
  );

  const templatesRegion = screen.getByRole("region", { name: "Templates" });
  const buttons = within(templatesRegion).getAllByRole("button");
  expect(buttons).toHaveLength(8);

  for (const template of studioRegistry.sources.slice(1)) {
    const button = within(templatesRegion).getByRole("button", {
      name: template.label,
    });
    const badge = button.querySelector(".studio-home-template-kind");
    expect(badge).not.toBeNull();
  }
  unmount();

  for (const starter of showcaseCases) {
    const rendered = render(
      <StudioHost
        registry={studioRegistry}
        viewer={`showcase-launch-${starter.label}`}
      />,
    );
    await user.click(screen.getByRole("button", { name: starter.label }));
    expect(
      screen.getByRole("heading", { name: "Game overview" }),
    ).toBeVisible();
    const modeSelect = screen.queryByRole("combobox", { name: "Game mode" });
    const optionValues = Array.from(
      modeSelect?.querySelectorAll("option") ?? [],
    ).map((option) => option.value);
    // A single-mode game has no desktop picker.
    expect(optionValues).toEqual(
      starter.modes.length > 1 ? [...starter.modes] : [],
    );
    rendered.unmount();
  }
});

it("opens Export on Readiness after opting into Studio", async () => {
  const user = userEvent.setup();
  render(<StudioHost registry={studioRegistry} viewer="export-test" />);
  await user.click(screen.getByRole("button", { name: "Quick start" }));
  await user.click(screen.getByRole("button", { name: "Export" }));
  expect(
    screen.getByRole("heading", { name: "Readiness", level: 1 }),
  ).toBeVisible();
});

it("guides the feature example through optional fitting with stage-aware tour help", async () => {
  const user = userEvent.setup();
  render(<StudioHost registry={studioRegistry} viewer="guide-test" />);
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
  await user.click(screen.getByRole("button", { name: /^Optimize$/u }));
  await readHelp("Optimize");
  await user.click(screen.getByRole("button", { name: "Skip to Generate" }));
  await readHelp("Generate");
  for (const [stage, subsection, heading] of [
    ["Analyze", "Results", "Parameter sweep"],
    ["Export", "Readiness", "Readiness"],
  ] as const) {
    screen.getByRole("button", { name: stage }).focus();
    await user.keyboard("{Enter}");
    expect(
      screen.getByRole("heading", { name: heading, level: 1 }),
    ).toHaveFocus();
    await readHelp(stage, subsection);
  }
});

it("keeps edits and undo when a partial Orchard preview gains new stages", async () => {
  const user = userEvent.setup();
  const viewer = "preview-upgrade";
  const host = (registry: typeof studioRegistry) => (
    <StudioHost registry={registry} viewer={viewer} />
  );
  const { rerender } = render(
    host({
      ...studioRegistry,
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
  await user.click(
    within(screen.getByRole("complementary", { name: "Inspector" })).getByRole(
      "button",
      { name: "Apply changes" },
    ),
  );
  expect(screen.getByRole("button", { name: /Export/u })).toBeDisabled();

  rerender(host(studioRegistry));
  expect(name).toHaveValue("Sapphire");
  expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "Export" }));
  expect(
    screen.getByRole("heading", { name: "Readiness", level: 1 }),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Game" }));
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Sapphire");
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Diamond");
});

it("opens Game overview with a 5×3 grid and Symbols editor through the production opt-in", async () => {
  const user = userEvent.setup();
  render(<StudioHost registry={studioRegistry} viewer="preview-test" />);
  expect(screen.queryByRole("heading", { name: "Game overview" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  expect(
    await screen.findByRole("heading", { name: "Game overview" }),
  ).toBeVisible();
  // The rail retains the target figures while Overview summarizes the game.
  for (const label of ["Target RTP", "Hit rate"]) {
    const figures = screen.getAllByText(label);
    expect(figures).toHaveLength(1);
    for (const figure of figures) expect(figure).toBeVisible();
  }
  // The summary and the library header replace these sections' subtitles.
  expect(document.querySelector(".studio-shell-shead-sub")).toBeNull();
  expect(
    screen.getByRole("region", { name: "Game summary" }),
  ).toHaveTextContent("Next step: Continue to Targets.");
  await user.click(screen.getByRole("button", { name: "Symbols" }));
  expect(document.querySelector(".studio-shell-shead-sub")).toBeNull();
  expect(screen.getByRole("heading", { name: "Symbol library" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Diamond" }));
  expect(screen.getByRole("heading", { name: "Diamond" })).toBeVisible();
  await user.click(screen.getByText("Symbol settings"));
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Diamond ");
  await user.click(
    within(screen.getByRole("complementary", { name: "Inspector" })).getByRole(
      "button",
      { name: "Apply changes" },
    ),
  );
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
  expect(name).toHaveValue("Diamond");
});

it("holds unapplied input and exact selection when capability is withdrawn", async () => {
  const user = userEvent.setup();
  function host(available: boolean) {
    return (
      <StudioHost
        registry={
          available
            ? studioRegistry
            : { ...studioRegistry, capabilities: new Set() }
        }
        viewer="rollback-test"
      />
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
  await user.click(screen.getByRole("button", { name: "Orchard Lines" }));
  await user.click(screen.getByRole("button", { name: "Studio home" }));
  expect(screen.getByRole("alertdialog")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  act(() => {
    flushSync(() => {
      rerender(host(true));
    });
  });
  await user.click(
    within(screen.getByRole("complementary", { name: "Inspector" })).getByRole(
      "button",
      { name: "Apply changes" },
    ),
  );
  expect(screen.getByRole("heading", { name: "Unapplied" })).toBeVisible();
  expect(screen.queryByRole("combobox", { name: "Game mode" })).toBeNull();
});

it("discards unapplied symbol text while Game is unavailable and preserves applied edits", async () => {
  const user = userEvent.setup();
  const host = (available: boolean) => (
    <StudioHost
      registry={{
        ...studioRegistry,
        capabilities: available
          ? studioRegistry.capabilities
          : new Set(["lines-targets"]),
      }}
      viewer="symbol-discard-test"
    />
  );
  const { rerender } = render(host(true));
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Symbols" }));
  await user.click(screen.getByRole("button", { name: "Diamond" }));
  await user.click(screen.getByText("Symbol settings"));
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Sapphire");
  await user.click(
    within(screen.getByRole("complementary", { name: "Inspector" })).getByRole(
      "button",
      { name: "Apply changes" },
    ),
  );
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
