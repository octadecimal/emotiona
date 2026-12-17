import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedGenerationRun } from "../generation/selection";
import { createStudioDraft } from "../studio-preview/draft";
import { decodeLinesDraft } from "../studio-preview/lines-draft";
import type { LinesDraft } from "../studio-preview/lines-draft";
import { orchardLines } from "../studio-preview/lines-starter";
import type { StudioRegistry, StudioSource } from "../studio-preview/registry";
import { StudioShell } from "../studio-preview/shell";
import { phoneMediaQuery } from "../studio-preview/sticky-chrome";
import type { Readiness, Replay } from "./client";
import { Export } from "./export";

const digest = "a".repeat(64);
const sampleRun: SavedGenerationRun = {
  id: "0123456789abcdef0123456789abcdef",
  inputDigest: "b".repeat(64),
  resultDigest: "c".repeat(64),
};

const mocks = vi.hoisted(() => ({
  selection: null as {
    owner: string;
    current: SavedGenerationRun | null;
    report: null;
    saved: readonly SavedGenerationRun[];
    select: ReturnType<typeof vi.fn>;
    remember: ReturnType<typeof vi.fn>;
  } | null,
  reviewRun: vi.fn(),
  readReplay: vi.fn(),
  downloadPackage: vi.fn(),
  readGenerationInput: vi.fn(),
}));

vi.mock("../generation/selection", () => ({
  useGenerationSelection: () => mocks.selection,
}));

vi.mock("../generation/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../generation/client")>();
  return {
    ...actual,
    readGenerationInput: (...args: unknown[]) =>
      mocks.readGenerationInput(...args) as Promise<unknown>,
  };
});

vi.mock("./client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./client")>();
  return {
    ...actual,
    reviewRun: (...args: unknown[]) =>
      mocks.reviewRun(...args) as Promise<Readiness>,
    readReplay: (...args: unknown[]) =>
      mocks.readReplay(...args) as Promise<Replay>,
    downloadPackage: (...args: unknown[]) =>
      mocks.downloadPackage(...args) as Promise<void>,
  };
});

const originalMatchMedia = Object.getOwnPropertyDescriptor(
  window,
  "matchMedia",
);

function setPhoneViewport(phone: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      media: query,
      matches: query === phoneMediaQuery ? phone : false,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => true,
    }),
  });
}

function makeReadiness(overrides: Partial<Readiness> = {}): Readiness {
  return {
    blocked: { verified: null, development: null },
    revision: "rev0123456789",
    mathHash: digest,
    runHash: digest,
    distributionHash: null,
    planHash: digest,
    evaluatorVersion: 1,
    requiredEventCapabilities: [],
    streamVersion: 1,
    rounds: [
      { ordinal: 0, payout: "0" },
      { ordinal: 18492, payout: "5000000" },
    ],
    cap: "5000000000",
    maximum: "5000000",
    coverageComplete: true,
    missing: { numerator: "0", denominator: "1" },
    retainedMass: { numerator: "1", denominator: "1" },
    missingPayouts: [],
    assignedRtp: { numerator: "96", denominator: "100" },
    assignedHitRate: { numerator: "35", denominator: "100" },
    plannedRtp: { numerator: "96", denominator: "100" },
    plannedHitRate: { numerator: "35", denominator: "100" },
    shortfalls: [],
    definition: [],
    baseDefinition: [],
    maximumReturnPolicy: undefined,
    targets: { settings: { retentionPolicy: "per-bucket" } },
    retentionPolicy: "per-bucket",
    samplePool: [{ ordinal: 18492, payout: "5000000" }],
    payoutWeights: [],
    developmentGaps: [],
    checkpointSha256: digest,
    ...overrides,
  };
}

