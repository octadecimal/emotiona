import { menuItemClassName, menuClassName } from "@slotbench/ui/menu";
import { buttonClassName, Button } from "@slotbench/ui/button";
import * as Popover from "@radix-ui/react-popover";
import { useLayoutEffect } from "react";
import { signal, useStudioValue } from "../../model/draft";
import type { PendingEditRegistration, StudioDraft } from "../../model/draft";
import type {
  EditorProps,
  Stage,
  StudioRegistry,
  StageAction,
  StageActions,
} from "../../model/registry";
import { ShellArrowIcon, ShellMoreIcon } from "./icons";
import { DraftPopover } from "../../stage-kit/dismissal";

export function pendingTourBlockedMessage(
  pendingEdit: PendingEditRegistration | undefined,
  /** Says first how to get back to the edit's buttons. */
  lead = "",
): string {
  const message = tourBlockedSteps(pendingEdit);
  return lead
    ? `${lead}${message.charAt(0).toLowerCase()}${message.slice(1)}`
    : message;
}

function tourBlockedSteps(
  pendingEdit: PendingEditRegistration | undefined,
): string {
  if (!pendingEdit) {
    return "Apply or discard your pending inspector edit before starting a tour.";
  }
  return pendingEdit.apply
    ? `Use ${pendingEdit.apply.label} or ${pendingEdit.discard.label} for your pending ${pendingEdit.name} edit before starting a tour.`
    : `Use ${pendingEdit.discard.label} for your pending ${pendingEdit.name} edit before starting a tour.`;
}

export function hasPendingEditRecovery<Draft>(
  registry: StudioRegistry<Draft>,
  { draft, available }: Pick<EditorProps<Draft>, "draft" | "available">,
): boolean {
  if (!draft.pending.get()) return false;
  const pendingStage = draft.pendingEditor();
  if (!pendingStage || !available.includes(pendingStage)) return false;
  return (
    draft.pendingEdit.get()?.stage === pendingStage ||
    registry.editors[pendingStage]?.ownsPendingEdit?.(draft) === true
  );
}

export function hasStagePendingRecovery<Draft>(
  registry: StudioRegistry<Draft>,
  {
    draft,
    stage,
    available,
  }: Pick<EditorProps<Draft>, "draft" | "stage" | "available">,
): boolean {
  return (
    stage !== undefined &&
    draft.pendingEditor() === stage &&
    hasPendingEditRecovery(registry, { draft, available })
  );
}

export function PendingEditActions<Draft>({
  draft,
  pendingEdit,
  dockRecovery = false,
  onResolve,
  onReject,
}: {
  draft: StudioDraft<Draft>;
  pendingEdit: PendingEditRegistration;
  dockRecovery?: boolean;
  onResolve?: () => void;
  onReject?: (pendingEdit: PendingEditRegistration) => void;
}) {
  const { apply, discard, name } = pendingEdit;
  return (
    <div
      className={
        dockRecovery
          ? "studio-shell-dock studio-rule-recovery-dock"
          : "studio-pending-rule-actions"
      }
      role="group"
      aria-label={`Pending ${name} actions`}
    >
      {apply?.disabled && apply.reason && <p role="status">{apply.reason}</p>}
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          draft.discardPending();
          if (!draft.pending.get()) onResolve?.();
        }}
      >
        {discard.label}
      </Button>
      {apply && (
        <Button
          type="button"
          variant="primary"
          disabled={apply.disabled}
          onClick={() => {
            const applied = apply.run();
            if (applied && !draft.pending.get()) {
              onResolve?.();
            } else if (!applied) {
              onReject?.(pendingEdit);
            }
          }}
        >
          {apply.label}
        </Button>
      )}
    </div>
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
  const disabled = (action: StageAction) =>
    action.whilePending ? action : { ...action, disabled: true };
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
  dockRecovery = false,
  onResolve,
  onReject,
}: {
  registry: StudioRegistry<Draft>;
  editorProps: EditorProps<Draft>;
  phone: boolean;
  visible: boolean;
  playtest: boolean;
  recover?: boolean;
  dockRecovery?: boolean;
  onResolve?: () => void;
  onReject?: (pendingEdit: PendingEditRegistration) => void;
}) {
  const { draft } = editorProps;
  useStudioValue(draft.mode);
  useStudioValue(draft.selection);
  const pending = useStudioValue(draft.pending);
  const pendingEdit = useStudioValue(draft.pendingEdit);
  useStudioValue(draft.revision);
  useStageActionState(
    registry,
    draft,
    playtest ? undefined : editorProps.stage,
  );
  const recovery = hasStagePendingRecovery(registry, editorProps);
  const registeredRecovery =
    recover &&
    recovery &&
    pendingEdit !== undefined &&
    pendingEdit.stage === editorProps.stage
      ? pendingEdit
      : undefined;
  const actions =
    playtest || recovery !== recover || registeredRecovery
      ? undefined
      : resolveStageActions(registry, editorProps);
  // Playtest renders its stateful Spin and Auto controls in the same dock.
  const docked = playtest || Boolean(actions) || Boolean(registeredRecovery);
  useLayoutEffect(() => {
    if ((recover && !dockRecovery) || !phone || !visible) return;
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
  }, [phone, visible, docked, playtest, recover, dockRecovery]);
  if (registeredRecovery) {
    return (
      <PendingEditActions
        draft={draft}
        pendingEdit={registeredRecovery}
        dockRecovery={dockRecovery}
        {...(onResolve ? { onResolve } : {})}
        {...(onReject ? { onReject } : {})}
      />
    );
  }
  return actions ? (
    <ActionSlot
      actions={actions}
      phone={phone && !recover}
      disabled={pending}
      recover={recover}
      dockRecovery={dockRecovery}
      onAction={(action) => {
        action.onClick();
        if (recover && !draft.pending.get()) onResolve?.();
      }}
    />
  ) : null;
}

