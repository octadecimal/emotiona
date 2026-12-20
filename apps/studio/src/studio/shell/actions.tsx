import * as Popover from "@radix-ui/react-popover";
import type { StageAction, StageActions } from "../../model/registry";
import { ShellMoreIcon } from "./icons";

function Secondary({ action, phone }: { action: StageAction; phone: boolean }) {
  const button = (
    <button
      type="button"
      className={phone ? "ui-menu-item" : "button button-secondary"}
      disabled={action.disabled}
      data-tour={action.tourId}
      onClick={action.onClick}
    >
      {action.label}
      {action.icon}
    </button>
  );
  return phone ? <Popover.Close asChild>{button}</Popover.Close> : button;
}

export function ActionSlot({
  actions,
  phone,
}: {
  actions: StageActions;
  phone: boolean;
}) {
  const { primary, secondary, running } = actions;
  const buttons = secondary?.map(
    (action) =>
      action && <Secondary key={action.label} action={action} phone={phone} />,
  );
  return (
    <div className={phone ? "studio-shell-dock" : "studio-shell-actions"}>
      {phone && secondary ? (
        <Popover.Root>
          <Popover.Trigger
            className="button button-secondary button-icon"
            aria-label="Stage actions"
          >
            <ShellMoreIcon />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              className="studio-preview ui-menu studio-stage-actions-menu"
              aria-label="Stage actions"
              side="top"
              align="start"
              sideOffset={8}
            >
              {buttons}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      ) : (
        buttons
      )}
      <button
        type="button"
        className={
          running ? "button button-secondary" : "button button-primary"
        }
        data-tour={primary.tourId}
        disabled={primary.disabled}
        onClick={primary.onClick}
      >
        {primary.label}
        {primary.icon}
      </button>
    </div>
  );
}
