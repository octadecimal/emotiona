// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeLinesDraft } from "../studio-preview/lines-draft";
import { orchardLines } from "../studio-preview/lines-starter";
import { themePresets, withThemeKit } from "../studio-preview/theme-kit";
import {
  PAR_SHEET_ABSENT,
  ParSheetIntegrityError,
  ParSheetRequestError,
  ParSheetValidationError,
  copyParSheetMarkdown,
  defaultParSheetOptions,
  downloadParSheetFile,
  fetchParSheet,
  formatParDecimal,
  formatParOneIn,
  formatParPercent,
  formatParWagerMultiple,
  parSheetMessage,
  printParSheetPdf,
  readParSheet,
  serializeDraftForParSheet,
  visualDraftForParSheet,
  type ParSheetTarget,
} from "./par-sheet-client";

const authMocks = vi.hoisted(() => ({
  fetchAccount: vi.fn(),
  reportUnauthenticated: vi.fn(),
}));

vi.mock("../auth/client", () => ({
  fetchAccount: (...args: unknown[]) =>
    authMocks.fetchAccount(...args) as Promise<{ username: string } | null>,
  reportUnauthenticated: (...args: unknown[]) => {
    authMocks.reportUnauthenticated(...args);
  },
}));

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function makeSampleParSheetPayload(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    scope: "verified-run",
    options: {
      includeReelStrips: false,
      includePayoutLedger: false,
    },
    metadata: {
      title: "Orchard Hold & Spin",
      definitionId: "orchard-v8",
      baseModeId: "base",
      provenance: {
        runId: "0123456789abcdef0123456789abcdef",
        revisionId: "rev-001",
        inputDigest: "a".repeat(64),
        resultDigest: "b".repeat(64),
      },
      mathHash: "c".repeat(64),
      planHash: "d".repeat(64),
      runHash: "e".repeat(64),
      distributionHash: "f".repeat(64),
      evaluatorVersion: 8,
      streamVersion: 1,
      requiredEventCapabilities: [
        "feature-transitions",
        "scoped-variables",
        "grid-transformations",
        "locked-coins",
      ],
      dimensions: { reels: 5, rows: 3 },
      maximumReturnPolicy: { version: 1, kind: "capped-continuation" },
      cap: "5000000000",
      capMultiple: "5000×",
    },
    modes: [
      {
        modeId: "base",
        isBase: true,
        inheritance: {
          symbols: "base",
          source: "base",
          lines: "base",
          awards: "base",
          winRules: "base",
        },
        symbols: ["coin", "cherry"],
        source: {
          kind: "cyclic",
          stripLengths: [4, 4, 4, 4, 4],
          totalCycle: "1024",
          symbolMatrix: [
            {
              symbolId: "coin",
              counts: [1, 1, 1, 1, 1],
              probabilities: [
                { numerator: "1", denominator: "4" },
                { numerator: "1", denominator: "4" },
                { numerator: "1", denominator: "4" },
                { numerator: "1", denominator: "4" },
                { numerator: "1", denominator: "4" },
              ],
              totalStops: 5,
            },
          ],
        },
        paytable: [
          {
            symbolId: "cherry",
            roles: [],
            payouts: {
              "3": { amount: "1000000", multiple: "1×" },
              "5": { amount: "5000000", multiple: "5×" },
            },
          },
          {
            symbolId: "coin",
            roles: ["trigger"],
            payouts: {},
          },
        ],
        lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
        winRules: {
          between: "sum",
          stack: "highest",
          wilds: [],
          multipliers: [],
          rules: [
            {
              id: "paylines",
              kind: "line",
              direction: "left-to-right",
              minimum: 3,
              priority: 10,
              exclusive: false,
              overlap: true,
              within: "highest-per-path",
              symbols: ["cherry"],
              awards: [],
            },
          ],
        },
      },
      {
        modeId: "hold-spin",
        isBase: false,
        inheritance: {
          symbols: "inherited",
          source: "overridden",
          lines: "inherited",
          awards: "inherited",
          winRules: "inherited",
          gridEffects: "overridden",
        },
        symbols: ["coin", "cherry"],
        source: {
          kind: "independent",
          totalWeight: 10,
          weights: [
            {
              symbolId: "coin",
              weight: 4,
              probability: { numerator: "2", denominator: "5" },
              oneIn: { numerator: "5", denominator: "2" },
            },
          ],
        },
        paytable: [],
        lines: [],
        gridEffects: {
          repeat: "none",
          limit: 0,
          refillTotalWeight: 0,
          refill: [],
          actions: [
            {
              id: "lock-coins",
              kind: "lock",
              select: { kind: "symbol", id: "coin" },
              scope: "feature",
              coinValues: {
                totalWeight: 6,
                expectedValue: { numerator: "2", denominator: "1" },
                entries: [
                  {
                    amount: "1000000",
                    multiple: "1×",
                    weight: 3,
                    probability: { numerator: "1", denominator: "2" },
                  },
                ],
              },
            },
          ],
        },
      },
    ],
    features: [
      {
        modeId: "hold-spin",
        priority: 100,
        trigger: {
          symbolId: "coin",
          from: ["base"],
          entryThreshold: 3,
          timing: "initial",
        },
        behavior: {
          kind: "reset",
          initialSpins: 3,
          carryTriggerHolds: true,
          fullGridBonus: "5000000",
          fullGridBonusMultiple: "5×",
          multiplier: {
            initial: 1,
            increment: 0,
            stepOn: "spin",
            resetPerSpin: false,
            multiplyCoins: false,
          },
        },
      },
    ],
    natural: { status: "multi-spin", evaluatorVersion: 8 },
    planned: {
      coverage: { numerator: "1", denominator: "1" },
      missing: { numerator: "0", denominator: "1" },
      rtp: { numerator: "96", denominator: "100" },
      mean: { numerator: "96", denominator: "100" },
      hitRate: { numerator: "35", denominator: "100" },
      profitRate: { numerator: "15", denominator: "100" },
      breakEvenRate: { numerator: "5", denominator: "100" },
      partialReturnRate: { numerator: "15", denominator: "100" },
      zeroWinRate: { numerator: "65", denominator: "100" },
      standardDeviation: 2.5,
      volatilityIndex: 4.9,
      coefficientOfVariation: 2.6,
      skewness: 3.1,
      quantiles: { p50: "0", p95: "4000000", p99: "10000000" },
      maxObservedPayout: "20000000",
      maxObservedMultiple: "20×",
      tailOdds: [
        {
          label: ">0×",
          threshold: "0",
          inclusive: false,
          probability: { numerator: "35", denominator: "100" },
          oneIn: { numerator: "20", denominator: "7" },
        },
        {
          label: ">=1000×",
          threshold: "1000000000",
          inclusive: true,
          probability: { numerator: "0", denominator: "1" },
        },
      ],
      payoutBands: [
        {
          label: "0×",
          lower: "0",
          upperExclusive: "1",
          outcomeCount: 1,
          probability: { numerator: "65", denominator: "100" },
          rtp: { numerator: "0", denominator: "1" },
        },
      ],
    },
    finalPool: {
      coverage: { numerator: "1", denominator: "1" },
      missing: { numerator: "0", denominator: "1" },
      rtp: { numerator: "96", denominator: "100" },
      hitRate: { numerator: "35", denominator: "100" },
      profitRate: { numerator: "15", denominator: "100" },
      breakEvenRate: { numerator: "5", denominator: "100" },
      partialReturnRate: { numerator: "15", denominator: "100" },
      zeroWinRate: { numerator: "65", denominator: "100" },
      tailOdds: [],
      payoutBands: [],
    },
    breakdown: {
      coverage: { numerator: "1", denominator: "1" },
      missing: { numerator: "0", denominator: "1" },
      creditedRtp: { numerator: "96", denominator: "100" },
      seeds: 100,
      grids: 95,
      patterns: 80,
      experiences: 40,
      unexaminedBudget: {
        probability: { numerator: "0", denominator: "1" },
        rtp: { numerator: "0", denominator: "1" },
        isComplete: true,
      },
      modeRtp: [
        {
          modePath: ["base"],
          rtp: { numerator: "60", denominator: "100" },
          shareOfRtp: { numerator: "60", denominator: "96" },
        },
      ],
      featurePerformance: [
        {
          modePath: ["base", "hold-spin"],
          entryProbability: { numerator: "1", denominator: "50" },
          oneIn: { numerator: "50", denominator: "1" },
          visitsPerRound: { numerator: "1", denominator: "50" },
          retriggersPerRound: { numerator: "0", denominator: "1" },
          resetsPerRound: { numerator: "3", denominator: "50" },
          rtp: { numerator: "36", denominator: "100" },
          avgWinPerEntry: { numerator: "18", denominator: "1" },
        },
      ],
      symbolRtp: [],
      ruleRtp: [],
      awards: [],
      tags: [],
    },
    verification: {
      eligibility: "verified",
      searchedSeeds: 1000,
      seedBudget: 1000,
      retainedSeeds: 100,
      unclassifiedAttempts: 0,
      retentionPolicy: "per-bucket",
      saturated: true,
      missingProbability: { numerator: "0", denominator: "1" },
      coveredBuckets: 10,
      totalBuckets: 10,
      shortfalls: [],
      seedShortfalls: [],
      blockingReasons: [],
      maximumReturn: {
        policy: { version: 1, kind: "capped-continuation" },
        atOrAboveLimit: 0,
        overLimit: 0,
        clipped: 0,
        excluded: 0,
        rawMaximum: null,
        creditedMaximum: "20000000",
      },
      hasPatternPins: false,
      hasDiversityFits: false,
      buckets: [],
    },
  };
}

