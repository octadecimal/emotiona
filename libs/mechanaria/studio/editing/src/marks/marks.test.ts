import { describe, expect, it } from "vitest";
import { openStandIn } from "../stand-in/index.ts";
import type { Target } from "../selection/index.ts";
import { marksFor } from "./index.ts";

async function marks(target: Target) {
  const { studio } = await openStandIn();
  return marksFor(target, studio.document.read().reading);
}

const at = (element: string) => ({ scene: "main", element });
const path = "frontend/children/meter//children/";

describe("the marks for a selection", () => {
  it("labels a module's root and re-pointed parts, and not its other parts", async () => {
    expect(await marks({ kind: "module", path: `${path}counter/` })).toEqual([
      { element: at("counter"), look: "root", label: "root" },
      { element: at("spare"), look: "chosen", label: "value" },
    ]);
    expect(await marks({ kind: "module", path: `${path}lamp/` })).toEqual([
      { element: at("lamp"), look: "root", label: "root" },
      { element: at("lamp-glow"), look: "part" },
    ]);
  });

  it("marks a group's roots with the names of its modules", async () => {
    expect(
      await marks({ kind: "module", path: "frontend/children/meter/" }),
    ).toEqual([
      { element: at("lamp"), look: "root", label: "Lamp" },
      { element: at("counter"), look: "root", label: "Counter" },
    ]);
  });

  it("marks a selected element", async () => {
    expect(await marks({ kind: "element", ...at("spare") })).toEqual([
      { element: at("spare"), look: "selected" },
    ]);
  });

  it.each<Target>([
    { kind: "game" },
    { kind: "sound", sound: "ping" },
    { kind: "module", path: "frontend/children/gone/" },
  ])("marks nothing for %o", async (target) => {
    expect(await marks(target)).toEqual([]);
  });
});