function Secondary({
  action,
  phone,
  onAction,
}: {
  action: StageAction;
  phone: boolean;
  onAction: (action: StageAction) => void;
}) {
  const button = (
    <button
      type="button"
      className={
        phone
          ? menuItemClassName()
          : action.quiet
            ? buttonClassName({ className: "studio-action-quiet" })
            : buttonClassName({ variant: "secondary" })
      }
      disabled={action.disabled}
      data-tour={action.tourId}
      onClick={() => onAction(action)}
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
  dockRecovery,
  onAction,
}: {
  actions: StageActions;
  phone: boolean;
  disabled: boolean;
  recover: boolean;
  dockRecovery: boolean;
  onAction: (action: StageAction) => void;
}) {
  const { primary, accessory, running } = actions;
  const secondary = actions.secondary?.filter((action): action is StageAction =>
    Boolean(action && (!phone || !action.desktopOnly)),
  );
  const buttons = secondary?.map((action) => (
    <Secondary
      key={action.label}
      action={action}
      phone={phone}
      onAction={onAction}
    />
  ));
  return (
    <div
      className={
        recover
          ? dockRecovery
            ? "studio-shell-dock studio-rule-recovery-dock"
            : "studio-pending-rule-actions"
          : phone
            ? "studio-shell-dock"
            : "studio-shell-actions"
      }
      role={recover ? "group" : undefined}
      aria-label={recover ? "Pending win rule actions" : undefined}
    >
      {recover && primary.disabled && (
        <p role="status">
          Enter a whole number from 0 to 65,535 for Priority in Rule settings,
          under Advanced.
        </p>
      )}
      {accessory?.({ phone, disabled })}
      {phone && secondary?.length ? (
        <DraftPopover>
          <Popover.Trigger
            className={buttonClassName({ variant: "secondary", icon: true })}
            aria-label="Stage actions"
          >
            <ShellMoreIcon />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              className={menuClassName(
                "studio-preview studio-stage-actions-menu",
              )}
              aria-label="Stage actions"
              side="top"
              align="start"
              sideOffset={8}
            >
              {buttons}
            </Popover.Content>
          </Popover.Portal>
        </DraftPopover>
      ) : (
        buttons
      )}
      <button
        type="button"
        className={
          running
            ? buttonClassName({ variant: "secondary" })
            : buttonClassName({ variant: "primary" })
        }
        data-tour={primary.tourId}
        aria-describedby={primary.describedBy}
        disabled={primary.disabled}
        onClick={() => onAction(primary)}
      >
        {primary.label}
        {primary.icon}
      </button>
    </div>
  );
}
