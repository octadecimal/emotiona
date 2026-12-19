import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PoolSampler,
  PoolSamplerError,
  USTAR_BLOCK_SIZE,
  WAGER_UNITS,
  computePlanHash,
  computePoolStats,
  computeRunHash,
  encodeCanonicalJsonLine,
  encodeUtf8,
  sha256Hex,
  verifyArchive,
  type ArchiveFileEntry,
  type FrozenAllocation,
  type GenerationSettings,
  type JsonObject,
  type VerifiedRunArchive,
} from "@emotiona/consumer";
import { MAX_VERIFY_ARCHIVE_BYTES } from "./format";
import { ArchiveFilesPanel } from "./inspector-tabs";
import { OfflinePlaytest } from "./offline-playtest";
import { BUNDLED_SAMPLES } from "./samples";
import { VerifierApp } from "./verifier-app";

interface TarPart {
  path: string;
  body: Uint8Array;
}

function unpackTar(archive: Uint8Array): TarPart[] {
  const parts: TarPart[] = [];
  let offset = 0;
  const decoder = new TextDecoder("utf-8");
  while (offset + USTAR_BLOCK_SIZE <= archive.length) {
    const header = archive.subarray(offset, offset + USTAR_BLOCK_SIZE);
    if (header.every((b) => b === 0)) break;
    const nulIdx = header.indexOf(0);
    const path = decoder.decode(
      header.subarray(0, nulIdx === -1 ? 100 : nulIdx),
    );
    const sizeText = decoder.decode(header.subarray(124, 135));
    const size = Number.parseInt(sizeText, 8);
    const bodyStart = offset + USTAR_BLOCK_SIZE;
    const body = new Uint8Array(archive.subarray(bodyStart, bodyStart + size));
    parts.push({ path, body });
    const padded = Math.ceil(size / USTAR_BLOCK_SIZE) * USTAR_BLOCK_SIZE;
    offset = bodyStart + padded;
  }
  return parts;
}

