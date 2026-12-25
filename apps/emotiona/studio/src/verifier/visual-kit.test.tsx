import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyArchive, type VerificationResult } from "@emotiona/consumer";
import runV9Base64 from "../../../../../libs/emotiona/export/tests/fixtures/run-v9-visual-kit.tar?base64";
import { Scorecard } from "./scorecard";
import { VerifierApp } from "./verifier-app";

const v9Bytes = Uint8Array.from(atob(runV9Base64), (char) =>
  char.charCodeAt(0),
);

const originalCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
const originalRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
const live = new Set<string>();
let created = 0;
const fetchSpy = vi.fn();

function restore(
  key: "createObjectURL" | "revokeObjectURL",
  original: PropertyDescriptor | undefined,
) {
  if (original) Object.defineProperty(URL, key, original);
  else Reflect.deleteProperty(URL, key);
}

beforeEach(() => {
  live.clear();
  created = 0;
  fetchSpy.mockReset();
  vi.stubGlobal("fetch", fetchSpy);
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: (blob: Blob) => {
      created += 1;
      const url = `blob:${blob.type}#${created}`;
      live.add(url);
      return url;
    },
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: (url: string) => live.delete(url),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  restore("createObjectURL", originalCreate);
  restore("revokeObjectURL", originalRevoke);
});

async function loadV9() {
  const user = userEvent.setup();
  const view = render(
    <StrictMode>
      <VerifierApp />
    </StrictMode>,
  );
  const file = new File([v9Bytes], "run-v9.tar", { type: "application/x-tar" });
  Object.defineProperty(file, "arrayBuffer", {
    value: () => Promise.resolve(v9Bytes.slice().buffer),
  });
  await user.upload(
    view.container.querySelector<HTMLInputElement>('input[type="file"]')!,
    file,
  );
  await screen.findByText("Every offline check passed");
  return { ...view, user };
}

const stage = (container: HTMLElement) =>
  container.querySelector('[data-stage="visual-kit"]');

