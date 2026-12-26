import type {
  ReferenceTarget,
  RunningSystem,
} from "mechanaria-engine-core/contract";
import type { Clock } from "mechanaria-engine-core/systems/clock";
import type { Assets } from "mechanaria-engine-core/systems/frontend/assets";
import {
  elementFinder,
  runStage,
  type Stage,
} from "mechanaria-engine-core/systems/frontend/stage";
import { Container, WebGLRenderer } from "pixi.js";
import type { Scene } from "../../scene/index.ts";
import { buildScene } from "./build-scene.ts";
import { closeTextures, loadTextures } from "./textures.ts";

export interface StageOptions {
  /** The stage fills it, at the size that the page gives it. */
  readonly canvas: HTMLCanvasElement;
  readonly clock: Clock;
  /** Must hold every image of the scenes. */
  readonly assets: Assets;
  /** Every scene that can be brought on, by the id that the game uses. */
  readonly scenes: Readonly<Record<string, Scene>>;
  /** The scenes that are on stage from the start, front first. */
  readonly onStage: readonly string[];
}

export interface PageStage extends RunningSystem<Stage> {
  /**
   * Whether a point of the page, as a pointer event gives it, is on an element that is
   * on stage and shown. It does not ask what is in front of the element.
   */
  isAt(
    element: ReferenceTarget,
    point: { readonly clientX: number; readonly clientY: number },
  ): boolean;
  /**
   * Draws nothing more, and lets go of the images and the canvas. The browser does not
   * draw on that canvas again, so the next stage needs a new one.
   */
  readonly stop: () => void;
}

/** Every canvas that has had a stage. */
const used = new WeakSet<HTMLCanvasElement>();

/** Draws scenes on a canvas, and keeps what it draws so that parts can move. */
export async function createStage(options: StageOptions): Promise<PageStage> {
  const { canvas, clock, assets, scenes, onStage } = options;
  const textures = await loadTextures(Object.values(scenes), assets);
  if (used.has(canvas)) {
    closeTextures(textures);
    throw new Error(
      "The canvas has had a stage, and the browser draws for one only. Give the next stage a new canvas.",
    );
  }
  used.add(canvas);
  const renderer = new WebGLRenderer();
  await renderer.init({
    canvas,
    backgroundAlpha: 0,
    antialias: true,
    resolution: devicePixelRatio,
  });
  const root = new Container();

  let stopped = false;
  let waiting = false;
  // Draws once for everything that changes together, before the page is shown.
  const changed = () => {
    if (waiting) return;
    waiting = true;
    queueMicrotask(() => {
      waiting = false;
      if (!stopped) renderer.render(root);
    });
  };

  const built = new Map(
    Object.entries(scenes).map(([id, scene]) => [
      id,
      { size: scene.size, ...buildScene(scene, textures, changed) },
    ]),
  );
  const element = elementFinder(
    new Map([...built].map(([id, { elements }]) => [id, elements])),
  );

  const fit = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    // A canvas that is not shown has no size, and WebGL needs one.
    renderer.resize(Math.max(1, width), Math.max(1, height), devicePixelRatio);
    for (const { size, container } of built.values()) {
      const scale = Math.min(width / size.width, height / size.height);
      container.scale.set(scale);
      container.position.set(
        (width - size.width * scale) / 2,
        (height - size.height * scale) / 2,
      );
    }
    changed();
  };
  fit();
  const resizes = new ResizeObserver(fit);
  resizes.observe(canvas);

  const stage = runStage({
    element,
    clock,
    scenes: Object.keys(scenes),
    onStage,
    arrange(ids) {
      root.removeChildren();
      for (const id of ids.toReversed()) {
        const scene = built.get(id);
        if (scene) root.addChild(scene.container);
      }
      changed();
    },
  });

  return {
    ...stage,
    isAt(reference, { clientX, clientY }) {
      const { left, top } = canvas.getBoundingClientRect();
      return element(reference).isAt(root, clientX - left, clientY - top);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      // Ends its motions, so that the clock can rest.
      stage.running.snap();
      resizes.disconnect();
      renderer.destroy();
      closeTextures(textures);
    },
  };
}
