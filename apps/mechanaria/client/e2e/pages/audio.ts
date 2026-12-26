// The systems of the page, where the scene plays the tick for as long as it is on stage.
import { startSystems } from "../../src/start-systems.ts";

type Systems = Awaited<ReturnType<typeof startSystems>>;

declare global {
  interface Window {
    systems: Systems;
  }
}

window.systems = await startSystems(document, {
  bank: {
    "count-up-tick": { kind: "music", loops: true, volume: 1 },
    "line-win": { kind: "effect", loops: false, volume: 1 },
  },
  scenes: { "pocket-table": { plays: ["count-up-tick"] } },
});
// What the press starts must be heard, although the audio only starts with that press.
document.querySelector("button")?.addEventListener("pointerdown", () => {
  window.systems.audio.system.sound({ sound: "line-win" }).play();
});
document.title = "Ready";
