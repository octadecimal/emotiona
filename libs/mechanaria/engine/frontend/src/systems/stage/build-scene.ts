import {
  reelBoxes,
  reelGrid,
} from "mechanaria-engine-core/systems/frontend/stage";
import { Container, Graphics, Sprite, type Texture } from "pixi.js";
import {
  boxIn,
  restBoxes,
  type Scene,
  type SceneElement,
} from "../../scene/index.ts";
import { DrawnElement, DrawnPart } from "./drawn-part.ts";

export interface BuiltScene {
  readonly container: Container;
  readonly elements: ReadonlyMap<string, DrawnElement>;
}

/** Makes a display object for each element, in the depth order of the scene. */
export function buildScene(
  scene: Scene,
  textures: ReadonlyMap<string, Texture>,
  changed: () => void,
): BuiltScene {
  const boxes = restBoxes(scene);
  const elements = new Map<string, DrawnElement>();
  const { opening, columns, rows } = scene.grid;

  const build = (element: SceneElement): Container => {
    const { id, kind, image, children, placement } = element;
    const box = boxes.get(id);
    if (!box) throw new Error(`"${id}" was not measured.`);
    const grid = reelGrid(boxIn(box.toScene, opening), columns, rows);
    const container = new Container({
      rotation: placement.rotation,
      scale: { x: placement.scaleX, y: placement.scaleY },
    });
    // The first child of a Pixi container is at the back.
    for (const child of children.toReversed()) container.addChild(build(child));
    if (image) {
      const { x, y, width, height } = image.box;
      const texture = textures.get(image.id);
      if (!texture) throw new Error(`"${image.id}" was not decoded.`);
      container.addChild(
        new Sprite({ texture, x, y, width, height, tint: image.tint }),
      );
    }
    const reels =
      kind === "reels"
        ? reelBoxes(grid).map(
            (rest) =>
              new DrawnPart(new Container(), rest, {
                x: 0,
                y: 0,
                opacity: 1,
                visible: true,
                changed,
              }),
          )
        : [];
    if (reels.length > 0) {
      const { x, y, width, height } = grid.opening;
      const mask = new Graphics().rect(x, y, width, height).fill("#ffffff");
      const strips = new Container({ mask });
      strips.addChild(mask, ...reels.map(({ container }) => container));
      container.addChild(strips);
    }
    elements.set(
      id,
      new DrawnElement(
        id,
        container,
        box.own,
        {
          ...placement.position,
          opacity: placement.opacity,
          visible: placement.visible,
          changed,
        },
        grid,
        reels,
      ),
    );
    return container;
  };

  const inner = new Container({ position: scene.origin });
  inner.addChild(...scene.elements.toReversed().map(build));
  const container = new Container();
  container.addChild(inner);
  return { container, elements };
}
