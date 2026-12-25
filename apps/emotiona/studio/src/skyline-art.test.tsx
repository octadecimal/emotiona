import { createHash } from "node:crypto";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SkylineArt } from "./skyline-art";

const placements = ["x", "y", "width", "height", "opacity", "fill"] as const;
const marksIn = (container: ParentNode) =>
  Array.from(container.querySelectorAll('svg[viewBox="0 0 18 18"]'));
const placementOf = (mark: Element) =>
  placements.map((name) => mark.getAttribute(name));
const contoursIn = (container: ParentNode) =>
  Array.from(
    container.querySelectorAll(
      'svg[preserveAspectRatio="none"] path[fill="none"]',
    ),
  );
const fadeStopsIn = (container: ParentNode) =>
  Array.from(
    container.querySelectorAll('linearGradient[id$="-fade"] stop'),
    (stop) => [
      stop.getAttribute("offset"),
      stop.getAttribute("stop-opacity"),
      stop.getAttribute("stop-color"),
    ],
  );
const fingerprint = (values: unknown) =>
  createHash("sha256").update(JSON.stringify(values)).digest("hex");

describe("SkylineArt", () => {
  it("recreates the approved compact dissolve with 174 positioned glyphs", () => {
    const { container } = render(<SkylineArt variant="c2" layout="compact" />);
    const glyphs = marksIn(container);
    const contours = contoursIn(container);

    expect(glyphs).toHaveLength(174);
    const first = glyphs[0];
    expect(Number.parseFloat(first?.getAttribute("x") ?? "")).toBeCloseTo(
      42.68677437294314,
      10,
    );
    expect(Number.parseFloat(first?.getAttribute("y") ?? "")).toBeCloseTo(
      77.31435109215904,
      10,
    );
    expect(first?.querySelector("use")).toHaveAttribute(
      "transform",
      "rotate(-4.9978418806557725)",
    );
    expect(first).toHaveAttribute("opacity", "0.012774730607762342");
    expect(first).toHaveAttribute("fill", "#75b8b2");
    expect(Number.parseFloat(first?.getAttribute("width") ?? "")).toBeCloseTo(
      0.4491635081897631,
      10,
    );

    // The approved C2 HTML at 5f51b820717880f370a0f5eb64fbcb78c43faa67 gives
    // the positions, rotations and colors of all accepted points, including
    // points hidden by the edge fade.
    expect(
      fingerprint(
        glyphs.map((mark) => {
          const use = mark.querySelector("use");
          const rotation = use?.getAttribute("transform")?.slice(7, -1);
          const kind = use?.getAttribute("href")?.split("-").at(-1);
          const values = placements
            .slice(0, 5)
            .map((name) => mark.getAttribute(name));
          return [...values, rotation]
            .map((value) => Number.parseFloat(value ?? "").toPrecision(12))
            .concat(mark.getAttribute("fill") ?? "", kind ?? "");
        }),
      ),
    ).toBe("f3e7239c6eee6afcc42b04e1e669df499bcd6eda08d39a4e7a1176217a537953");
    expect(
      fingerprint(contours.map((contour) => contour.getAttribute("d"))),
    ).toBe("e66e16b6fd69a6184d85ffd15ed3d96391532e366377bd6f6cd77b5940209199");
    expect(fadeStopsIn(container)).toEqual([
      ["0", "1", "#131e2a"],
      ["0.22", "0.94", "#131e2a"],
      ["0.4", "0", "#131e2a"],
      ["0.56", "0", "#131e2a"],
      ["0.71", "1", "#131e2a"],
    ]);
  });

  it("substitutes just one dot per approved symbol without moving the dissolve", () => {
    const { container, rerender } = render(
      <SkylineArt variant="c2" layout="compact" />,
    );
    const positions = marksIn(container).map(placementOf);
    const contours = contoursIn(container).map((contour) =>
      contour.getAttribute("d"),
    );

    rerender(<SkylineArt variant="particles" layout="compact" />);

    expect(container.querySelector("use")).toBeNull();
    const dots = marksIn(container);
    expect(dots.map(placementOf)).toEqual(positions);
    expect(
      dots.every(
        (dot) =>
          dot.childElementCount === 1 &&
          dot.firstElementChild?.tagName === "circle",
      ),
    ).toBe(true);
    expect(
      contoursIn(container).map((contour) => contour.getAttribute("d")),
    ).toEqual(contours);

    rerender(<SkylineArt variant="skyline" layout="compact" />);

    expect(marksIn(container)).toHaveLength(0);
    expect(container.querySelector("use")).toBeNull();
    const uninterrupted = contoursIn(container);
    expect(uninterrupted).toHaveLength(3);
    for (const path of uninterrupted) {
      expect(path.getAttribute("d")).toMatch(/^M0 \d+(H\d+V\d+)+H1080$/);
      expect(path.getAttribute("stroke")).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(fadeStopsIn(container)).toEqual([
      ["0", "1", "#131e2a"],
      ["0.14", "0", "#131e2a"],
      ["0.86", "0", "#131e2a"],
      ["1", "1", "#131e2a"],
    ]);
  });

  it("keeps repeated instances decorative and resolves all paint and glyph references locally", () => {
    const { container } = render(
      <>
        <SkylineArt variant="c2" layout="compact" />
        <SkylineArt variant="c2" layout="tall" />
      </>,
    );
    const roots = Array.from(container.querySelectorAll(":scope > svg"));
    expect(roots).toHaveLength(2);
    const ids = Array.from(container.querySelectorAll("[id]"), ({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);

    for (const root of roots) {
      expect(root).toHaveAttribute("aria-hidden", "true");
      expect(root).toHaveAttribute("focusable", "false");
      expect(root).toHaveStyle({
        pointerEvents: "none",
        width: "100%",
        height: "100%",
      });
      expect(
        root.querySelector("animate, animateTransform, a, [tabindex]"),
      ).toBeNull();
      expect(root.querySelectorAll(':scope > rect[fill^="url("]')).toHaveLength(
        1,
      );

      const references = root.querySelectorAll(
        '[href], [fill^="url("], [stroke^="url("]',
      );
      expect(references.length).toBeGreaterThan(174);
      for (const element of references) {
        const ref = ["href", "fill", "stroke"]
          .map((name) => element.getAttribute(name))
          .find((value) => value?.includes("#"));
        const targetId = ref?.match(/#([^)]*)/)?.[1];
        expect(root.contains(document.getElementById(targetId ?? ""))).toBe(
          true,
        );
      }
    }

    const [compact, tall] = roots.map(marksIn);
    expect(tall?.map(placementOf)).toEqual(compact?.map(placementOf));
    expect(
      tall?.every(
        (mark) => mark.getAttribute("preserveAspectRatio") === "xMinYMin meet",
      ),
    ).toBe(true);
  });
});
