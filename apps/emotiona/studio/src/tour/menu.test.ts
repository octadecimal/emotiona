import { expect, it } from "vitest";
import { stageOrder } from "../model/registry";
import { studioRegistry } from "../studio/production";
import { sectionTour } from "./menu";

it("offers a tour for every section in the registry", () => {
  const offered = Object.fromEntries(
    stageOrder.flatMap((stage) =>
      (studioRegistry.editors[stage]?.sections?.items ?? []).map(
        ({ id }) => [`${stage}/${id}`, sectionTour(stage, id)] as const,
      ),
    ),
  );
  expect(offered).toEqual({
    "game/Overview": "game:overview",
    "game/Symbols": "game:symbols",
    "game/Reels": "game:reels",
    "game/Paytable": "game:paytable",
    "game/Paylines": "game:paylines",
    "game/Win Rules": "game:win-rules",
    "game/Features": "game:features",
    "game/Theme": "game",
    "targets/mix": "targets",
    "targets/features": "targets",
    "analyze/Overview": "analyze:results",
    "analyze/Distribution": "analyze:results",
    "analyze/Sessions": "analyze:results",
    "analyze/Symbols & Lines": "analyze:breakdowns",
    "analyze/Features": "analyze:breakdowns",
    "analyze/Pool Diversity": "analyze:breakdowns",
    "analyze/Convergence": "analyze:experiments",
    "analyze/Compare Runs": "analyze:experiments",
    "analyze/Parameter Sweep": "analyze:experiments",
    "export/Readiness": "export:readiness",
    "export/Package": "export:package",
    "export/PAR sheet": "export",
    "export/Round replay": "export:replay",
  });
});

it("falls back to the stage where no section is open", () => {
  expect(sectionTour("optimize", undefined)).toBe("optimize");
  expect(sectionTour("generate", "")).toBe("generate");
});
