import { createHash, webcrypto } from "node:crypto";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { orchardLines } from "../model/lines-starter";
import { createDraftRuns, DraftRunsProvider } from "../runs/draft-runs";
import { resetToasts, ToastHost } from "@slotbench/ui/toast";
import { RunHistory } from "./run-history";

const id = "a".repeat(32);
const snapshotHash = "b".repeat(64);
const gameId = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const input = JSON.stringify({ driver: "lines-generation-v1", snapshotHash });
const result = JSON.stringify({
  driver: "lines-generation-v1",
  snapshotHash,
  pool: {},
});
function sha(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

afterEach(() => {
  resetToasts();
  vi.unstubAllGlobals();
});

it.each([
  {
    label: "valid evidence",
    status: 200,
    etag: "strong",
    username: "owner",
    available: true,
    expected: "",
  },
  {
    label: "weak ETags",
    status: 200,
    etag: "weak",
    username: "owner",
    available: true,
    expected: "changed or expired",
  },
  {
    label: "expiry during selection",
    status: 200,
    etag: "strong",
    username: "owner",
    available: false,
    expected: "changed or expired",
  },
  {
    label: "expiry before acquisition",
    status: 404,
    etag: "strong",
    username: "owner",
    available: false,
    expected: "changed or expired",
  },
  {
    label: "malformed history during selection",
    status: 200,
    etag: "strong",
    username: "owner",
    available: true,
    malformedReread: true,
    expected: "Invalid history response",
  },
  {
    label: "changed account",
    status: 200,
    etag: "strong",
    username: "other",
    available: true,
    expected: "Sign back in as the owner",
  },
])(
  "selects only owner-bound available artifacts with $label",
  async (scenario) => {
    const user = userEvent.setup();
    const onVerifiedRun = vi.fn();
    let historyReads = 0;
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) => {
        if (path === "/api/generation/history") {
          const available = historyReads++ === 0 || scenario.available;
          return Promise.resolve(
            Response.json({
              measuredBytes: 500,
              reservedBytes: 600,
              ownerQuotaBytes: 2000000,
              installationQuotaBytes: 16000000,
              retentionSeconds: 86400,
              runs: [
                {
                  id,
                  available,
                  bookmarked: false,
                  state: "succeeded",
                  bytes: available ? 500 : 0,
                  cursor: 1,
                  seedCount: 1,
                  gameId,
                  createdAt:
                    historyReads > 1 && scenario.malformedReread
                      ? undefined
                      : 1700000000,
                  expiresAt: 1800000000,
                  snapshotHash,
                  inputDigest: available ? sha(input) : null,
                  resultDigest: available ? sha(result) : null,
                  failure: null,
                  provenance: { planHash: "c".repeat(64) },
                },
              ],
            }),
          );
        }
        if (path === "/api/auth/me") {
          return Promise.resolve(
            Response.json({
              username: scenario.username,
              role: "member",
            }),
          );
        }
        const body = path.endsWith("/input") ? input : result;
        return Promise.resolve(
          new Response(body, {
            status: scenario.status,
            headers: {
              etag: `${scenario.etag === "weak" ? "W/" : ""}"${sha(body)}"`,
            },
          }),
        );
      }),
    );

    render(
      <RunHistory
        owner="owner"
        draft={orchardLines}
        gameId={gameId}
        onVerifiedRun={onVerifiedRun}
      />,
    );
    await user.click(await screen.findByText("This game"));
    expect(onVerifiedRun).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "Select verified run" }),
    );
    if (scenario.expected) {
      expect(await screen.findByRole("alert")).toHaveTextContent(
        scenario.expected,
      );
      expect(onVerifiedRun).not.toHaveBeenCalled();
    } else {
      await vi.waitFor(() =>
        expect(onVerifiedRun).toHaveBeenCalledWith({
          id,
          inputDigest: sha(input),
          resultDigest: sha(result),
        }),
      );
    }
  },
);

it("says when verifying a run failed after the list closed", async () => {
  const user = userEvent.setup();
  mockHistoryResponse([baseHistoryRun({ gameId })]);
  const history = vi.mocked(fetch).getMockImplementation()!;
  const held: (() => void)[] = [];
  const signals: (AbortSignal | null | undefined)[] = [];
  vi.mocked(fetch).mockImplementation((path, init) => {
    if (path === "/api/generation/history") return history(path, init);
    signals.push(init?.signal);
    return new Promise((done) =>
      held.push(() => done(new Response(null, { status: 404 }))),
    );
  });
  const onVerifiedRun = vi.fn();
  render(<ToastHost />);
  const result = render(
    <RunHistory
      owner="owner"
      draft={orchardLines}
      gameId={gameId}
      onVerifiedRun={onVerifiedRun}
    />,
  );
  await user.click(await screen.findByText("This game"));
  await user.click(screen.getByRole("button", { name: "Select verified run" }));
  result.unmount();
  expect(signals.some((signal) => signal?.aborted)).toBe(false);
  await act(async () => {
    for (const answer of held) answer();
    await Promise.resolve();
  });
  await screen.findByText(
    "Verifying the run didn’t finish. Run evidence has changed or expired. Refresh history.",
  );
  expect(onVerifiedRun).not.toHaveBeenCalled();
});

