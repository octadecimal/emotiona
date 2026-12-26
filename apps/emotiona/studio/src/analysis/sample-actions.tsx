import { IconButton } from "@slotbench/ui/button";
import type { StageAction, StageActions } from "../model/registry";
import { StrokeIcon } from "../stage-kit/icons";

/** Keep the secondary Analyze action beside the phone dock's primary action. */
export function analyzeSecondaryAction(
  action: StageAction,
  icon: "review" | "sample",
): Required<Pick<StageActions, "secondary" | "accessory">> {
  return {
    secondary: [{ ...action, desktopOnly: true }],
    accessory: ({ phone, disabled }) =>
      phone ? (
        <IconButton
          type="button"
          variant="secondary"
          label={action.label}

          disabled={disabled || action.disabled}
          onClick={action.onClick}
        >
          <StrokeIcon>
            {icon === "review" ? (
              <path d="M12 16V3m-4 4 4-4 4 4M5 13v7h14v-7" />
            ) : (
              <path d="M3 11a9 9 0 0 1 15-6l3 3m0-5v5h-5m5 5a9 9 0 0 1-15 6l-3-3m0 5v-5h5" />
            )}
          </StrokeIcon>
        </IconButton>
      ) : null,
  };
}
