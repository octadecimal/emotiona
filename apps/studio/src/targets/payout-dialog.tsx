import * as Dialog from "@radix-ui/react-dialog";
import type { RefObject } from "react";
import {
  inspectPayoutDraft,
  selectFittedQuotas,
  startExplicitQuotas,
} from "./payout-draft";
import type { PayoutDraft } from "./payout-draft";
import { PayoutEditor } from "./payout-editor";

export type PayoutEditPhase = "editing" | "settled";

export function PayoutDialog({
  draft,
  pending,
  failure,
  retry,
  trigger,
  onChange,
  onCancel,
  onApply,
  onRetry,
}: {
  draft: PayoutDraft;
  pending: boolean;
  failure: string | undefined;
  retry: boolean;
  trigger: RefObject<HTMLButtonElement | null>;
  onChange: (draft: PayoutDraft, phase: PayoutEditPhase) => void;
  onCancel: () => void;
  onApply: () => void;
  onRetry: () => void;
}) {
  const view = inspectPayoutDraft(draft);

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay payout-dialog-overlay" />
        <Dialog.Content
          className="payout-dialog"
          aria-modal="true"
          data-payout-dialog
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus({ preventScroll: true });
          }}
          onEscapeKeyDown={(event) => {
            // The Radix listener runs before the slider handles Escape.
            if (
              event.target instanceof Element &&
              event.target.closest(".payout-slider")
            ) {
              event.preventDefault();
            }
          }}
        >
          <div className="payout-dialog-header">
            <Dialog.Title>Configure payouts</Dialog.Title>
            <Dialog.Description>
              Review the effect of draw odds and retained quotas before applying
              them to Targets.
            </Dialog.Description>
          </div>
          <div className="payout-dialog-scroll">
            <button
              className="button button-secondary payout-dialog-mode"
              type="button"
              disabled={view.quotaBalance === null && !view.canStartExplicit}
              onClick={() =>
                onChange(
                  view.quotaBalance === null
                    ? startExplicitQuotas(draft)
                    : selectFittedQuotas(draft),
                  "settled",
                )
              }
            >
              {view.quotaBalance === null
                ? "Use explicit quotas"
                : "Use fitted quotas"}
            </button>
            <PayoutEditor draft={draft} onDraftChange={onChange} />
          </div>
          <div className="payout-dialog-footer">
            <div className="payout-dialog-status">
              {failure ? (
                <>
                  <p role="alert">{failure}</p>
                  {retry && (
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={onRetry}
                    >
                      Retry plan
                    </button>
                  )}
                </>
              ) : (
                <p role="status">
                  {pending
                    ? "Validating plan…"
                    : view.spec
                      ? "Ready to review in Targets"
                      : "Correct the payout fields to apply."}
                </p>
              )}
            </div>
            <div className="payout-dialog-actions">
              <Dialog.Close className="button button-secondary">
                Cancel
              </Dialog.Close>
              <button
                type="button"
                className="button button-primary"
                disabled={!view.spec}
                onClick={onApply}
              >
                Apply
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
