import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  StageInspectorHostProvider,
  StageInspectorPortalHosts,
  StageInspectorScopeProvider,
  useStageInspectorHost,
} from "../studio-preview/inspector-slot";
import type { EditorProps } from "../studio-preview/registry";
import type { LinesDraft } from "../studio-preview/lines-draft";
import type { GenerationJob, RetentionPolicy } from "./client";
import { Generate } from "./generate";
import { readLiveGeneration } from "./live-state";
import { useLiveGeneration } from "./live-run";
import type { GenerationReport } from "./report";

const mockState = vi.hoisted(() => ({
  targets: undefined as LinesDraft["targets"] | undefined,
  roundTargetsRevision: undefined as number | undefined,
}));

vi.mock("../studio-preview/draft", () => ({
  useStudioSelector: (
    _revision: unknown,
    select: (state: {
      id: number;
      value: { targets: LinesDraft["targets"] };
    }) => unknown,
  ) =>
    mockState.targets
      ? select({ id: 1, value: { targets: mockState.targets } })
      : mockState.roundTargetsRevision,
}));

vi.mock("./selection", () => ({
  useGenerationSelection: () => ({
    owner: "test-owner",
    current: null,
    report: null,
    saved: [],
    select: vi.fn(),
    remember: vi.fn(),
  }),
  verifyGenerationSelection: vi.fn(),
}));

vi.mock("./live-state", () => ({
  readLiveGeneration: vi.fn(),
  renewGenerationDeadline: vi.fn(),
  writeLiveGeneration: vi.fn(),
}));

vi.mock("./live-run", () => ({
  isWorking: () => false,
  useLiveGeneration: vi.fn(),
}));

const hash = "a".repeat(64);
const draftProp = {
  revision: { get: () => ({ id: 1, value: {} }) },
} as unknown as EditorProps<LinesDraft>["draft"];

function mockTerminalJob({
  seedCount,
  maxRetained,
  retentionPolicy,
  state = "failed",
  failure = "seed_budget",
}: {
  seedCount: number;
  maxRetained: number;
  retentionPolicy: RetentionPolicy;
  state?: GenerationJob["state"];
  failure?: string | null;
}) {
  const report: GenerationReport = {
    snapshotHash: hash,
    runHash: hash,
    sourceJob: null,
    retentionPolicy,
    saturated: failure === "retained_outcomes",
    searched: seedCount,
    unclassifiedAttempts: 0,
    maximumReturn: undefined,
    seedBudget: seedCount,
    maxRetained,
    retained: Math.min(seedCount, maxRetained),
    missingKeys: 0,
    missingProbability: 0,
    assignedRtp: 96,
    shortfalls: [],
    groups: [],
  };
  const job: GenerationJob = {
    id: "1".repeat(32),
    state,
    cursor: seedCount,
    seedCount,
    inputDigest: hash,
    snapshotHash: hash,
    expiresAt: 1_000_000,
    failure,
  };
  vi.mocked(useLiveGeneration).mockReturnValue({
    job,
    frames: [{ time: 0, segment: 0, report }],
    saved: null,
    connection: "connected",
    ownerVerified: true,
    segment: 0,
    pressure: false,
    settled: true,
    issue: "",
    busy: false,
    control: vi.fn(),
    reconnect: vi.fn(),
  });
}