const draftTarget: ParSheetTarget = {
  kind: "draft",
  draft: { version: 1 },
  title: "Orchard Lines",
  cap: "5000000000",
};

const runTarget: ParSheetTarget = {
  kind: "run",
  owner: "test",
  run: {
    id: "0123456789abcdef0123456789abcdef",
    inputDigest: "a".repeat(64),
    resultDigest: "b".repeat(64),
  },
  title: "Orchard Lines",
};

describe("par-sheet-client trust-boundary validation and integrity", () => {
  beforeEach(() => {
    authMocks.fetchAccount.mockResolvedValue({ username: "test" });
    authMocks.reportUnauthenticated.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document
      .querySelectorAll('iframe[data-par-sheet-print-frame="true"]')
      .forEach((node) => node.remove());
  });

  it("validates a complete v8 ParSheet payload and preserves absent Option fields", () => {
    const sheet = readParSheet(makeSampleParSheetPayload());
    expect(sheet.schemaVersion).toBe(1);
    expect(sheet.scope).toBe("verified-run");
    expect(sheet.modes).toHaveLength(2);
    expect(sheet.planned?.tailOdds[1]?.oneIn).toBeUndefined();
    expect(sheet.verification?.maximumReturn?.rawMaximum).toBeUndefined();
    expect(sheet.verification?.maximumReturn?.creditedMaximum).toBe("20000000");
  });

  it("rejects untrusted payloads with wrong schema version, bad enum, or invalid share", () => {
    const badVersion = { ...makeSampleParSheetPayload(), schemaVersion: 2 };
    expect(() => readParSheet(badVersion)).toThrow(ParSheetValidationError);

    const badScope = { ...makeSampleParSheetPayload(), scope: "unknown-scope" };
    expect(() => readParSheet(badScope)).toThrow(ParSheetValidationError);

    const payload = makeSampleParSheetPayload();
    (payload.finalPool as Record<string, unknown>).rtp = {
      numerator: "1",
      denominator: "0",
    };
    expect(() => readParSheet(payload)).toThrow(ParSheetValidationError);
  });

  it("fetches and verifies JSON PAR sheet ETag checksum", async () => {
    const bodyText = JSON.stringify(makeSampleParSheetPayload());
    const digest = await sha256Hex(bodyText);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(bodyText, {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          ETag: `"${digest}"`,
        },
      }),
    );

    const result = await fetchParSheet(
      runTarget,
      defaultParSheetOptions,
      new AbortController().signal,
    );
    expect(result.etag).toBe(digest);
    expect(result.sheet.metadata.title).toBe("Orchard Hold & Spin");
    expect(fetchSpy).toHaveBeenCalledWith(
      `/api/generation/jobs/${runTarget.run.id}/par-sheet`,
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("rejects download when ETag is missing or mismatched without clicking a link", async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click");
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("# PAR Sheet\n", {
          status: 200,
          headers: { "Content-Type": "text/markdown; charset=utf-8" },
        }),
      )
      .mockResolvedValueOnce(
        new Response("# PAR Sheet\n", {
          status: 200,
          headers: {
            "Content-Type": "text/markdown; charset=utf-8",
            ETag: `"${"0".repeat(64)}"`,
          },
        }),
      );

    await expect(
      downloadParSheetFile(
        draftTarget,
        "markdown",
        defaultParSheetOptions,
        new AbortController().signal,
      ),
    ).rejects.toThrow(ParSheetIntegrityError);

    await expect(
      downloadParSheetFile(
        draftTarget,
        "markdown",
        defaultParSheetOptions,
        new AbortController().signal,
      ),
    ).rejects.toThrow(ParSheetIntegrityError);

    expect(clickSpy).not.toHaveBeenCalled();
  });

  it("verifies SHA-256 ETag and triggers download with safe Content-Disposition filename", async () => {
    const csv = "section,key,value\n";
    const digest = await sha256Hex(csv);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          ETag: `"${digest}"`,
          "Content-Disposition":
            'attachment; filename="orchard-lines-par-sheet.csv"',
        },
      }),
    );
    const createUrlSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:par-sheet-csv");
    const revokeUrlSpy = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    const { filename, etag } = await downloadParSheetFile(
      draftTarget,
      "csv",
      defaultParSheetOptions,
      new AbortController().signal,
    );
    expect(filename).toBe("orchard-lines-par-sheet.csv");
    expect(etag).toBe(digest);
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeUrlSpy).not.toHaveBeenCalled();
  });

  it("copies verified Markdown via navigator.clipboard.writeText", async () => {
    const md = "# PAR Sheet: Orchard Lines\n";
    const digest = await sha256Hex(md);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(md, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          ETag: `"${digest}"`,
        },
      }),
    );
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const result = await copyParSheetMarkdown(
      draftTarget,
      defaultParSheetOptions,
      new AbortController().signal,
    );
    expect(result.etag).toBe(digest);
    expect(writeText).toHaveBeenCalledWith(md);
  });

  it("prints verified HTML via off-screen iframe after onload and cleans up on afterprint", async () => {
    const html = "<!doctype html><html><body><h1>PAR Sheet</h1></body></html>";
    const digest = await sha256Hex(html);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          ETag: `"${digest}"`,
        },
      }),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:par-sheet-html");
    const revokeSpy = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);

    const printSpy = vi.fn();
    const focusSpy = vi.fn();
    let afterPrintListener: (() => void) | undefined;
    const origAppend = document.body.appendChild.bind(document.body);
    let capturedIframe: HTMLIFrameElement | null = null;
    vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
      const appended = origAppend(node);
      if (node instanceof HTMLIFrameElement) {
        capturedIframe = node;
        Object.defineProperty(node, "contentWindow", {
          configurable: true,
          value: {
            focus: focusSpy,
            print: printSpy,
            addEventListener: (type: string, listener: () => void) => {
              if (type === "afterprint") afterPrintListener = listener;
            },
            removeEventListener: vi.fn(),
          },
        });
      }
      return appended;
    });

    const controller = new AbortController();
    const printPromise = printParSheetPdf(
      draftTarget,
      defaultParSheetOptions,
      controller.signal,
    );

    // Wait for fetch + iframe append before onload fires.
    await vi.waitFor(() => {
      expect(capturedIframe).not.toBeNull();
    });
    const iframe = capturedIframe!;
    expect(iframe.style.position).toBe("fixed");
    expect(iframe.style.width).toBe("0px");
    expect(iframe.style.height).toBe("0px");
    expect(iframe.style.opacity).toBe("0");
    expect(iframe.style.pointerEvents).toBe("none");
    expect(iframe.style.display).not.toBe("none");
    expect(iframe.hidden).toBe(false);
    expect(iframe.getAttribute("aria-hidden")).toBe("true");
    expect(iframe.hasAttribute("sandbox")).toBe(false);
    // print() must not be called before onload.
    expect(printSpy).not.toHaveBeenCalled();

    iframe.onload?.(new Event("load"));
    const result = await printPromise;
    expect(result.etag).toBe(digest);
    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(iframe.isConnected).toBe(true);

    // afterprint removes iframe and revokes blob URL once.
    afterPrintListener?.();
    expect(iframe.isConnected).toBe(false);
    expect(revokeSpy).toHaveBeenCalledWith("blob:par-sheet-html");
    expect(revokeSpy).toHaveBeenCalledTimes(1);
  });

  it("cleans up print iframe and revokes blob URL on fallback timeout and abort", async () => {
    vi.useFakeTimers();
    const html = "<!doctype html><html><body>PAR</body></html>";
    const digest = await sha256Hex(html);
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            ETag: `"${digest}"`,
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            ETag: `"${digest}"`,
          },
        }),
      );
    vi.spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:timeout-test")
      .mockReturnValueOnce("blob:abort-test");
    const revokeSpy = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);

    const origAppend = document.body.appendChild.bind(document.body);
    let lastIframe: HTMLIFrameElement | null = null;
    vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
      const appended = origAppend(node);
      if (node instanceof HTMLIFrameElement) {
        lastIframe = node;
        Object.defineProperty(node, "contentWindow", {
          configurable: true,
          value: {
            focus: vi.fn(),
            print: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          },
        });
      }
      return appended;
    });

    // 1. Fallback timeout cleanup
    const p1 = printParSheetPdf(
      draftTarget,
      defaultParSheetOptions,
      new AbortController().signal,
      { cleanupDelayMs: 500 },
    );
    await vi.waitFor(() => expect(lastIframe).not.toBeNull());
    const iframe1 = lastIframe!;
    iframe1.onload?.(new Event("load"));
    await p1;
    expect(iframe1.isConnected).toBe(true);
    vi.advanceTimersByTime(500);
    expect(iframe1.isConnected).toBe(false);
    expect(revokeSpy).toHaveBeenCalledWith("blob:timeout-test");

    // 2. Abort before onload cleans up immediately
    lastIframe = null;
    const controller = new AbortController();
    const p2 = printParSheetPdf(
      draftTarget,
      defaultParSheetOptions,
      controller.signal,
    );
    await vi.waitFor(() => expect(lastIframe).not.toBeNull());
    const iframe2 = lastIframe!;
    controller.abort();
    await expect(p2).rejects.toThrow(/aborted/u);
    expect(iframe2.isConnected).toBe(false);
    expect(revokeSpy).toHaveBeenCalledWith("blob:abort-test");
  });

  it("guards iframe.onload against duplicate load events and times out stalled iframe loads", async () => {
    vi.useFakeTimers();
    const html = "<!doctype html><html><body>PAR</body></html>";
    const digest = await sha256Hex(html);
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            ETag: `"${digest}"`,
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            ETag: `"${digest}"`,
          },
        }),
      );
    vi.spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:dup-load")
      .mockReturnValueOnce("blob:stalled-load");
    const revokeSpy = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);

    const printSpy = vi.fn();
    const origAppend = document.body.appendChild.bind(document.body);
    let lastIframe: HTMLIFrameElement | null = null;
    vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
      const appended = origAppend(node);
      if (node instanceof HTMLIFrameElement) {
        lastIframe = node;
        Object.defineProperty(node, "contentWindow", {
          configurable: true,
          value: {
            focus: vi.fn(),
            print: printSpy,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          },
        });
      }
      return appended;
    });

    // (a) Duplicate load event only invokes print() once and clears onload/onerror.
    const p1 = printParSheetPdf(
      draftTarget,
      defaultParSheetOptions,
      new AbortController().signal,
      { cleanupDelayMs: 500, loadTimeoutMs: 1_000 },
    );
    await vi.waitFor(() => expect(lastIframe).not.toBeNull());
    const iframe1 = lastIframe!;
    const savedOnload = iframe1.onload;
    expect(savedOnload).not.toBeNull();
    savedOnload?.call(iframe1, new Event("load"));
    expect(iframe1.onload).toBeNull();
    expect(iframe1.onerror).toBeNull();
    savedOnload?.call(iframe1, new Event("load"));
    await p1;
    expect(printSpy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(500);
    expect(iframe1.isConnected).toBe(false);
    expect(revokeSpy).toHaveBeenCalledWith("blob:dup-load");

    // (b) Stalled iframe load rejects and cleans up after loadTimeoutMs.
    lastIframe = null;
    const p2 = printParSheetPdf(
      draftTarget,
      defaultParSheetOptions,
      new AbortController().signal,
      { loadTimeoutMs: 250 },
    );
    const p2Handled = p2.catch((error: unknown) => error);
    await vi.waitFor(() => expect(lastIframe).not.toBeNull());
    const iframe2 = lastIframe!;
    expect(iframe2.isConnected).toBe(true);
    vi.advanceTimersByTime(250);
    const err = await p2Handled;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/Timed out loading PAR sheet/u);
    expect(iframe2.isConnected).toBe(false);
    expect(revokeSpy).toHaveBeenCalledWith("blob:stalled-load");
  });

  describe("visual kit", () => {
    const logoId = "1".repeat(64);
    const artId = "2".repeat(64);
    const makeVisuals = () => ({
      themeKit: {
        presetId: "emerald-velvet",
        palette: {
          cabinetBg: "#0c1a16",
          cabinetBorder: "#21473b",
          reelBg: "#07120f",
          cellBg: "#10241e",
          cellBorder: "#1d3d33",
          accentColor: "#3dd6a3",
          winGlowColor: "#f7d06b",
          featureAccentColor: "#72e0d1",
        },
        symbolFrame: "rounded",
        badgeStyle: "glass",
        defaultArtworkFit: "contain",
      },
      logoAssetId: logoId,
      symbols: [
        {
          id: "cherry",
          name: "Cherry",
          color: "#f45b79",
          icon: "C",
          assetId: artId,
          fit: "cover",
        },
        { id: "bell", name: "Bell" },
      ],
      assets: {
        [logoId]: {
          mimeType: "image/svg+xml",
          width: 96,
          height: 32,
          bytes: 3,
          dataBase64: "QUJD",
        },
        [artId]: {
          mimeType: "image/png",
          width: 64,
          height: 64,
          bytes: 4,
          dataBase64: "QUJDRA==",
        },
      } as Record<string, unknown>,
    });
    const withVisuals = (visuals: unknown) => ({
      ...makeSampleParSheetPayload(),
      options: {
        includeReelStrips: false,
        includePayoutLedger: false,
        includeVisualKit: true,
      },
      visuals,
    });

    it("treats an omitted option as off and reads the included visuals", () => {
      const plain = readParSheet(makeSampleParSheetPayload());
      expect(plain.options.includeVisualKit).toBe(false);
      expect(plain).not.toHaveProperty("visuals");

      const sheet = readParSheet(withVisuals(makeVisuals()));
      expect(sheet.options.includeVisualKit).toBe(true);
      expect(sheet.visuals).toEqual(makeVisuals());
    });

    it.each<[string, (visuals: ReturnType<typeof makeVisuals>) => unknown]>([
      ["a non-object", () => "kit"],
      ["an unknown field", (v) => ({ ...v, html: "<svg/>" })],
      [
        "a palette color that is not hex",
        (v) => ({
          ...v,
          themeKit: {
            ...v.themeKit,
            palette: { ...v.themeKit.palette, reelBg: "url(//x)" },
          },
        }),
      ],
      [
        "a symbol color that is not hex",
        (v) => ({ ...v, symbols: [{ id: "a", name: "A", color: "red" }] }),
      ],
      [
        "a duplicate symbol",
        (v) => ({ ...v, symbols: [...v.symbols, { id: "bell", name: "B" }] }),
      ],
      ["a missing logo asset", (v) => ({ ...v, logoAssetId: "3".repeat(64) })],
      [
        "an unreferenced asset",
        (v) => ({
          ...v,
          assets: { ...v.assets, ["4".repeat(64)]: v.assets[logoId] },
        }),
      ],
      [
        "an asset key that is not a digest",
        (v) => ({ ...v, assets: { ...v.assets, logo: v.assets[logoId] } }),
      ],
      ...(
        [
          ["an unsupported format", { mimeType: "text/html" }],
          [
            "base64 that leaves the data URI",
            { dataBase64: 'QUJD" onerror="' },
          ],
          ["a byte count that does not match", { bytes: 5 }],
          ["an oversized dimension", { width: 4096 }],
        ] as const
      ).map(
        ([label, fields]) =>
          [
            label,
            (v: ReturnType<typeof makeVisuals>) => ({
              ...v,
              assets: {
                ...v.assets,
                [logoId]: { ...(v.assets[logoId] as object), ...fields },
              },
            }),
          ] as [string, (visuals: ReturnType<typeof makeVisuals>) => unknown],
      ),
    ])("rejects visuals with %s", (_label, change) => {
      expect(() => readParSheet(withVisuals(change(makeVisuals())))).toThrow(
        ParSheetValidationError,
      );
    });

    it("sends the unsaved visual draft and saved game only when visuals are requested", async () => {
      const bodies: Record<string, unknown>[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
        bodies.push(
          JSON.parse(init?.body as string) as Record<string, unknown>,
        );
        return Promise.resolve(new Response("{}", { status: 500 }));
      });
      const request = async (
        target: ParSheetTarget,
        includeVisualKit: boolean,
      ) => {
        await fetchParSheet(
          target,
          { ...defaultParSheetOptions, includeVisualKit },
          new AbortController().signal,
        ).catch(() => undefined);
        return bodies.at(-1);
      };
      const draft = decodeLinesDraft(orchardLines);
      const visualDraft = visualDraftForParSheet(
        withThemeKit(draft, {
          ...themePresets["neon-arcade"],
          logoAssetId: logoId,
        }),
      );
      expect(Object.keys(visualDraft).sort()).toEqual(["symbols", "themeKit"]);
      expect(visualDraft.symbols[0]).toEqual({
        id: draft.symbols[0]?.id,
        name: draft.symbols[0]?.name,
        color: draft.symbols[0]?.color,
        icon: draft.symbols[0]?.icon,
      });

      const target = { ...draftTarget, gameId: "game-1", visualDraft };
      const off = await request(target, false);
      expect(off).toMatchObject({ includeVisualKit: false });
      expect(off).not.toHaveProperty("gameId");
      expect(off).not.toHaveProperty("visualDraft");
      expect(await request(target, true)).toMatchObject({
        includeVisualKit: true,
        gameId: "game-1",
        visualDraft: {
          themeKit: { presetId: "neon-arcade", logoAssetId: logoId },
        },
      });

      const run = await request(runTarget, true);
      expect(run).toMatchObject({ includeVisualKit: true });
      expect(run).not.toHaveProperty("gameId");
      expect(run).not.toHaveProperty("visualDraft");
    });
  });

  it("maps 422 par_sheet_too_large to clear actionable inline messaging", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: "par_sheet_too_large",
            message: "Server limit exceeded.",
          },
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      ),
    );
    let caught: unknown;
    try {
      await fetchParSheet(
        draftTarget,
        {
          includeReelStrips: true,
          includePayoutLedger: true,
          includeVisualKit: true,
        },
        new AbortController().signal,
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ParSheetRequestError);
    expect((caught as ParSheetRequestError).code).toBe("par_sheet_too_large");
    expect(parSheetMessage(caught)).toMatch(
      /8 MiB.*Full reel strips.*Exact payout ledger/u,
    );
  });

  it("serializes a valid LinesDraft with cap and formats optional values with em-dash", () => {
    const draft = decodeLinesDraft(orchardLines);
    const serialized = serializeDraftForParSheet(draft);
    expect(serialized.ok).toBe(true);
    if (serialized.ok) {
      expect(typeof serialized.draft).toBe("object");
      expect(serialized.draft).not.toBeNull();
      expect(serialized.cap).toBe(draft.targets.cap.toString());
    }
    expect(formatParPercent(undefined)).toBe(PAR_SHEET_ABSENT);
    expect(formatParDecimal(undefined)).toBe(PAR_SHEET_ABSENT);
    expect(formatParOneIn(undefined)).toBe(PAR_SHEET_ABSENT);
    expect(formatParWagerMultiple(undefined)).toBe(PAR_SHEET_ABSENT);
    expect(formatParPercent({ numerator: "96", denominator: "100" })).toBe(
      "96.00%",
    );
    expect(formatParWagerMultiple("1500000")).toBe("1.5×");
    expect(formatParOneIn({ numerator: "4", denominator: "3" })).toBe(
      "1 in 1.33",
    );
    // Huge rational numerator/denominator (> 2^1024) scales safely without NaN/Infinity.
    const huge = (1n << 1200n).toString();
    expect(formatParPercent({ numerator: huge, denominator: huge })).toBe(
      "100.00%",
    );
  });

  it("validates optional alternate-wager metadata fields and alternate-wager capability", () => {
    const basePayload = makeSampleParSheetPayload();
    const baseMetadata = basePayload.metadata as Record<string, unknown>;
    const baseCaps = baseMetadata.requiredEventCapabilities as string[];
    const altPayload = {
      ...basePayload,
      metadata: {
        ...baseMetadata,
        requiredEventCapabilities: [...baseCaps, "alternate-wager"],
        wager: "100000000",
        wagerMultiple: "100×",
        wagerMode: {
          kind: "buy-bonus",
          id: "buy-free-spins",
          cost: "100000000",
          featureModeId: "free-spins",
        },
      },
    };
    const sheet = readParSheet(altPayload);
    expect(sheet.metadata.wager).toBe("100000000");
    expect(sheet.metadata.wagerMultiple).toBe("100×");
    expect(sheet.metadata.wagerMode).toEqual({
      kind: "buy-bonus",
      id: "buy-free-spins",
      cost: "100000000",
      featureModeId: "free-spins",
    });
    expect(sheet.metadata.requiredEventCapabilities).toContain(
      "alternate-wager",
    );

    const invalidWagerMode = {
      ...altPayload,
      metadata: {
        ...altPayload.metadata,
        wagerMode: { kind: "buy-bonus", id: "bad", cost: "500000" },
      },
    };
    expect(() => readParSheet(invalidWagerMode)).toThrow(
      ParSheetValidationError,
    );
  });
});
