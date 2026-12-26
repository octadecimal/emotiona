import { expect, test, type Page } from "@playwright/test";
import type {} from "./pages/preview.ts";

test.use({ viewport: { width: 800, height: 450 } });

declare global {
  interface Window {
    readonly previewOutputs: AnalyserNode[];
    readonly previewVoices: AudioBufferSourceNode[];
  }
}

// The client has a similar probe, but Nx disallows importing from another app.
async function listen(page: Page) {
  await page.addInitScript(() => {
    const outputs: AnalyserNode[] = [];
    const voices: AudioBufferSourceNode[] = [];
    Object.assign(window, { previewOutputs: outputs, previewVoices: voices });
    const connect = Reflect.get(AudioNode.prototype, "connect") as (
      ...args: unknown[]
    ) => unknown;
    Reflect.set(
      AudioNode.prototype,
      "connect",
      function (this: AudioNode, ...args: unknown[]) {
        if (args[0] instanceof AudioDestinationNode) {
          const analyser = new AnalyserNode(this.context, { fftSize: 8192 });
          Reflect.apply(connect, this, [analyser]);
          outputs.push(analyser);
        }
        return Reflect.apply(connect, this, args);
      },
    );
    const start = Reflect.get<AudioBufferSourceNode, "start">(
      AudioBufferSourceNode.prototype,
      "start",
    );
    AudioBufferSourceNode.prototype.start = function (...args) {
      voices.push(this);
      start.apply(this, args);
    };
  });
}

const loudness = (page: Page, bus = 0) =>
  page.evaluate((bus) => {
    const output = window.previewOutputs[bus];
    if (!output || output.context.state !== "running") return 0;
    const wave = new Float32Array(output.fftSize);
    output.getFloatTimeDomainData(wave);
    return Math.max(...wave.map(Math.abs));
  }, bus);

async function open(page: Page, music = false) {
  await listen(page);
  await page.goto("/e2e/pages/preview.html");
  await expect(page).toHaveTitle("Ready");
  await page.evaluate(async (music) => {
    const { preview, game, rounds, until } = window;
    const win = rounds["win"];
    if (!win) throw new Error("The win round is missing.");
    preview.show(
      music
        ? {
            ...game,
            scenes: {
              ...game.scenes,
              "pocket-table": {
                ...game.scenes["pocket-table"],
                plays: ["count-up-tick"],
                revision: "1",
              },
            },
            sounds: {
              ...game.sounds,
              "count-up-tick": {
                title: "Test scene music",
                kind: "music",
                loops: true,
                volume: 0.5,
                placeholder: true,
              },
            },
          }
        : game,
    );
    preview.showRound(win);
    await until(() => preview.read().picture !== "building");
    if (preview.read().picture !== "current")
      throw new Error(preview.read().failure);
  }, music);
}

const change = (page: Page, count: number) =>
  page.evaluate(async (count) => {
    const { preview, gameWith, until } = window;
    for (let i = 0; i < count; i += 1) {
      preview.show(gameWith(`Bet ${i}`));
      await until(() => preview.read().picture !== "building");
      if (preview.read().picture !== "current")
        throw new Error(preview.read().failure);
    }
  }, count);

test("ten changes keep the round audible with the audio already started", async ({
  page,
}) => {
  await open(page);
  expect(await page.evaluate(() => window.previewOutputs.length)).toBe(0);
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.evaluate(() => window.preview.play());
  await expect.poll(() => loudness(page)).toBeGreaterThan(0.01);
  await page.evaluate(() => window.preview.pause());
  await expect.poll(() => loudness(page)).toBeLessThan(0.001);
  await change(page, 10);
  expect(await loudness(page)).toBeLessThan(0.001);
  await page.evaluate(() => {
    window.preview.jumpTo(0);
    window.preview.play();
  });
  await expect.poll(() => loudness(page)).toBeGreaterThan(0.01);
  expect(
    await page.evaluate(
      () => new Set(window.previewOutputs.map(({ context }) => context)).size,
    ),
  ).toBe(1);
});

test("pause cuts the spin loop and music, while scrubbing and tuning queue no voices", async ({
  page,
}) => {
  await open(page, true);
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  const voices = await page.evaluate(async () => {
    const { preview, previewVoices, until } = window;
    preview.play();
    await until(() => preview.read().step >= 2);
    if (
      !previewVoices.some(
        (voice) => voice.loop && voice.buffer?.duration.toFixed(2) === "0.08",
      )
    )
      throw new Error("Scene music did not start.");
    if (
      !previewVoices.some(
        (voice) => voice.loop && voice.buffer?.duration.toFixed(2) === "0.06",
      )
    )
      throw new Error("The reel-spin loop did not start.");
    const before = previewVoices.filter((voice) => voice.loop);
    const ended = before.map(
      (voice) =>
        new Promise<void>((resolve) =>
          voice.addEventListener("ended", () => resolve(), { once: true }),
        ),
    );
    preview.pause();
    await Promise.all(ended);
    return before.length;
  });
  expect(voices).toBe(2);
  await expect.poll(() => loudness(page)).toBeLessThan(0.001);
  const counts = await page.evaluate(() => {
    const { preview, previewVoices } = window;
    const before = previewVoices.length;
    for (const step of [9, 4, 11, 0]) preview.jumpTo(step);
    return { before, after: previewVoices.length };
  });
  expect(counts.before).toBe(counts.after);
  await change(page, 2);
  expect(await loudness(page)).toBeLessThan(0.001);
  expect(await page.evaluate(() => window.previewVoices.length)).toBe(
    counts.before,
  );
  await page.evaluate(() => window.preview.play());
  await expect.poll(() => loudness(page)).toBeGreaterThan(0.01);
});

test("the bank plays by itself and stops without silencing a round", async ({
  page,
}) => {
  await open(page, true);
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  const seconds = await page.evaluate(() => {
    const { sounds } = window.preview;
    sounds.play("line-win");
    return sounds.seconds("line-win");
  });
  expect(seconds).toBeCloseTo(0.4, 2);
  await expect.poll(() => loudness(page, 1)).toBeGreaterThan(0.01);
  expect(await loudness(page)).toBe(0);
  await expect
    .poll(() => page.evaluate(() => window.preview.sounds.read()))
    .toEqual({});
  const soundState = await page.evaluate(async () => {
    const { preview } = window;
    preview.play();
    preview.sounds.play("line-win");
    await new Promise<void>((resolve) => {
      const unsubscribe = preview.sounds.subscribe(() => {
        if (preview.sounds.read().playing !== "line-win") return;
        unsubscribe();
        resolve();
      });
    });
    preview.sounds.stop();
    return { bank: preview.sounds.read(), round: preview.read().playing };
  });
  expect(soundState).toEqual({ bank: {}, round: true });
  await expect.poll(() => loudness(page)).toBeGreaterThan(0.01);
  await expect.poll(() => loudness(page, 1)).toBeLessThan(0.001);
  await page.evaluate(() => window.preview.stop());
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.previewOutputs.map(({ context }) => context.state),
      ),
    )
    .toEqual(["closed", "closed"]);
});

test("a missing sound is reported only once across builds", async ({
  page,
}) => {
  const reports: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      message.text().includes('The sound "line-win"')
    )
      reports.push(message.text());
  });
  await page.route("**/sounds/line-win.wav", (route) =>
    route.fulfill({ status: 404 }),
  );
  await open(page);
  await change(page, 3);
  expect(reports).toHaveLength(1);
});
