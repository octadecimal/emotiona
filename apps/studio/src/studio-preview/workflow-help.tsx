import * as Dialog from "@radix-ui/react-dialog";
import "../help/studio-help.css";
import { HelpIcon } from "./icons";
import { stages, type Stage } from "./registry";

const help: Record<Stage, readonly string[]> = {
  game: [
    "Edit symbols, reels, paylines, awards and features. Preview or test a round before setting payout targets.",
    "Use Undo and Redo for applied edits. Save the draft to return after refresh. Name a revision in Saved history to preserve a baseline or fork a private copy.",
  ],
  targets: [
    "Allocate probability to losing rounds, ranges and exact payouts. Review coverage and unresolved allocations before generating.",
    "Open Optimize to compare changes against the current draft, or continue directly to Generate. Review complete-round targets here before consenting to a payout-only search.",
  ],
  optimize: [
    "Choose a search scope and run a comparison. Review the proposed changes and natural odds before applying a candidate.",
    "Applying a fit changes the current draft in one edit. Undo fit restores the previous draft. Continue to Generate with either version.",
  ],
  generate: [
    "Start search freezes the current game and payout plan. Pause job preserves progress. Use Resume job to continue the same search from its checkpoint.",
    "Select a retained result in Saved results and open Analyze. Starting another search keeps your selection until you select a different result.",
  ],
  analyze: [
    "Review the selected run’s frozen evidence. In Features, inspect an entry or retrigger in its recorded round. Compare Runs can open a second retained result alongside it.",
    "Parameter Sweep tests one unlocked award on the current draft. For a tied award, clear Keep equal awards tied in its Paytable inspector first. Adopting a point is a separate draft edit that you can undo.",
  ],
  export: [
    "Readiness checks the selected run and its frozen inputs. Review the package and step through a recorded round before downloading.",
    "Verified packages require complete coverage and valid replay evidence. Draft edits, forks and experiments leave the original run available for export.",
  ],
};

export function WorkflowHelp({ stage }: { stage: Stage }) {
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <button
          type="button"
          className="studio-preview-tool-button"
          aria-label="Help"
          data-tooltip="Help"
        >
          <HelpIcon className="studio-preview-tool-icon" />
          <span className="studio-preview-tool-label">Help</span>
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className="dialog-card studio-help-dialog"
          aria-describedby={undefined}
        >
          <div className="studio-help-heading">
            <Dialog.Title className="dialog-title">
              {stages[stage]} help
            </Dialog.Title>
            <Dialog.Close className="button button-quiet" type="button">
              Close
            </Dialog.Close>
          </div>
          <div className="studio-help-guide" tabIndex={0}>
            {help[stage].map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