describe("Generate extension bounds and defaults", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.targets = undefined;
    mockState.roundTargetsRevision = undefined;
    vi.mocked(readLiveGeneration).mockReturnValue({
      id: "1".repeat(32),
      seconds: 60,
      inputDigest: "a".repeat(64),
    });
    vi.stubGlobal("matchMedia", (media: string) => ({
      media,
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
  });

  it("hides Extend budget for legacy global-limit runs at 4,096 / 2,048", () => {
    mockTerminalJob({
      seedCount: 4096,
      maxRetained: 2048,
      retentionPolicy: "global-limit",
    });
    render(
      <Generate
        draft={draftProp}
        stage="generate"
        available={["generate"]}
        openStage={vi.fn()}
        inspect={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Extend budget" })).toBeNull();
  });

  it("defaults global-limit 1,024 / 512 extension to 2,048 / 1,024 and caps at 4,096 / 2,048", () => {
    mockTerminalJob({
      seedCount: 1024,
      maxRetained: 512,
      retentionPolicy: "global-limit",
    });
    render(
      <Generate
        draft={draftProp}
        stage="generate"
        available={["generate"]}
        openStage={vi.fn()}
        inspect={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Extend budget" }));
    const seedInput = screen.getByLabelText("Seed limit");
    const retainedInput = screen.getByLabelText("Retained seed limit");
    const extendButton = screen.getByRole("button", { name: "Extend search" });

    expect(seedInput).toHaveValue(2048);
    expect(retainedInput).toHaveValue(1024);
    expect(seedInput).toHaveAttribute("max", "4096");
    expect(extendButton).toBeEnabled();

    fireEvent.change(seedInput, { target: { value: "4097" } });
    expect(extendButton).toBeDisabled();

    fireEvent.change(seedInput, { target: { value: "4096" } });
    expect(retainedInput).toHaveAttribute("max", "2048");
    fireEvent.change(retainedInput, { target: { value: "2049" } });
    expect(extendButton).toBeDisabled();
  });

  it("keeps retained unchanged when extending a per-bucket seed_budget failure", () => {
    mockTerminalJob({
      seedCount: 10_000,
      maxRetained: 2048,
      retentionPolicy: "per-bucket",
      failure: "seed_budget",
    });
    render(
      <Generate
        draft={draftProp}
        stage="generate"
        available={["generate"]}
        openStage={vi.fn()}
        inspect={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Extend budget" }));
    expect(screen.getByLabelText("Seed limit")).toHaveValue(20_000);
    expect(screen.getByLabelText("Retained seed limit")).toHaveValue(2048);
    expect(screen.getByRole("button", { name: "Extend search" })).toBeEnabled();
  });

  it("omits extend wording and Extend button on retained_outcomes failure at maxRetained 10,000", () => {
    mockTerminalJob({
      seedCount: 100_000,
      maxRetained: 10_000,
      retentionPolicy: "per-bucket",
      failure: "retained_outcomes",
    });
    render(
      <Generate
        draft={draftProp}
        stage="generate"
        available={["generate"]}
        openStage={vi.fn()}
        inspect={vi.fn()}
      />,
    );
    expect(
      screen.getByText(
        "All positive payout buckets reached their retention caps at the maximum retained seed limit before diversity minima were met.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Extend the budget/iu)).toBeNull();
    expect(screen.queryByRole("button", { name: "Extend budget" })).toBeNull();
  });

  it("allows N = maxRetained and blocks N = maxRetained + 1 for per-bucket minima", () => {
    vi.mocked(readLiveGeneration).mockReturnValue(null);
    const makeTargets = (zeroSeeds: number): LinesDraft["targets"] => ({
      cap: 4_000_000n,
      zero: {
        share: { kind: "locked", value: { numerator: 1n, denominator: 2n } },
        minima: { distinctSeeds: zeroSeeds },
      },
      ranges: [
        {
          lower: 1n,
          upper: 4_000_000n,
          share: {
            kind: "flexible",
            value: { numerator: 1n, denominator: 2n },
          },
          minima: { distinctSeeds: 1 },
          exacts: [
            {
              payout: 2_000_000n,
              share: {
                kind: "flexible",
                value: { numerator: 1n, denominator: 2n },
              },
            },
            {
              payout: 4_000_000n,
              share: {
                kind: "flexible",
                value: { numerator: 1n, denominator: 2n },
              },
            },
          ],
          remainder: {
            share: {
              kind: "flexible",
              value: { numerator: 0n, denominator: 1n },
            },
          },
        },
      ],
    });
    // Floor N = 510 + max(2 exacts, 1 range minimum) = 512 === Preview maxRetained (512)
    mockState.targets = makeTargets(510);
    const { rerender } = render(
      <Generate
        draft={draftProp}
        stage="generate"
        available={["generate"]}
        openStage={vi.fn()}
        inspect={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Start search" })).toBeEnabled();
    expect(
      screen.queryByText(/These diversity minima need at least/u),
    ).toBeNull();

    // Floor N = 511 + 2 = 513 > Preview maxRetained (512)
    mockState.targets = makeTargets(511);
    rerender(
      <Generate
        draft={draftProp}
        stage="generate"
        available={["generate"]}
        openStage={vi.fn()}
        inspect={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Start search" })).toBeDisabled();
    expect(
      screen.getByText(
        "These diversity minima need at least 513 retained outcomes. Raise retained outcomes or lower the minima.",
      ),
    ).toBeVisible();
  });

  it("blocks Extend search when diversity floor exceeds extended retained outcomes", () => {
    mockTerminalJob({
      seedCount: 512,
      maxRetained: 511,
      retentionPolicy: "per-bucket",
      failure: "retained_outcomes",
    });
    mockState.targets = {
      cap: 4_000_000n,
      zero: {
        share: { kind: "locked", value: { numerator: 1n, denominator: 2n } },
        minima: { distinctSeeds: 509 },
      },
      ranges: [
        {
          lower: 1n,
          upper: 4_000_000n,
          share: {
            kind: "flexible",
            value: { numerator: 1n, denominator: 2n },
          },
          exacts: [
            {
              payout: 2_000_000n,
              share: {
                kind: "flexible",
                value: { numerator: 1n, denominator: 2n },
              },
              minima: { distinctSeeds: 2 },
            },
            {
              payout: 4_000_000n,
              share: {
                kind: "flexible",
                value: { numerator: 1n, denominator: 2n },
              },
              minima: { distinctSeeds: 2 },
            },
          ],
          remainder: {
            share: {
              kind: "flexible",
              value: { numerator: 0n, denominator: 1n },
            },
          },
        },
      ],
    };
    render(
      <Generate
        draft={draftProp}
        stage="generate"
        available={["generate"]}
        openStage={vi.fn()}
        inspect={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Extend budget" }));
    fireEvent.change(screen.getByLabelText("Retained seed limit"), {
      target: { value: "512" },
    });
    expect(
      screen.getByRole("button", { name: "Extend search" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "These diversity minima need at least 513 retained outcomes. Raise retained outcomes or lower the minima.",
      ),
    ).toBeVisible();

    fireEvent.change(screen.getByLabelText("Retained seed limit"), {
      target: { value: "513" },
    });
    expect(screen.getByRole("button", { name: "Extend search" })).toBeEnabled();
  });

  it("mounts a single right-rail Bucket inspector in idle and live states", () => {
    const openInspector = vi.fn();
    function InspectorShell({ children }: { children: ReactNode }) {
      const { store, metadataByStage, setStageHost } =
        useStageInspectorHost(openInspector);
      const title = metadataByStage.generate?.title ?? "Inspector";
      return (
        <StageInspectorHostProvider store={store}>
          <StageInspectorScopeProvider
            stageId="generate"
            active={true}
            openInspector={openInspector}
          >
            <main>{children}</main>
            <aside aria-label={title}>
              <h2>{title}</h2>
              <StageInspectorPortalHosts
                stages={["generate"]}
                activeStage="generate"
                available={true}
                setStageHost={setStageHost}
              />
            </aside>
          </StageInspectorScopeProvider>
        </StageInspectorHostProvider>
      );
    }

    vi.mocked(readLiveGeneration).mockReturnValue(null);
    const idleRender = render(
      <InspectorShell>
        <Generate
          draft={draftProp}
          stage="generate"
          available={["generate", "targets"]}
          openStage={vi.fn()}
          inspect={vi.fn()}
        />
      </InspectorShell>,
    );
    const inspector = screen.getByRole("complementary", {
      name: "Bucket inspector",
    });
    expect(within(inspector).getByText("No bucket selected")).toBeVisible();
    idleRender.unmount();

    vi.mocked(readLiveGeneration).mockReturnValue({
      id: "1".repeat(32),
      seconds: 60,
      inputDigest: hash,
    });
    mockTerminalJob({
      seedCount: 512,
      maxRetained: 512,
      retentionPolicy: "per-bucket",
      state: "succeeded",
      failure: null,
    });
    render(
      <InspectorShell>
        <Generate
          draft={draftProp}
          stage="generate"
          available={["generate", "targets"]}
          openStage={vi.fn()}
          inspect={vi.fn()}
        />
      </InspectorShell>,
    );
    expect(
      screen.getByRole("complementary", { name: "Bucket inspector" }),
    ).toBeVisible();
  });
});
