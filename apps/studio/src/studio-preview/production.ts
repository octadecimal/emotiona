import type { StudioRegistry } from "./registry";

// Editor slices add their validated starter and capability registrations here.
export const studioPreviewRegistry: StudioRegistry<never> = {
  capabilities: new Set(),
  decode: () => {
    throw new Error("No Studio preview draft format is registered");
  },
  modes: () => [],
  sources: [],
  editors: {},
  panels: {},
};