it("selects nothing when a verification succeeds after the list closed", async () => {
  const user = userEvent.setup();
  mockHistoryResponse([baseHistoryRun({ gameId })]);
  const history = vi.mocked(fetch).getMockImplementation()!;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let asked = 0;
  vi.mocked(fetch).mockImplementation(async (path, init) => {
    if (path === "/api/generation/history") return history(path, init);
    if (path === "/api/auth/me") {
      asked += 1;
      return Response.json({ username: "owner", role: "member" });
    }
    await held;
    const body =
      typeof path === "string" && path.endsWith("/input") ? input : result;
    return new Response(body, { headers: { etag: `"${sha(body)}"` } });
  });
  const onVerifiedRun = vi.fn();
  render(<ToastHost />);
  const view = render(
    <RunHistory
      owner="owner"
      draft={orchardLines}
      gameId={gameId}
      onVerifiedRun={onVerifiedRun}
    />,
  );
  await user.click(await screen.findByText("This game"));
  await user.click(screen.getByRole("button", { name: "Select verified run" }));
  view.unmount();
  release();
  await vi.waitFor(() => expect(asked).toBe(1));
  await act(() => new Promise<void>((done) => setTimeout(done, 20)));
  expect(onVerifiedRun).not.toHaveBeenCalled();
  expect(screen.queryByText(/didn’t finish/u)).toBeNull();
});

function mockHistoryResponse(runs: readonly Record<string, unknown>[]) {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) => {
      if (path === "/api/generation/history") {
        return Promise.resolve(
          Response.json({
            measuredBytes: 500,
            reservedBytes: 600,
            ownerQuotaBytes: 2000000,
            installationQuotaBytes: 16000000,
            retentionSeconds: 86400,
            runs,
          }),
        );
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    }),
  );
}

function baseHistoryRun(
  runOverrides: Record<string, unknown> = {},
  provenanceOverrides: Record<string, unknown> = {},
) {
  return {
    id,
    available: true,
    bookmarked: false,
    state: "succeeded",
    bytes: 500,
    cursor: 64,
    seedCount: 64,
    createdAt: 1700000000,
    expiresAt: 1800000000,
    snapshotHash,
    inputDigest: sha(input),
    resultDigest: sha(result),
    failure: null,
    provenance: {
      planHash: "c".repeat(64),
      ...provenanceOverrides,
    },
    ...runOverrides,
  };
}

const studyId = "d".repeat(32);
const otherMathHash = "e".repeat(64);

it("renders valid generalized sweep provenance across base, feature, and game modes", async () => {
  const user = userEvent.setup();
  mockHistoryResponse([
    baseHistoryRun(
      { id: "1".repeat(32) },
      {
        sweep: {
          studyId,
          sourceMathHash: snapshotHash,
          parameterKind: "paytable-award",
          parameterKey: "paytable:cherry:4",
          parameterLabel: "Cherry · 4 matches",
          modeId: "base",
          point: 2,
          pointCount: 5,
          centerPoint: 2,
          valueLabel: "0.5×",
          payoutOnly: true,
        },
      },
    ),
    baseHistoryRun(
      { id: "2".repeat(32) },
      {
        sweep: {
          studyId,
          sourceMathHash: otherMathHash,
          parameterKind: "free-spins",
          parameterKey: "free-spins:multiplierIncrement",
          parameterLabel: "Free Spins · Multiplier increment",
          modeId: "game",
          point: 0,
          pointCount: 7,
          centerPoint: 3,
          valueLabel: "+0×",
        },
      },
    ),
    baseHistoryRun(
      { id: "3".repeat(32) },
      {
        sweep: {
          studyId,
          sourceMathHash: otherMathHash,
          parameterKind: "cell-weight",
          parameterKey: "cell-weight:wild",
          parameterLabel: "Wild · cell weight",
          modeId: "free-spins",
          point: 1,
          pointCount: 4,
          centerPoint: 0,
          valueLabel: "12",
        },
      },
    ),
  ]);

  render(<RunHistory owner="owner" draft={orchardLines} gameId={gameId} />);

  await user.click(await screen.findByText(/11111111/, { selector: "span" }));
  expect(screen.getByText(`${studyId} · point 3/5`)).toBeVisible();
  expect(
    screen.getByText("Cherry · 4 matches · Base game · 0.5×"),
  ).toBeVisible();
  expect(screen.getByText("Verified center snapshot")).toBeVisible();
  expect(screen.getByText("Payout targets only")).toBeVisible();

  await user.click(screen.getByText(/22222222/, { selector: "span" }));
  expect(screen.getByText(`${studyId} · point 1/7`)).toBeVisible();
  // modeId === "game" omits any redundant mode suffix.
  expect(
    screen.getByText("Free Spins · Multiplier increment · +0×"),
  ).toBeVisible();
  expect(screen.getAllByText("Client-reported source snapshot")).toHaveLength(
    2,
  );

  await user.click(screen.getByText(/33333333/, { selector: "span" }));
  expect(screen.getByText(`${studyId} · point 2/4`)).toBeVisible();
  expect(
    screen.getByText("Wild · cell weight · Free Spins · 12"),
  ).toBeVisible();
});

