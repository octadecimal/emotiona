import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { expect, it } from "vitest";
import { Dock } from "./dock.tsx";
import type { DockMode } from "./dock.tsx";

const tabs = [
  { value: "round", label: "Round", content: "Round detail" },
  { value: "sounds", label: "Sounds", content: "Sound detail" },
] as const;

function Harness() {
  const [active, setActive] = useState<"round" | "sounds">("round");
  const [mode, setMode] = useState<DockMode>("normal");
  return (
    <Dock
      label="Dock"
      tabs={tabs}
      active={active}
      onTab={setActive}
      mode={mode}
      onMode={setMode}
    />
  );
}

it("hides, restores, maximizes and reveals the selected tab", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  const region = screen.getByRole("region", { name: "Dock" });
  expect(screen.getByRole("tabpanel", { name: "Round" }).textContent).toBe(
    "Round detail",
  );
  await user.click(screen.getByRole("button", { name: "Hide the dock" }));
  expect(screen.queryByRole("tabpanel")).toBeNull();
  expect(region.getAttribute("data-mode")).toBe("hidden");
  await user.click(screen.getByRole("tab", { name: "Sounds" }));
  expect(screen.getByRole("tabpanel", { name: "Sounds" }).textContent).toBe(
    "Sound detail",
  );
  await user.click(
    screen.getByRole("button", { name: "Use the whole centre" }),
  );
  expect(region.getAttribute("data-mode")).toBe("maximized");
  await user.click(screen.getByRole("button", { name: "Restore" }));
  expect(region.getAttribute("data-mode")).toBe("normal");
});
