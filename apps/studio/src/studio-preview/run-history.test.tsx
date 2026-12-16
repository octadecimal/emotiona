import { createHash, webcrypto } from "node:crypto";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { orchardLines } from "./lines-starter";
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

afterEach(() => vi.unstubAllGlobals());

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
    await user.click(await screen.findByText(/aaaaaaaa · succeeded/));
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