it("degrades pre-generalization legacy sweep rows lacking parameterKind to sweep: null", async () => {
  const user = userEvent.setup();
  mockHistoryResponse([
    baseHistoryRun(
      {
        id: "4".repeat(32),
        available: false,
        inputDigest: null,
        resultDigest: null,
      },
      {
        sweep: {
          studyId,
          sourceMathHash: snapshotHash,
          symbolId: "cherry",
          matchCount: 4,
          point: 1,
          awardUnits: "500000",
          payoutOnly: true,
        },
      },
    ),
  ]);

  render(<RunHistory owner="owner" draft={orchardLines} gameId={gameId} />);
  await user.click(await screen.findByText("Expired"));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByText("Parameter sweep")).not.toBeInTheDocument();
});

it.each([
  {
    label: "unknown parameterKind",
    patch: { parameterKind: "unsupported" },
  },
  {
    label: "pointCount below 2",
    patch: { point: 0, centerPoint: 0, pointCount: 1 },
  },
  {
    label: "pointCount above 10",
    patch: { pointCount: 11 },
  },
  {
    label: "point >= pointCount",
    patch: { point: 3, pointCount: 3 },
  },
  {
    label: "centerPoint >= pointCount",
    patch: { centerPoint: 3, pointCount: 3 },
  },
  {
    label: "center point hash mismatch",
    patch: { point: 1, centerPoint: 1, sourceMathHash: otherMathHash },
  },
  {
    label: "invalid parameterKey characters",
    patch: { parameterKey: "bad key" },
  },
  {
    label: "invalid modeId characters",
    patch: { modeId: "base/mode" },
  },
  {
    label: "untrimmed parameterLabel",
    patch: { parameterLabel: " Cherry · 4 matches" },
  },
  {
    label: "control character in valueLabel",
    patch: { valueLabel: "0.5\n×" },
  },
  {
    label: "parameterLabel exceeding 512 UTF-8 bytes",
    patch: { parameterLabel: "🍒".repeat(129) },
  },
  {
    label: "unknown extra field",
    patch: { extraField: true },
  },
])(
  "rejects malformed generalized sweep provenance with $label",
  async ({ patch }) => {
    mockHistoryResponse([
      baseHistoryRun(
        {},
        {
          sweep: {
            studyId,
            sourceMathHash: snapshotHash,
            parameterKind: "paytable-award",
            parameterKey: "paytable:cherry:4",
            parameterLabel: "Cherry · 4 matches",
            modeId: "base",
            point: 1,
            pointCount: 3,
            centerPoint: 1,
            valueLabel: "0.5×",
            ...patch,
          },
        },
      ),
    ]);

    render(<RunHistory owner="owner" draft={orchardLines} gameId={gameId} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Run history could not be loaded.",
    );
  },
);

it("rejects history without a creation timestamp", async () => {
  mockHistoryResponse([baseHistoryRun({ createdAt: undefined })]);
  render(<RunHistory owner="owner" draft={orchardLines} gameId={gameId} />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Run history could not be loaded.",
  );
});

const otherGameId = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const revisionId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const emptyHistory = "No generation runs for this draft yet.";