function makeReplay(): Replay {
  const columns = [
    ["cherry", "diamond", "lemon"],
    ["lemon", "diamond", "bell"],
    ["star", "diamond", "cherry"],
    ["cherry", "bell", "seven"],
    ["bell", "lemon", "diamond"],
  ];
  return {
    raw: {
      events: [
        { sequence: 0, payload: { kind: "round-started" }, runningTotal: "0" },
        {
          sequence: 1,
          payload: { kind: "grid-revealed", stops: [0, 0, 0, 0, 0], columns },
          runningTotal: "0",
        },
        {
          sequence: 2,
          payload: {
            kind: "win-rules-evaluated",
            candidates: [
              {
                id: "middle",
                disposition: "accepted",
                positions: [
                  [0, 1],
                  [1, 1],
                  [2, 1],
                ],
              },
            ],
          },
          runningTotal: "0",
        },
        {
          sequence: 3,
          payload: {
            kind: "award-applied",
            id: "middle",
            requested: "5000000",
          },
          delta: "5000000",
          runningTotal: "5000000",
        },
        {
          sequence: 4,
          payload: { kind: "round-completed", reason: "finished" },
          runningTotal: "5000000",
        },
      ],
    },
    events: [
      {
        sequence: 0,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: { kind: "round-started" },
      },
      {
        sequence: 1,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: { kind: "grid-revealed", stops: [0, 0, 0, 0, 0], columns },
      },
      {
        sequence: 2,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 0n,
        payload: {
          kind: "win-rules-evaluated",
          candidates: [
            {
              id: "middle",
              ruleId: "lines",
              lineId: "middle",
              symbolId: "diamond",
              base: 5_000_000n,
              bonuses: [],
              multiplier: 1n,
              disposition: "accepted",
              amount: 5_000_000n,
              positions: [
                [0, 1],
                [1, 1],
                [2, 1],
              ],
            },
          ],
        },
      },
      {
        sequence: 3,
        modePath: ["base"],
        delta: 5_000_000n,
        runningTotal: 5_000_000n,
        payload: {
          kind: "award-applied",
          id: "middle",
          requested: 5_000_000n,
        },
      },
      {
        sequence: 4,
        modePath: ["base"],
        delta: 0n,
        runningTotal: 5_000_000n,
        payload: { kind: "round-completed", reason: "finished" },
      },
    ],
  };
}

function renderExportShell(onStage = vi.fn()) {
  const initial = decodeLinesDraft(orchardLines);
  const draft = createStudioDraft(initial, decodeLinesDraft, "base");
  const source: StudioSource = {
    id: "orchard-lines",
    name: "Orchard Lines",
    label: "Start 5×3 Lines",
    kind: "template",
    input: () => orchardLines,
  };
  const registry: StudioRegistry<LinesDraft> = {
    capabilities: new Set(["lines-export", "lines-generation"]),
    decode: decodeLinesDraft,
    modes: () => [],
    sources: [source],
    editors: {
      export: { requires: ["lines-export"], View: Export },
      generate: { requires: ["lines-generation"], View: () => <p>Generate</p> },
    },
    panels: {
      inspector: () => <p>Fallback inspector</p>,
      preview: () => <p>Preview body</p>,
    },
  };
  return render(
    <StudioShell
      available={["generate", "export"]}
      draft={draft}
      registry={registry}
      source={source}
      modes={[]}
      stage="export"
      visible
      onStage={onStage}
      exitButton={null}
    />,
  );
}

beforeEach(() => {
  setPhoneViewport(false);
  mocks.selection = {
    owner: "test",
    current: sampleRun,
    report: null,
    saved: [sampleRun],
    select: vi.fn(),
    remember: vi.fn(),
  };
  mocks.readGenerationInput.mockRejectedValue(new Error("unavailable"));
  mocks.reviewRun.mockResolvedValue(makeReadiness());
  mocks.readReplay.mockResolvedValue(makeReplay());
  mocks.downloadPackage.mockResolvedValue(undefined);
});

afterEach(() => {
  if (originalMatchMedia) {
    Object.defineProperty(window, "matchMedia", originalMatchMedia);
  } else {
    Reflect.deleteProperty(window, "matchMedia");
  }
  vi.clearAllMocks();
});