describe("Visual kits in the offline verifier", () => {
  it("shows the Visual Kit check and the themed overview of a v9 archive offline", async () => {
    const { container, user } = await loadV9();
    const check = stage(container);
    expect(check).toHaveAttribute("data-status", "pass");
    expect(check).toHaveTextContent(/Visual Kit/u);
    expect(check).toHaveTextContent(/4 content-addressed assets/u);
    expect(check).toHaveTextContent(/SHA-256/u);

    await user.click(screen.getByRole("tab", { name: "Pool" }));
    await user.click(screen.getByRole("tab", { name: "Visual kit" }));
    const kit = screen.getByRole("region", { name: "Visual kit" });
    expect(kit).toHaveTextContent(
      "emerald-velvet theme · rounded frames · glass badges",
    );
    const themed = kit.querySelector<HTMLElement>("[data-symbol-frame]")!;
    expect(themed).toHaveAttribute("data-symbol-frame", "rounded");
    expect(themed).toHaveAttribute("data-badge-style", "glass");
    expect(themed.style.getPropertyValue("--tk-accent")).toBe("#3dd6a3");
    expect(within(kit).getByText("#0c1a16")).toBeVisible();
    for (const name of ["Ace", "Coin", "Gem"])
      expect(within(kit).getByText(name)).toBeVisible();
    const sources = Array.from(
      kit.querySelectorAll("img"),
      (image) => image.getAttribute("src")!.split("#")[0],
    );
    expect(sources).toEqual([
      "blob:image/svg+xml",
      "blob:image/webp",
      "blob:image/png",
      "blob:image/svg+xml",
    ]);
    expect(kit.querySelector("svg")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("renders theme, logo and artwork in Playtest and Replay, and falls back when artwork fails", async () => {
    const { container, user } = await loadV9();
    await user.click(screen.getByRole("tab", { name: "Playtest" }));
    await user.click(screen.getByRole("button", { name: "Instant" }));
    await user.click(screen.getByRole("button", { name: /^Spin ·/u }));
    const playtest = container.querySelector<HTMLElement>(
      ".verifier-playtest .verifier-cabinet-stage",
    )!;
    expect(playtest).toHaveAttribute("data-symbol-frame", "rounded");
    expect(playtest.style.getPropertyValue("--tk-win-glow")).toBe("#f7d06b");
    const logo = playtest.querySelector("img.verifier-kit-logo")!;
    expect(live).toContain(logo.getAttribute("src"));
    fireEvent.error(logo);
    expect(playtest.querySelector("img.verifier-kit-logo")).toBeNull();

    const grid = screen.getByRole("region", { name: "Playtest cabinet grid" });
    const image = grid.querySelector("img")!;
    expect(live).toContain(image.getAttribute("src"));
    const cell = image.closest<HTMLElement>(".verifier-grid-cell")!;
    fireEvent.error(image);
    expect(cell.querySelector("img")).toBeNull();
    expect(cell.querySelector(".verifier-cell-symbol")).toHaveTextContent(
      /^(Ace|Coin|Gem)$/u,
    );

    await user.click(screen.getByRole("tab", { name: "Round replay" }));
    const replay = container.querySelector<HTMLElement>(
      ".verifier-replay .verifier-cabinet-stage",
    )!;
    expect(replay).toHaveAttribute("data-symbol-frame", "rounded");
    expect(replay.querySelector("img.verifier-kit-logo")).not.toBeNull();
    const scrubber = screen.getByRole("slider", {
      name: "Event timeline scrubber",
    });
    fireEvent.change(scrubber, {
      target: { value: scrubber.getAttribute("max") },
    });
    expect(
      replay.querySelectorAll(".verifier-grid-cell img").length,
    ).toBeGreaterThan(0);
  });

  it("lists asset metadata and previews assets as images in Archive Files", async () => {
    const { container, user } = await loadV9();
    await user.click(screen.getByRole("tab", { name: "Files" }));
    const list = screen.getByLabelText("Verified archive files");
    await user.click(within(list).getByText("visual-kit.json"));
    const details = screen.getByRole("complementary", {
      name: "Section details",
    });
    expect(details).toHaveTextContent(/3 symbols · 4 assets/u);

    const logo = within(list).getByTitle(/^assets\/0ced965a[0-9a-f]+\.svg$/u);
    await user.click(logo);
    const viewer = container.querySelector<HTMLElement>(
      ".verifier-file-contents",
    )!;
    expect(details).toHaveTextContent("image/svg+xml");
    expect(details).toHaveTextContent("96 × 32");
    expect(details).toHaveTextContent("Game logo");
    expect(viewer.querySelector("img")).toHaveAttribute(
      "src",
      expect.stringMatching(/^blob:image\/svg/u),
    );
    expect(viewer.querySelector("pre")).toBeNull();
    expect(
      within(viewer).queryByRole("button", { name: /raw canonical/iu }),
    ).toBeNull();

    fireEvent.error(viewer.querySelector("img")!);
    const warning = within(viewer).getByRole("alert");
    expect(
      warning.querySelector('.ui-status[data-status="failed"]'),
    ).toHaveAttribute("aria-hidden", "true");
    const heading = within(warning).getByText("No picture");
    const detail = within(warning).getByText(
      "This browser could not display the image.",
    );
    expect(heading.parentElement).toBe(detail.parentElement);
    expect(details).toHaveTextContent("96 × 32");
    expect(details).toHaveTextContent("SHA-256");
  });

  it("revokes every object URL when the archive is swapped or the page unmounts", async () => {
    const { container, user, unmount } = await loadV9();
    expect(live.size).toBe(4);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(live.size).toBe(0);
    await user.click(screen.getByRole("button", { name: /Classic Lines/u }));
    expect(await screen.findByText("run-v2-core.tar")).toBeVisible();
    expect(live.size).toBe(0);
    expect(stage(container)).toBeNull();
    expect(container.querySelector("[data-symbol-frame]")).toBeNull();
    unmount();

    const again = await loadV9();
    expect(live.size).toBe(4);
    again.unmount();
    expect(live.size).toBe(0);
  });

  it("reports why a visual kit failed, and that an earlier failure skipped it", () => {
    const passed = verifyArchive(v9Bytes);
    const message = "asset bytes do not match its SHA-256 path";
    const failed: VerificationResult = {
      ok: false,
      error: { stage: "supplements", message },
      report: {
        ...passed.report,
        ok: false,
        checks: {
          ...passed.report.checks,
          "visual-kit": { status: "fail", message },
        },
      },
    };
    const view = render(
      <Scorecard filename="bad.tar" byteLength={1} result={failed} />,
    );
    expect(stage(view.container)).toHaveAttribute("data-status", "fail");
    expect(stage(view.container)).toHaveTextContent(message);

    const checks = { ...passed.report.checks };
    delete (checks as { "visual-kit"?: unknown })["visual-kit"];
    view.rerender(
      <Scorecard
        filename="bad.tar"
        byteLength={1}
        result={{ ...failed, report: { ...failed.report, checks } }}
      />,
    );
    expect(stage(view.container)).toHaveAttribute("data-status", "skipped");
  });
});