function packTar(parts: readonly TarPart[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (const part of parts) {
    const header = new Uint8Array(USTAR_BLOCK_SIZE);
    header.set(encodeUtf8(part.path).subarray(0, 100), 0);
    header.set(encodeUtf8("0000644\0"), 100);
    header.set(encodeUtf8("0000000\0"), 108);
    header.set(encodeUtf8("0000000\0"), 116);
    header.set(
      encodeUtf8(`${part.body.length.toString(8).padStart(11, "0")}\0`),
      124,
    );
    header.set(encodeUtf8("00000000000\0"), 136);
    header[156] = 0x30;
    header.set(encodeUtf8("ustar\0"), 257);
    header.set(encodeUtf8("00"), 263);
    header.fill(0x20, 148, 156);
    let sum = 0;
    for (let i = 0; i < USTAR_BLOCK_SIZE; i += 1) {
      sum += i >= 148 && i < 156 ? 0x20 : header[i]!;
    }
    header.set(encodeUtf8(`${sum.toString(8).padStart(6, "0")}\0 `), 148);
    chunks.push(header, part.body);
    const padLen =
      (USTAR_BLOCK_SIZE - (part.body.length % USTAR_BLOCK_SIZE)) %
      USTAR_BLOCK_SIZE;
    if (padLen > 0) chunks.push(new Uint8Array(padLen));
  }
  chunks.push(new Uint8Array(2 * USTAR_BLOCK_SIZE));
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function buildValidDevelopmentTar(baseBytes: Uint8Array): Uint8Array {
  const verified = verifyArchive(baseBytes);
  if (!verified.ok || verified.archive.kind !== "run-package") {
    throw new Error("Expected valid v2 sample archive");
  }
  const parts = unpackTar(baseBytes);
  const decoder = new TextDecoder("utf-8");
  const manifest = JSON.parse(decoder.decode(parts[0]!.body)) as Record<
    string,
    unknown
  >;
  const targets = JSON.parse(decoder.decode(parts[2]!.body)) as {
    allocation: {
      exacts: Array<{
        payout: string;
        minima: {
          distinctSeeds: number;
          grids: number;
          patterns: number;
          experiences: number;
        };
      }>;
    };
    checkpoint: { runHash: string };
  };
  const firstExact = targets.allocation.exacts[0]!;
  const actualCount = verified.archive.pool.filter(
    (row) => row.payout.toString() === firstExact.payout,
  ).length;
  const requiredCount = actualCount + 4;
  firstExact.minima.distinctSeeds = requiredCount;

  const updatedAllocation: FrozenAllocation = {
    ...verified.archive.allocation,
    exacts: verified.archive.allocation.exacts.map((exact, idx) =>
      idx === 0
        ? {
            ...exact,
            minima: {
              ...exact.minima,
              distinctSeeds: requiredCount,
            },
          }
        : exact,
    ),
  };
  const updatedSettings: GenerationSettings = verified.archive.settings;
  const newPlanHash = computePlanHash(updatedAllocation);
  const newRunHash = computeRunHash(newPlanHash, updatedSettings);

  targets.checkpoint.runHash = newRunHash;
  manifest["kind"] = "development";
  manifest["planHash"] = newPlanHash;
  manifest["runHash"] = newRunHash;
  manifest["seedShortfalls"] = [
    {
      scope: "exact",
      lower: firstExact.payout,
      upper: firstExact.payout,
      required: String(requiredCount),
      actual: String(actualCount),
    },
  ];
  parts[2]!.body = encodeCanonicalJsonLine(targets);

  const files = manifest["files"] as Array<Record<string, unknown>>;
  for (let i = 1; i < parts.length; i += 1) {
    const fileEntry = files[i - 1];
    if (fileEntry !== undefined) {
      fileEntry["bytes"] = String(parts[i]!.body.length);
      fileEntry["sha256"] = sha256Hex(parts[i]!.body);
    }
  }
  parts[0]!.body = encodeCanonicalJsonLine(manifest as JsonObject);
  const repacked = packTar(parts);

  // Sanity check that our synthetic development archive genuinely passes verification.
  const check = verifyArchive(repacked);
  if (!check.ok || check.archive.kind !== "run-package") {
    throw new Error(
      `Synthetic development archive failed: ${check.ok ? "wrong kind" : check.error.message}`,
    );
  }
  return repacked;
}

function makeTarFile(bytes: Uint8Array, name: string): File {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const file = new File([copy], name, { type: "application/x-tar" });
  Object.defineProperty(file, "arrayBuffer", {
    value: () => Promise.resolve(copy.buffer),
  });
  return file;
}

describe("Offline Archive Verifier (/verify)", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn(() => {
      throw new Error("Unexpected network fetch during offline verification");
    });
    vi.stubGlobal("fetch", fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads both bundled sample archives (v2 and v8) with zero network requests and renders full scorecard", async () => {
    const user = userEvent.setup();
    render(<VerifierApp />);

    expect(
      screen.getByText("100% offline — processed locally in your browser"),
    ).toBeVisible();

    await user.click(
      screen.getByRole("button", { name: /Classic Lines \(v2\)/i }),
    );

    expect(screen.getByText("Verified Archive")).toBeVisible();
    const stages = screen.getByLabelText("Verification stages");
    expect(within(stages).getByText("USTAR Container")).toBeVisible();
    expect(within(stages).getByText("SHA-256 Digests")).toBeVisible();
    expect(within(stages).getByText("Canonical JSON")).toBeVisible();
    expect(within(stages).getByText("Cryptographic Identities")).toBeVisible();
    expect(within(stages).getByText("Exact Rational Math")).toBeVisible();
    expect(within(stages).getByText("Event Ledger")).toBeVisible();
    expect(screen.getByText("mathHash")).toBeVisible();
    expect(screen.getByText("planHash")).toBeVisible();
    expect(screen.getByText("runHash")).toBeVisible();
    expect(screen.getByText("Offline Verification Boundary")).toBeVisible();

    await user.click(
      screen.getByRole("button", { name: /Composed Features \(v8\)/i }),
    );

    expect(screen.getByText("Verified Archive")).toBeVisible();
    expect(screen.getByText("feature-transitions")).toBeVisible();
    expect(screen.getByText("locked-coins")).toBeVisible();
    expect(screen.getByText("per-bucket")).toBeVisible();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("handles valid, development, and tampered .tar file uploads and disables workspace tabs on failure", async () => {
    const v2Bytes = BUNDLED_SAMPLES[0]!.getBytes();
    const devBytes = buildValidDevelopmentTar(v2Bytes);
    const tamperedBytes = new Uint8Array(v2Bytes);
    tamperedBytes[512 + 20] = (tamperedBytes[512 + 20]! ^ 0xff) & 0xff;

    render(<VerifierApp />);
    const input = screen.getByLabelText("Choose an Emotiona .tar archive");

    // 1. Valid archive upload
    fireEvent.change(input, {
      target: { files: [makeTarFile(v2Bytes, "valid-v2.tar")] },
    });
    expect(await screen.findByText("Verified Archive")).toBeVisible();
    expect(screen.getByRole("tab", { name: "Offline Playtest" })).toBeEnabled();
    expect(screen.getByRole("tab", { name: "Round Replay" })).toBeEnabled();

    // 2. Development archive upload with disclosed seedShortfalls
    fireEvent.change(input, {
      target: { files: [makeTarFile(devBytes, "dev-shortfall.tar")] },
    });
    expect(
      await screen.findByText("Development Archive — Shortfalls Disclosed"),
    ).toBeVisible();
    expect(screen.getByText("Seed Shortfalls")).toBeVisible();
    expect(screen.getByRole("tab", { name: "Offline Playtest" })).toBeEnabled();

    // 3. Tampered archive upload -> structured failure diagnostics + disabled tabs
    fireEvent.change(input, {
      target: { files: [makeTarFile(tamperedBytes, "tampered.tar")] },
    });
    expect(await screen.findByText("Verification Failed")).toBeVisible();
    expect(screen.getByRole("tab", { name: "Overview & Pool" })).toBeDisabled();
    expect(
      screen.getByRole("tab", { name: "Offline Playtest" }),
    ).toBeDisabled();
    expect(screen.getByRole("tab", { name: "Round Replay" })).toBeDisabled();
    expect(screen.getByRole("tab", { name: "Archive Files" })).toBeDisabled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("runs deterministic and auto-100 Offline Playtest spins and jumps directly to Round Replay", async () => {
    const user = userEvent.setup();
    render(<VerifierApp />);

    await user.click(
      screen.getByRole("button", { name: /Composed Features \(v8\)/i }),
    );
    await user.click(screen.getByRole("tab", { name: "Offline Playtest" }));

    // Enable deterministic seed and spin 3 times
    const seedToggle = screen.getByLabelText("Deterministic seed");
    await user.click(seedToggle);
    const seedInput = screen.getByLabelText("Deterministic seed value");
    await user.clear(seedInput);
    await user.type(seedInput, "determinism-check");

    const spinButton = screen.getByRole("button", { name: "Spin (1.00×)" });
    await user.click(spinButton);
    await user.click(spinButton);
    await user.click(spinButton);

    const firstHeading = screen.getByRole("heading", {
      level: 3,
      name: /^Spin #3/u,
    }).textContent;
    const metricsRegion = screen.getByLabelText("Playtest session metrics");
    const firstBankroll =
      within(metricsRegion).getAllByText(/×$/u)[0]?.textContent;

    // Reset and replay the exact same 3 spins under the same deterministic seed
    await user.click(screen.getByRole("button", { name: "Reset session" }));
    await user.click(spinButton);
    await user.click(spinButton);
    await user.click(spinButton);

    expect(
      screen.getByRole("heading", { level: 3, name: /^Spin #3/u }).textContent,
    ).toBe(firstHeading);
    expect(within(metricsRegion).getAllByText(/×$/u)[0]?.textContent).toBe(
      firstBankroll,
    );

    // Run Auto 100 spins -> total spins becomes 103
    await user.click(screen.getByRole("button", { name: "Auto 100 spins" }));
    expect(within(metricsRegion).getByText("103")).toBeVisible();

    // Jump straight into Round Replay
    await user.click(
      screen.getByRole("button", { name: "Inspect in Replay →" }),
    );
    expect(screen.getByRole("tab", { name: "Round Replay" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByLabelText("Event timeline scrubber")).toBeVisible();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("steps and scrubs through Round Replay events and inspects paginated Archive Files", async () => {
    const user = userEvent.setup();
    render(<VerifierApp />);

    await user.click(
      screen.getByRole("button", { name: /Composed Features \(v8\)/i }),
    );

    // Round Replay stepping + scrubbing + speed toggle
    await user.click(screen.getByRole("tab", { name: "Round Replay" }));
    const scrubber = screen.getByLabelText<HTMLInputElement>(
      "Event timeline scrubber",
    );
    expect(scrubber.value).toBe("0");

    await user.click(screen.getByRole("button", { name: "Step Forward" }));
    expect(scrubber.value).toBe("1");

    await user.click(screen.getByRole("button", { name: "Step Back" }));
    expect(scrubber.value).toBe("0");

    const maxFrame = Number(scrubber.max);
    expect(maxFrame).toBeGreaterThan(1);
    fireEvent.change(scrubber, { target: { value: String(maxFrame) } });
    expect(scrubber.value).toBe(String(maxFrame));

    await user.click(screen.getByRole("button", { name: "2×" }));
    expect(screen.getByRole("button", { name: "2×" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(screen.getByRole("button", { name: "Restart" }));
    expect(scrubber.value).toBe("0");

    // Archive Files tab inspection
    await user.click(screen.getByRole("tab", { name: "Archive Files" }));
    const filesList = screen.getByLabelText("Verified archive files");
    expect(within(filesList).getByText("manifest.json")).toBeVisible();
    expect(within(filesList).getByText("pool.ndjson")).toBeVisible();
    expect(within(filesList).getByText("events.ndjson")).toBeVisible();

    await user.click(within(filesList).getByText("pool.ndjson"));
    expect(screen.getByText(/Records 1–/u)).toBeVisible();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("preserves Offline Playtest session state across Inspect in Replay and returning to Playtest", async () => {
    const user = userEvent.setup();
    render(<VerifierApp />);

    await user.click(
      screen.getByRole("button", { name: /Composed Features \(v8\)/i }),
    );
    await user.click(screen.getByRole("tab", { name: "Offline Playtest" }));

    await user.click(screen.getByLabelText("Deterministic seed"));
    const seedInput = screen.getByLabelText("Deterministic seed value");
    await user.clear(seedInput);
    await user.type(seedInput, "preserve-state-seed");

    const spinButton = screen.getByRole("button", { name: "Spin (1.00×)" });
    await user.click(spinButton);
    await user.click(spinButton);

    const metricsRegion = screen.getByLabelText("Playtest session metrics");
    const bankrollBefore =
      within(metricsRegion).getAllByText(/×$/u)[0]?.textContent;
    expect(within(metricsRegion).getByText("2")).toBeVisible();
    expect(screen.getByText("draw #2")).toBeVisible();

    // Jump into Round Replay and then switch back to Offline Playtest
    await user.click(
      screen.getByRole("button", { name: "Inspect in Replay →" }),
    );
    expect(screen.getByRole("tab", { name: "Round Replay" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await user.click(screen.getByRole("tab", { name: "Offline Playtest" }));
    const metricsAfter = screen.getByLabelText("Playtest session metrics");
    expect(within(metricsAfter).getAllByText(/×$/u)[0]?.textContent).toBe(
      bankrollBefore,
    );
    expect(within(metricsAfter).getByText("2")).toBeVisible();
    expect(screen.getByText("draw #2")).toBeVisible();
  });

  it("paginates .ndjson by byte slices without decoding the entire buffer and renders 0 records for empty NDJSON", async () => {
    const user = userEvent.setup();
    const lines = Array.from(
      { length: 60 },
      (_, idx) => `{"index":${idx + 1}}`,
    );
    const largeBytes = encodeUtf8(`${lines.join("\n")}\n`);
    const emptyBytes = new Uint8Array(0);
    const files: readonly ArchiveFileEntry[] = [
      {
        path: "events.ndjson",
        bytes: largeBytes.byteLength,
        sha256: sha256Hex(largeBytes),
        rawBytes: largeBytes,
      },
      {
        path: "empty.ndjson",
        bytes: 0,
        sha256: sha256Hex(emptyBytes),
        rawBytes: emptyBytes,
      },
    ];

    const decodeSpy = vi.spyOn(TextDecoder.prototype, "decode");
    try {
      render(<ArchiveFilesPanel files={files} />);

      expect(screen.getByText("Records 1–25 of 60")).toBeVisible();
      expect(screen.getByText(/1: \{"index":1\}/u)).toBeVisible();
      expect(screen.getByText(/25: \{"index":25\}/u)).toBeVisible();
      expect(screen.queryByText(/26: \{"index":26\}/u)).toBeNull();

      // Verify no decode call received the full NDJSON buffer.
      const decodedByteLengths = decodeSpy.mock.calls.map(([input]) =>
        input instanceof Uint8Array ? input.byteLength : -1,
      );
      expect(decodedByteLengths.length).toBeGreaterThan(0);
      expect(
        decodedByteLengths.every((len) => len < largeBytes.byteLength),
      ).toBe(true);

      await user.click(screen.getByRole("button", { name: "Next" }));
      expect(screen.getByText("Records 26–50 of 60")).toBeVisible();
      expect(screen.getByText(/26: \{"index":26\}/u)).toBeVisible();

      await user.click(
        within(screen.getByLabelText("Verified archive files")).getByText(
          "empty.ndjson",
        ),
      );
      expect(screen.getByText("0 records")).toBeVisible();
      expect(screen.queryByText(/Records 1–0/u)).toBeNull();
    } finally {
      decodeSpy.mockRestore();
    }
  });

  it("renders inline role=alert when PoolSampler construction or sampling throws PoolSamplerError", async () => {
    const user = userEvent.setup();
    const v2Bytes = BUNDLED_SAMPLES[0]!.getBytes();
    const verified = verifyArchive(v2Bytes);
    if (!verified.ok || verified.archive.kind !== "run-package") {
      throw new Error("Expected verified v2 sample archive");
    }
    const stats = computePoolStats(verified.archive);

    // 1. Construction error (empty pool) -> inline role="alert"
    const emptyPoolArchive: VerifiedRunArchive = {
      ...verified.archive,
      pool: [],
      rounds: [],
    };
    const { unmount } = render(
      <OfflinePlaytest
        archive={emptyPoolArchive}
        stats={stats}
        onInspectRound={vi.fn()}
      />,
    );
    const constructAlert = screen.getByRole("alert");
    expect(constructAlert).toHaveTextContent(
      /Cannot construct PoolSampler for empty pool/u,
    );
    unmount();

    // 2. Runtime sampling error -> inline role="alert" without crashing
    const sampleSpy = vi
      .spyOn(PoolSampler.prototype, "sampleRandom")
      .mockImplementationOnce(() => {
        throw new PoolSamplerError("Sampling rejection limit exceeded");
      });
    try {
      render(
        <OfflinePlaytest
          archive={verified.archive}
          stats={stats}
          onInspectRound={vi.fn()}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Spin (1.00×)" }));
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Sampling rejection limit exceeded/u,
      );
    } finally {
      sampleSpy.mockRestore();
    }
  });

  it("formats huge BigInt observed RTP and empty-state max payout without IEEE-754 precision loss", async () => {
    const user = userEvent.setup();
    const v2Bytes = BUNDLED_SAMPLES[0]!.getBytes();
    const verified = verifyArchive(v2Bytes);
    if (!verified.ok || verified.archive.kind !== "run-package") {
      throw new Error("Expected verified v2 sample archive");
    }
    const archive = verified.archive;
    const baseStats = computePoolStats(archive);
    const hugePayout = 10_000_000_000_000_001n * WAGER_UNITS;
    const hugeStats = { ...baseStats, maxPayout: hugePayout };

    const sampleSpy = vi
      .spyOn(PoolSampler.prototype, "sampleRandom")
      .mockImplementationOnce(() => ({
        poolIndex: 0,
        round: archive.rounds[0]!,
        probability: { numerator: 1n, denominator: 1n },
        payout: hugePayout,
        ordinal: archive.pool[0]!.ordinal,
        roundId: undefined,
        draw: 0n,
        drawAttempts: 1,
      }));
    try {
      render(
        <OfflinePlaytest
          archive={archive}
          stats={hugeStats}
          onInspectRound={vi.fn()}
        />,
      );

      // Empty-state theoretical max uses exact formatWagerMultiplier (no Number precision loss)
      expect(screen.getByText(/10000000000000001\.00×/u)).toBeVisible();

      // After 1 spin returning hugePayout on 1 wager, observed RTP preserves all significant digits
      await user.click(screen.getByRole("button", { name: "Spin (1.00×)" }));
      expect(screen.getByText("1000000000000000100.00%")).toBeVisible();
    } finally {
      sampleSpy.mockRestore();
    }
  });

  it("scales OfflinePlaytest starting virtual bankroll to 100× archive wager on AlternateWager archives", async () => {
    const user = userEvent.setup();
    const v2Bytes = BUNDLED_SAMPLES[0]!.getBytes();
    const verified = verifyArchive(v2Bytes);
    if (!verified.ok || verified.archive.kind !== "run-package") {
      throw new Error("Expected verified v2 sample archive");
    }
    const altWager = 1_250_000n;
    const altArchive: VerifiedRunArchive = {
      ...verified.archive,
      wager: altWager,
      wagerMode: { kind: "ante-bet", id: "ante-bet", cost: altWager },
    };
    const altStats = computePoolStats(altArchive);

    const sampleSpy = vi
      .spyOn(PoolSampler.prototype, "sampleRandom")
      .mockImplementationOnce(() => ({
        poolIndex: 0,
        round: altArchive.rounds[0]!,
        probability: { numerator: 1n, denominator: 1n },
        payout: 0n,
        ordinal: altArchive.pool[0]!.ordinal,
        roundId: undefined,
        draw: 0n,
        drawAttempts: 1,
      }));
    try {
      render(
        <OfflinePlaytest
          archive={altArchive}
          stats={altStats}
          onInspectRound={vi.fn()}
        />,
      );

      const metrics = screen.getByLabelText("Playtest session metrics");
      expect(within(metrics).getByText("125.00×")).toBeVisible();
      expect(within(metrics).getByText("Net +0.00×")).toBeVisible();

      await user.click(screen.getByRole("button", { name: "Spin (1.25×)" }));
      expect(within(metrics).getByText("123.75×")).toBeVisible();
      expect(within(metrics).getByText("Net -1.25×")).toBeVisible();

      await user.click(screen.getByRole("button", { name: "Reset session" }));
      expect(within(metrics).getByText("125.00×")).toBeVisible();
      expect(within(metrics).getByText("Net +0.00×")).toBeVisible();
    } finally {
      sampleSpy.mockRestore();
    }
  });

  it("displays the real size of oversized rejected files and ignores stale async file.arrayBuffer() completions", async () => {
    const user = userEvent.setup();
    render(<VerifierApp />);
    const input = screen.getByLabelText("Choose an Emotiona .tar archive");

    // 1. Oversized file displays real size (151.00 MiB) instead of 0 B
    const oversizedBytes = MAX_VERIFY_ARCHIVE_BYTES + 1024 * 1024;
    const oversizedFile = new File(["x"], "huge-export.tar", {
      type: "application/x-tar",
    });
    Object.defineProperty(oversizedFile, "size", { value: oversizedBytes });
    fireEvent.change(input, { target: { files: [oversizedFile] } });

    const scorecard = screen.getByLabelText("Verification scorecard");
    expect(within(scorecard).getByText("Verification Failed")).toBeVisible();
    expect(within(scorecard).getByText("151.00 MiB")).toBeVisible();
    expect(within(scorecard).queryByText("0 B")).toBeNull();

    // 2. Stale slow file.arrayBuffer() resolution after loading a bundled sample is ignored
    let resolveSlowRead: ((buffer: ArrayBuffer) => void) | undefined;
    const v2Bytes = BUNDLED_SAMPLES[0]!.getBytes();
    const slowFile = new File([new Uint8Array(16)], "stale-slow.tar", {
      type: "application/x-tar",
    });
    Object.defineProperty(slowFile, "arrayBuffer", {
      value: () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveSlowRead = resolve;
        }),
    });

    fireEvent.change(input, { target: { files: [slowFile] } });
    expect(screen.getByText("Reading archive locally…")).toBeVisible();

    // Before slowFile resolves, user loads bundled v8 sample
    await user.click(
      screen.getByRole("button", { name: /Composed Features \(v8\)/i }),
    );
    expect(
      screen.getByText("Loaded: run-v8-composed-per-bucket.tar"),
    ).toBeVisible();

    // Now the stale read resolves with v2 bytes -> must NOT overwrite the active v8 sample
    const copy = new Uint8Array(v2Bytes.byteLength);
    copy.set(v2Bytes);
    resolveSlowRead?.(copy.buffer);
    await Promise.resolve();
    await Promise.resolve();

    expect(
      screen.getByText("Loaded: run-v8-composed-per-bucket.tar"),
    ).toBeVisible();
    expect(screen.queryByText("Loaded: stale-slow.tar")).toBeNull();
  });
});
