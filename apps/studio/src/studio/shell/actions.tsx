import * as Popover from "@radix-ui/react-popover";
import { useLayoutEffect } from "react";
import { signal, useStudioValue } from "../../model/draft";
import type { StudioDraft } from "../../model/draft";
import type {
  EditorProps,
  Stage,
  StudioRegistry,
  StageAction,
  StageActions,
} from "../../model/registry";
import { ShellArrowIcon, ShellMoreIcon } from "./icons";

export function hasStagePendingRecovery<Draft>(
  registry: StudioRegistry<Draft>,
  {
    draft,
    stage,
    available,
  }: Pick<EditorProps<Draft>, "draft" | "stage" | "available">,
): boolean {
  return (
    draft.pending.get() &&
    stage !== undefined &&
    available.includes(stage) &&
    draft.pendingEditor() === stage &&
    registry.editors[stage]?.ownsPendingEdit?.(draft) === true
  );
}

const noActionState = signal(undefined);

export function useStageActionState<Draft>(
  registry: StudioRegistry<Draft>,
  draft: StudioDraft<Draft>,
  stage: Stage | undefined,
) {
  const source = stage
    ? registry.editors[stage]?.actionState?.(draft)
    : undefined;
  useStudioValue(source ?? noActionState);
}

/** The slot and command palette share capability checks and shell navigation. */
export function resolveStageActions<Draft>(
  registry: StudioRegistry<Draft>,
  props: EditorProps<Draft>,
): StageActions | undefined {
  const { stage, available, openStage, draft } = props;
  if (!stage || !available.includes(stage)) return;
  const declare = registry.editors[stage]?.actions;
  const actions: StageActions | undefined = declare
    ? declare(props)
    : registry.contextualHelp &&
        stage === "game" &&
        available.includes("targets")
      ? {
          primary: {
            label: "Continue to Targets",
            icon: <ShellArrowIcon />,
            onClick: () => openStage("targets"),
          },
        }
      : undefined;
  if (
    !actions ||
    !draft.pending.get() ||
    hasStagePendingRecovery(registry, props)
  )
    return actions;
  const disabled = (action: StageAction) => ({ ...action, disabled: true });
  const result: StageActions = {
    ...actions,
    primary: disabled(actions.primary),
    ...(actions.palette ? { palette: actions.palette.map(disabled) } : {}),
  };
  if (!actions.secondary) return result;
  const [first, second] = actions.secondary;
  return {
    ...result,
    secondary: second ? [disabled(first), disabled(second)] : [disabled(first)],
  };
}

export function StageActionSlot<Draft>({
  registry,
  editorProps,
  phone,
  visible,
  playtest,
  recover = false,
}: {
  registry: StudioRegistry<Draft>;
  editorProps: EditorProps<Draft>;
  phone: boolean;
  visible: boolean;
  playtest: boolean;
  recover?: boolean;
}) {
  const { draft } = editorProps;
  useStudioValue(draft.mode);
  useStudioValue(draft.selection);
  const pending = useStudioValue(draft.pending);
  useStudioValue(draft.revision);
  useStageActionState(
    registry,
    draft,
    playtest ? undefined : editorProps.stage,
  );
  const recovery = hasStagePendingRecovery(registry, editorProps);
  const actions =
    playtest || recovery !== recover
      ? undefined
      : resolveStageActions(registry, editorProps);
  // Playtest renders its stateful Spin and Auto controls in the same dock.
  const docked = playtest || Boolean(actions);
  useLayoutEffect(() => {
    if (recover || !phone || !visible) return;
    const root = document.documentElement;
    if (playtest) root.style.setProperty("--studio-dock-height", "73px");
    root.style.setProperty(
      "--studio-dock-offset",
      docked ? "calc(64px + var(--studio-dock-height))" : "64px",
    );
    return () => {
      root.style.removeProperty("--studio-dock-offset");
      if (playtest) root.style.removeProperty("--studio-dock-height");
    };
  }, [phone, visible, docked, playtest, recover]);
  return actions ? (
    <ActionSlot
      actions={actions}
      phone={phone && !recover}
      disabled={pending}
      recover={recover}
    />
  ) : null;
}

function Secondary({ action, phone }: { action: StageAction; phone: boolean }) {
  const button = (
    <button
      type="button"
      className={
        phone
          ? "ui-menu-item"
          : action.quiet
            ? "button studio-action-quiet"
            : "button button-secondary"
      }
      disabled={action.disabled}
      data-tour={action.tourId}
      onClick={action.onClick}
    >
      {action.iconPosition === "start" && action.icon}
      {action.label}
      {action.iconPosition !== "start" && action.icon}
    </button>
  );
  return phone ? <Popover.Close asChild>{button}</Popover.Close> : button;
}

function ActionSlot({
  actions,
  phone,
  disabled,
  recover,
}: {
  actions: StageActions;
  phone: boolean;
  disabled: boolean;
  recover: boolean;
}) {
  const { primary, accessory, running } = actions;
  const secondary = actions.secondary?.filter((action): action is StageAction =>
    Boolean(action && (!phone || !action.desktopOnly)),
  );
  const buttons = secondary?.map((action) => (
    <Secondary key={action.label} action={action} phone={phone} />
  ));
  return (
    <div
      className={
        recover
          ? "studio-pending-rule-actions"
          : phone
            ? "studio-shell-dock"
            : "studio-shell-actions"
      }
      role={recover ? "group" : undefined}
      aria-label={recover ? "Pending win rule actions" : undefined}
    >
      {accessory?.({ phone, disabled })}
      {phone && secondary?.length ? (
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
