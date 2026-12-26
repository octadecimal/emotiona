import { dotClassName, Chip } from "@slotbench/ui/chip";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import { StrokeIcon } from "../stage-kit/icons";
import { useFeasibility, type FeasibilityIcon } from "./feasibility-state";

const paths: Record<Exclude<FeasibilityIcon, "checking">, string> = {
  passed: "M5 12.5l4.5 4.5L19 7.5",
  attention: "M12 4l9 16H3zM12 10v4M12 17v.5",
  failed: "M6 6l12 12M18 6L6 18",
  skipped: "M6 12h12",
};

/** Text in the Targets header. Only its icon carries colour. */
export function FeasibilityChip({ draft }: { draft: StudioDraft<LinesDraft> }) {
  const { icon, chip } = useFeasibility(draft);
  return (
    <Chip className="studio-feasibility-chip">
      {icon === "checking" ? (
        <span className={dotClassName(true)} data-icon={icon} />
      ) : (
        <span className="studio-feasibility-chip-icon" data-icon={icon}>
          <StrokeIcon size={14}>
            <path d={paths[icon]} />
          </StrokeIcon>
        </span>
      )}
      {chip}
    </Chip>
  );
}
