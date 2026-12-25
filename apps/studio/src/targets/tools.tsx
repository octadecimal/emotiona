import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import { useRef, useState } from "react";
import type { LinesDraft } from "../model/lines-draft";
import type { EditorProps } from "../model/registry";
import { ChevronDownIcon, StrokeIcon } from "../stage-kit/icons";
import { GameSynthesisPanel } from "./game-synthesis-panel";
import { MaximumReturnControl } from "./maximum-return-control";
import { FreeSpinsRoundExample } from "./round-partition-view";
import { prepareTargetOptimization } from "./tools-state";
import { DraftPopover, useDismissable } from "../stage-kit/dismissal";

const toolTitles = {
  synthesis: "Synthesize matching game",
  "maximum-return": "Maximum return",
  example: "Free Spins example",
};
type Tool = keyof typeof toolTitles;

export function TargetTools({
  draft,
  available,
  openStage,
  openPlaytest,
  phone,
  disabled,
}: EditorProps<LinesDraft> & { phone: boolean; disabled: boolean }) {
  const [active, setActive] = useState<Tool | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const openingDialog = useRef(false);
  const toolOpen = useDismissable(active !== null, () => setActive(null));

  function openTool(next: Tool) {
    openingDialog.current = true;
    setActive(next);
  }

  return (
    <>
      <DraftPopover>
        <Popover.Trigger
          ref={trigger}
          className={`button button-secondary${phone ? " button-icon" : ""}`}
          aria-label="Tools"
          disabled={disabled}
        >
          <StrokeIcon size={phone ? 18 : 14}>
            <path d="M4 7h16M4 12h16M4 17h10" />
          </StrokeIcon>
          {!phone && (
            <>
              Tools <ChevronDownIcon />
            </>
          )}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            className="studio-preview ui-menu studio-stage-actions-menu"
            aria-label="Targets tools"
            side={phone ? "top" : "bottom"}
            align={phone ? "start" : "end"}
            sideOffset={8}
            onCloseAutoFocus={(event) => {
              if (openingDialog.current) {
                event.preventDefault();
                openingDialog.current = false;
              }
            }}
          >
            <Popover.Close
              className="ui-menu-item"
              disabled={disabled}
              onClick={() => openTool("synthesis")}
            >
              Synthesize matching game
            </Popover.Close>
            {available.includes("optimize") && (
              <Popover.Close
                className="ui-menu-item"
                disabled={disabled}
                onClick={() => {
                  prepareTargetOptimization(draft);
                  openStage("optimize");
                }}
              >
                Optimize to target
              </Popover.Close>
            )}
            <Popover.Close
              className="ui-menu-item"
              disabled={disabled}
              onClick={() => openTool("maximum-return")}
            >
              Maximum return policy
            </Popover.Close>
            {openPlaytest && (
              <Popover.Close
                className="ui-menu-item"
                disabled={disabled}
                onClick={() =>
                  openPlaytest({
                    fromStage: "targets",
                    source: "natural-draft",
                  })
                }
              >
                Playtest game
              </Popover.Close>
            )}
            <Popover.Close
              className="ui-menu-item"
              onClick={() => openTool("example")}
            >
              Free Spins example
            </Popover.Close>
          </Popover.Content>
        </Popover.Portal>
      </DraftPopover>
      <Dialog.Root
        open={toolOpen}
        onOpenChange={(open) => {
          if (!open) setActive(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay
            className="ui-scrim ui-confirm-scrim"
            data-studio-dialog=""
          />
          <Dialog.Content
            className="studio-preview ui-dialog ui-dialog-sheet studio-target-tool-dialog"
            data-tool={active ?? undefined}
            data-studio-dialog=""
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              trigger.current?.focus();
            }}
          >
            <div className="studio-target-tool-head">
              <Dialog.Title className="ui-heading">
                {active && toolTitles[active]}
              </Dialog.Title>
              <Dialog.Close className="button button-secondary">
                {active === "example" ? "Close example" : "Done"}
              </Dialog.Close>
            </div>
            {active === "synthesis" ? (
              <GameSynthesisPanel
                draft={draft}
                pending={disabled}
                available={available}
                openStage={(stage) => {
                  setActive(null);
                  openStage(stage);
                }}
                openPlaytest={
                  openPlaytest &&
                  ((options) => {
                    setActive(null);
                    openPlaytest(options);
                  })
                }
                startWithProposal
              />
            ) : active === "maximum-return" ? (
              <MaximumReturnControl draft={draft} disabled={disabled} />
            ) : active === "example" ? (
              <FreeSpinsRoundExample />
            ) : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
