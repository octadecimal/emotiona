import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

it("labels a stamped PR build as a preview", async () => {
  const stamp = document.createElement("script");
  stamp.id = "emotiona-release-history";
  stamp.type = "application/json";
  stamp.dataset.buildKind = "preview";
  stamp.textContent = JSON.stringify({
    runtimeDigest: "1".repeat(64),
    entries: [
      {
        sha: "2".repeat(40),
        version: "0.19.0",
        date: "2026-12-14",
        summary: "Open release history",
        subjects: ["Open release history"],
      },
    ],
  });
  document.head.append(stamp);
  try {
    const { ReleaseVersion } = await import("./release-version");
    render(<ReleaseVersion />);
    expect(
      screen.getByRole("button", { name: "Preview v0.19.0 changelog" }),
    ).toHaveTextContent("Preview v0.19.0");
  } finally {
    stamp.remove();
  }
});