describe("Export single right-rail, Readiness split, Package cards, and SVG Round Replay", () => {
  it("mounts a single right-rail prompt when no run is selected", () => {
    mocks.selection = {
      owner: "test",
      current: null,
      report: null,
      saved: [],
      select: vi.fn(),
      remember: vi.fn(),
    };
    renderExportShell();
    expect(screen.getAllByRole("complementary")).toHaveLength(1);
    const aside = screen.getByRole("complementary", {
      name: "Export settings",
    });
    expect(
      within(aside).getByText(/Select a retained Generation run/u),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Verify and download" }),
    ).toBeNull();
  });

  it("splits Verified Readiness and Verification cards, portals Export settings, and preserves state across rail close", async () => {
    const user = userEvent.setup();
    renderExportShell();

    expect(
      await screen.findByRole("heading", { name: "Verified" }),
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: "Verification" })).toBeVisible();
    expect(screen.getAllByRole("complementary")).toHaveLength(1);

    const aside = screen.getByRole("complementary", {
      name: "Export settings",
    });
    expect(
      within(aside).getByRole("radio", { name: "Verified" }),
    ).toBeChecked();

    await user.click(within(aside).getByRole("radio", { name: "Development" }));
    await user.click(
      within(aside).getByRole("checkbox", { name: "Math report" }),
    );
    expect(
      within(aside).getByRole("radio", { name: "Development" }),
    ).toBeChecked();
    expect(
      within(aside).getByRole("checkbox", { name: "Math report" }),
    ).not.toBeChecked();

    // Closing the right rail and reopening preserves kind and options.
    await user.click(
      within(aside).getByRole("button", { name: "Close Export settings" }),
    );
    expect(screen.queryByRole("complementary")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Inspector" }));
    const reopened = screen.getByRole("complementary", {
      name: "Export settings",
    });
    expect(
      within(reopened).getByRole("radio", { name: "Development" }),
    ).toBeChecked();
    expect(
      within(reopened).getByRole("checkbox", { name: "Math report" }),
    ).not.toBeChecked();

    // Clicking Inspect package -> opens Package contents with clickable { } file cards and preserves version 8.
    await user.click(screen.getByRole("button", { name: "Inspect package →" }));
    expect(
      screen.getByRole("heading", { name: "Package contents" }),
    ).toBeVisible();
    expect(screen.getByText(/"version": 8/u)).toBeVisible();
    // Math report was unchecked so math-report.json is excluded.
    expect(
      screen.queryByRole("button", { name: /math-report\.json/u }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: /pool\.ndjson/u }));
    expect(screen.getByRole("heading", { name: "pool.ndjson" })).toBeVisible();
  });

  it("renders Incomplete and Invalid status headings with matching actions and disabled full-width download button", async () => {
    const onStage = vi.fn();
    mocks.reviewRun.mockResolvedValueOnce(
      makeReadiness({
        blocked: {
          verified: "Distinct seeds fall short.",
          development: null,
        },
      }),
    );
    const { unmount } = renderExportShell(onStage);
    expect(
      await screen.findByRole("heading", { name: "Incomplete" }),
    ).toBeVisible();
    const reviewMissing = screen.getByRole("button", {
      name: "Review missing seeds →",
    });
    expect(reviewMissing).toBeVisible();
    const user = userEvent.setup();
    await user.click(reviewMissing);
    expect(onStage).toHaveBeenCalledWith("generate");
    unmount();

    mocks.reviewRun.mockResolvedValueOnce(
      makeReadiness({
        blocked: {
          verified: "Uncovered payout.",
          development: "Uncovered payout.",
        },
        coverageComplete: false,
      }),
    );
    renderExportShell();
    expect(
      await screen.findByRole("heading", { name: "Invalid" }),
    ).toBeVisible();
    expect(screen.getByText("Both package types are blocked.")).toBeVisible();
    const downloadBtn = screen.getByRole("button", {
      name: "Verify and download",
    });
    expect(downloadBtn).toBeDisabled();
    expect(downloadBtn).toHaveClass("studio-export-download");
  });

  it("renders SVG Round Replay grid, numbered events, and steps smoothly on phones without modal lockup", async () => {
    setPhoneViewport(true);
    const user = userEvent.setup();
    renderExportShell();

    expect(
      await screen.findByRole("heading", { name: "Verified" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Round replay" }));
    expect(
      await screen.findByRole("heading", { name: "Round #18,492" }),
    ).toBeVisible();

    // Stepping with Next -> updates active event without opening the phone modal sheet.
    const nextButton = screen.getByRole("button", { name: "Next →" });
    await user.click(nextButton);
    expect(screen.queryByRole("dialog")).toBeNull();
    const grid = screen.getByRole("table", { name: "Revealed grid" });
    expect(grid.querySelectorAll("svg")).toHaveLength(15);

    // Step to award-applied (event index 3) and verify winning tiles are highlighted.
    await user.click(nextButton);
    await user.click(nextButton);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(grid.querySelectorAll('[data-win="true"]')).toHaveLength(3);
    expect(screen.getByText(/Running total 5×/u)).toBeVisible();

    // Tapping a numbered event button explicitly opens the phone modal Event inspector with JSON payload.
    const eventsGroup = screen.getByRole("group", { name: "Event stream" });
    await user.click(
      within(eventsGroup).getByRole("button", { name: /04.*Award applied/u }),
    );
    const dialog = screen.getByRole("dialog", { name: "Event inspector" });
    expect(dialog).toBeVisible();
    expect(within(dialog).getByText(/"award-applied"/u)).toBeVisible();

    // View package button switches to Package (updating the sheet to Export settings);
    // closing the sheet reveals events.ndjson selected in Package contents.
    await user.click(
      within(dialog).getByRole("button", { name: "View package" }),
    );
    const settingsDialog = screen.getByRole("dialog", {
      name: "Export settings",
    });
    expect(settingsDialog).toBeVisible();
    await user.click(
      within(settingsDialog).getByRole("button", { name: "Close panels" }),
    );
    expect(
      screen.getByRole("heading", { name: "events.ndjson" }),
    ).toBeVisible();
  });
});
