import { recordedRoundSchema } from "mechanaria-engine-core/wire";
import { describe, expect, it } from "vitest";
import { openStandIn, standInRound } from "../stand-in/index.ts";

describe("the stand-in studio", () => {
  it("has a game without errors, a scene, three sounds and a round", async () => {
    const { studio } = await openStandIn();
    const { reading, game } = studio.document.read();

    expect(reading.errors).toEqual([]);
    expect(Object.keys(game.sounds)).toHaveLength(3);
    expect(Object.keys(studio.scenes.read())).toEqual(["main"]);
    expect(studio.rounds).toEqual([standInRound]);
    expect(
      recordedRoundSchema.safeParse(standInRound.answer.round).success,
    ).toBe(true);
  });

  it("records what its preview, storage and sounds are asked", async () => {
    const { studio, preview, sounds, storage } = await openStandIn();
    const seen: unknown[] = [];
    studio.preview.onElement((did, element) => seen.push([did, element]));

    studio.preview.jumpTo(1);
    studio.preview.mark([]);
    studio.sounds.play("ping");
    expect(studio.sounds.read()).toEqual({ playing: "ping" });
    studio.sounds.stop();
    preview.set({ playing: true });
    preview.point("press", { scene: "main", element: "lamp" });
    await studio.document.save();

    expect(preview.calls).toEqual([
      { asked: "jumpTo", step: 1 },
      { asked: "mark", marks: [] },
    ]);
    expect(studio.preview.read().playing).toBe(true);
    expect(sounds.calls).toEqual([
      { asked: "play", sound: "ping" },
      { asked: "stop" },
    ]);
    expect(storage.saves).toHaveLength(1);
    expect(seen).toEqual([["press", { scene: "main", element: "lamp" }]]);
  });

  it("names the round that its preview shows", async () => {
    const { studio } = await openStandIn();

    expect(studio.preview.read().round).toBe(standInRound.id);
  });

  it("tells nobody when its sounds stay as they were", async () => {
    const { studio } = await openStandIn();
    let told = 0;
    studio.sounds.subscribe(() => (told += 1));
    const silent = studio.sounds.read();

    studio.sounds.stop();
    expect(studio.sounds.read()).toBe(silent);
    studio.sounds.play("ping");
    const playing = studio.sounds.read();
    studio.sounds.play("ping");

    expect(studio.sounds.read()).toBe(playing);
    expect(told).toBe(1);
  });

  it("has no length for a sound that it does not know", async () => {
    const { studio } = await openStandIn();

    expect(studio.sounds.seconds("ping")).toBe(1);
    expect(studio.sounds.seconds("boom")).toBeUndefined();
  });
});
