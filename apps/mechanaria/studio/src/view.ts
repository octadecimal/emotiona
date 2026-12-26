import type { ComponentType } from "react";
import type { Target } from "mechanaria-studio-editing/selection";
import type { Studio } from "mechanaria-studio-editing/studio";

export interface View {
  readonly id: string;
  readonly place: "rail" | "centre" | "inspector" | "dock";
  readonly title: string;
  readonly Label?: ComponentType<{ readonly studio: Studio }>;
  readonly opens?: (target: Target, studio: Studio) => boolean;
  readonly Component: ComponentType<{ readonly studio: Studio }>;
}
