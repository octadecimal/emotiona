import type { StudioDraft } from "./draft";
import type { StudioStageSections } from "./registry";

let automatic = false;

/**
 * Runs a section change that Studio makes, not the member. It replaces the
 * current history entry instead of adding one.
 */
export function changeSectionAutomatically(change: () => void) {
  automatic = true;
  try {
    change();
  } finally {
    automatic = false;
  }
}

/** For a listener on a section, which runs while the change does. */
export const sectionChangeIsAutomatic = () => automatic;

export function selectAutomatically<Draft>(
  sections: StudioStageSections<Draft>,
  draft: StudioDraft<Draft>,
  id: string,
) {
  changeSectionAutomatically(() =>
    sections.select(draft, id, { automatic: true }),
  );
}
