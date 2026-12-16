import { decodeLinesDraft, linesMode } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { orchardLines } from "./lines-starter";
import type { StudioEditor, StudioRegistry } from "./registry";
import { SymbolInspector } from "./symbol-inspector";
import { LinesPreview, SymbolsLibrary } from "./symbols-library";

const symbolsEditor = {
  requires: ["lines-symbols"],
  View: SymbolsLibrary,
} satisfies StudioEditor<LinesDraft>;

export const studioPreviewRegistry: StudioRegistry<LinesDraft> = {
  capabilities: new Set(symbolsEditor.requires),
  decode: decodeLinesDraft,
  modes: () => [linesMode],
  sources: [
    {
      id: "orchard-lines",
      name: "Orchard Lines",
      label: "Start 5×3 Lines",
      kind: "template",
      input: () => orchardLines,
    },
  ],
  editors: { game: symbolsEditor },
  panels: { inspector: SymbolInspector, preview: LinesPreview },
  panelCapabilities: {
    inspector: symbolsEditor.requires,
    preview: symbolsEditor.requires,
  },
};
