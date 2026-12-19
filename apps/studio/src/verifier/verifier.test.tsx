import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  USTAR_BLOCK_SIZE,
  computePlanHash,
  computeRunHash,
  encodeCanonicalJsonLine,
  encodeUtf8,
  sha256Hex,
  verifyArchive,
  type FrozenAllocation,
  type GenerationSettings,
  type JsonObject,
} from "@emotiona/consumer";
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
});
