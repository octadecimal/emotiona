// The demo scene with a spin button and a bet button that only say what they hear.
import { startSystems } from "../../src/start-systems.ts";

declare global {
  interface Window {
    heard: string[];
    /** Says whether the spin button can be pressed. */
    setSpin: (on: boolean) => void;
    stopInput: () => void;
  }
}

const heard: string[] = [];
window.heard = heard;
const { input } = await startSystems(document);
input.running.listen((event) => heard.push(event));
const [spin] = (["spin", "more"] as const).map((name) => {
  const element = { spin: "spin-button", more: "bet-plus" }[name];
  const button = input.system.watch(
    { scene: "pocket-table", element },
    {
      held: (is) => heard.push(`${name} ${is ? "down" : "up"}`),
      pressed: () => heard.push(`${name} pressed`),
    },
  );
  button.set({ name, on: true });
  return button;
});
window.setSpin = (on) => spin?.set({ name: "spin", on });
window.stopInput = input.stop;
document.title = "Ready";