it("names runs by their stored link and leaves out other games' runs", async () => {
  mockHistoryResponse([
    baseHistoryRun({ id: "1".repeat(32), gameId }),
    baseHistoryRun({ id: "2".repeat(32), gameId: null }),
    baseHistoryRun(
      { id: "3".repeat(32), gameId: null },
      { revision: { gameId, revisionId } },
    ),
    baseHistoryRun({ id: "4".repeat(32), gameId: otherGameId }),
    baseHistoryRun(
      { id: "5".repeat(32), gameId: null },
      { revision: { gameId: otherGameId, revisionId } },
    ),
    // A link that contradicts the revision proves nothing.
    baseHistoryRun(
      { id: "6".repeat(32), gameId },
      { revision: { gameId: otherGameId, revisionId } },
    ),
  ]);

  render(<RunHistory owner="owner" draft={orchardLines} gameId={gameId} />);

  const row = async (id: string) =>
    (await screen.findByText(new RegExp(id, "u"), { selector: "span" }))
      .parentElement;
  expect(await row("11111111")).toHaveTextContent("This game");
  for (const id of ["22222222", "33333333"])
    expect(await row(id)).toHaveTextContent("Account run");
  for (const id of [/44444444/, /55555555/, /66666666/])
    expect(screen.queryByText(id)).not.toBeInTheDocument();
  expect(screen.queryByText(emptyHistory)).not.toBeInTheDocument();
});

it("says the draft has no runs while none is linked", async () => {
  mockHistoryResponse([
    baseHistoryRun({ gameId: null }, { revision: { gameId, revisionId } }),
  ]);
  render(<RunHistory owner="owner" draft={orchardLines} gameId={gameId} />);
  expect(await screen.findByText(emptyHistory)).toBeVisible();
  expect(screen.getByText("Account run")).toBeVisible();
});

it("refreshes in place once a run is linked and keeps the open row", async () => {
  const user = userEvent.setup();
  mockHistoryResponse([baseHistoryRun({ gameId: null })]);
  const runs = createDraftRuns();
  await runs.track(id, () => Promise.resolve());
  render(
    <DraftRunsProvider value={runs}>
      <RunHistory owner="owner" draft={orchardLines} gameId={gameId} />
    </DraftRunsProvider>,
  );
  await user.click(await screen.findByText("Account run"));

  mockHistoryResponse([baseHistoryRun({ gameId })]);
  act(() => {
    runs.claim("owner", gameId, () =>
      Promise.resolve(new Map([[id, "linked" as const]])),
    );
  });

  expect(await screen.findByText("This game")).toBeVisible();
  expect(screen.getByText("Run ID")).toBeVisible();
  expect(screen.queryByText(emptyHistory)).not.toBeInTheDocument();
});

it("reads a changed snapshot beside the run's seeds", async () => {
  mockHistoryResponse([
    baseHistoryRun({ gameId, snapshotHash: otherMathHash }),
  ]);
  render(<RunHistory owner="owner" draft={orchardLines} gameId={gameId} />);
  expect(await screen.findByText("64/64 seeds · Math changed")).toBeVisible();
});

it("says an expired run cannot be replayed", async () => {
  mockHistoryResponse([
    baseHistoryRun({
      gameId,
      available: false,
      inputDigest: null,
      resultDigest: null,
    }),
  ]);
  render(<RunHistory owner="owner" draft={orchardLines} gameId={gameId} />);
  expect(
    await screen.findByText("64/64 seeds · Replay and export are unavailable"),
  ).toBeVisible();
  expect(screen.getByText("Expired")).toBeVisible();
});

it("keeps storage collapsed with exact bytes behind rounded sizes", async () => {
  const user = userEvent.setup();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", () =>
    Promise.resolve(
      Response.json({
        measuredBytes: 12_373_196,
        reservedBytes: 13_736_346,
        ownerQuotaBytes: 67_108_864,
        installationQuotaBytes: 536_870_912,
        retentionSeconds: 86400,
        runs: [],
      }),
    ),
  );
  render(<RunHistory owner="owner" draft={orchardLines} gameId={gameId} />);
  const summary = await screen.findByText("Storage details", { exact: false });
  expect(summary).toHaveTextContent("13.1 of 64 MiB reserved");
  await user.click(summary);
  for (const text of [
    "13.1 MiB",
    "11.8 MiB",
    "512 MiB",
    "13,736,346 bytes. Counts toward your limit and includes space held for running searches.",
    "12,373,196 bytes",
    "67,108,864 bytes",
    "536,870,912 bytes",
  ])
    expect(screen.getByText(text)).toBeVisible();
});

it("keeps loaded rows when a refresh fails", async () => {
  const user = userEvent.setup();
  mockHistoryResponse([baseHistoryRun({ gameId })]);
  render(<RunHistory owner="owner" draft={orchardLines} gameId={gameId} />);
  await screen.findByText("This game");
  vi.stubGlobal("fetch", () =>
    Promise.resolve(new Response(null, { status: 500 })),
  );
  await user.click(screen.getByRole("button", { name: "Refresh run history" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Run history could not be loaded. Check your connection, then refresh.",
  );
  expect(screen.getByText("This game")).toBeVisible();
});
