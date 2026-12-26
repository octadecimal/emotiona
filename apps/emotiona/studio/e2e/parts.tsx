import "@fontsource-variable/inter";
import { createRoot } from "react-dom/client";
import { Button, IconButton } from "@slotbench/ui/button";
import { Chip, chipClassName, Dot } from "@slotbench/ui/chip";
import { ConfirmDialog, Dialog } from "@slotbench/ui/dialog";
import { EmptyState } from "@slotbench/ui/empty-state";
import { ErrorState } from "@slotbench/ui/error-state";
import { Field, SelectField, TextAreaField } from "@slotbench/ui/field";
import { FieldError } from "@slotbench/ui/field-error";
import {
  Menu,
  MenuContent,
  MenuDivider,
  MenuItem,
  MenuKey,
  MenuTrigger,
} from "@slotbench/ui/menu";
import {
  Panel,
  PanelBody,
  PanelFooter,
  PanelHeader,
} from "@slotbench/ui/panel";
import { Segmented } from "@slotbench/ui/segmented";
import { Skeleton } from "@slotbench/ui/skeleton";
import { Status, StatusRow } from "@slotbench/ui/status";
import { Tabs } from "@slotbench/ui/tabs";
import { Toast } from "@slotbench/ui/toast";
import { Toggle } from "@slotbench/ui/toggle";

const query = new URLSearchParams(location.search);
const main = document.querySelector("main")!;
if (query.has("studio")) {
  await import("../src/styles.css");
  await import("../src/studio/shell.css");
  main.className = "studio-preview";
} else {
  await import("./standalone.css");
}

const noop = () => undefined;
const choices = {
  ariaLabel: "Size",
  options: [
    { value: "s", label: "Small" },
    { value: "m", label: "Medium" },
    { value: "l", label: "Large", disabled: true },
  ],
  value: "s",
  onChange: noop,
};
// New game and confirmation dialogs mark both portal elements this way.
const marker = { "data-studio-dialog": query.has("studio") ? "" : undefined };
const dialog = {
  open: true,
  title: "Remove?",
  description: "Check first.",
  dialogProps: marker,
  backdropProps: marker,
};

function Parts() {
  switch (query.get("surface")) {
    case "menu":
      return (
        <Menu open onOpenChange={noop}>
          <MenuTrigger asChild>
            <Button>Menu</Button>
          </MenuTrigger>
          <MenuContent className={main.className}>
            <MenuItem>
              Save<MenuKey>S</MenuKey>
            </MenuItem>
            <MenuDivider />
            <MenuItem disabled>Delete</MenuItem>
          </MenuContent>
        </Menu>
      );
    case "dialog":
      return (
        <Dialog {...dialog} onOpenChange={noop}>
          <Button>Close</Button>
        </Dialog>
      );
    case "confirm":
      return (
        <ConfirmDialog
          {...dialog}
          error="Try again"
          confirmLabel="Remove"
          onConfirm={noop}
          onCancel={noop}
        />
      );
    default:
      return (
        <>
          <Button>Quiet</Button>
          <Button variant="primary">Save</Button>
          <Button variant="secondary">Cancel</Button>
          <Button variant="danger">Delete</Button>
          <Button variant="primary" disabled>
            Disabled
          </Button>
          <IconButton label="Add">+</IconButton>
          <Button size="small">Small</Button>
          <div className="wrap-fixture" style={{ display: "grid", width: 100 }}>
            <Button wrap>Wrap a quiet label</Button>
            <Button wrap variant="primary">
              Wrap a primary label
            </Button>
            <Button wrap variant="secondary">
              Wrap a secondary label
            </Button>
            <Button wrap size="small">
              Wrap a small label
            </Button>
            <Button wrap>
              <svg
                width="12"
                height="12"
                viewBox="0 0 12 12"
                aria-hidden="true"
              >
                <circle cx="6" cy="6" r="5" />
              </svg>
              Wrap a label with an icon
            </Button>
          </div>
          <Field aria-label="Name" />
          <Field aria-label="Count" type="number" aria-invalid="true" />
          <Field disabled aria-label="Locked" />
          <SelectField aria-label="Choice">
            <option>One</option>
          </SelectField>
          <TextAreaField aria-label="Notes" />
          <Toggle aria-label="On" checked />
          <Toggle aria-label="Off" checked={false} disabled />
          <Segmented {...choices} />
          <Tabs {...choices} tabsId="sizes" appearance="underline" />
          <Panel>
            <PanelHeader>
              <span className="ui-heading">Title</span>
            </PanelHeader>
            <PanelBody style={{ display: "flex", flexWrap: "wrap" }}>
              <Chip>
                <Dot />
                Idle
              </Chip>
              <Chip variant="attention">Warning</Chip>
              <Chip variant="good">Ready</Chip>
              <Chip variant="outline">New</Chip>
              <Chip variant="danger">Failed</Chip>
              <button className={chipClassName()}>Filter</button>
              <button className={chipClassName()} aria-pressed="true">
                Selected
              </button>
              <button className={chipClassName()} disabled>
                Locked
              </button>
            </PanelBody>
            <PanelFooter>
              <p>Note</p>
            </PanelFooter>
          </Panel>
          <Status status="skipped" />
          <StatusRow status="passed" label="Check" value="Done" />
          <FieldError>Invalid</FieldError>
          <EmptyState
            title="Empty"
            description="No games"
            icon={<Dot />}
            actions={<Button>Add</Button>}
          />
          <ErrorState title="Failed" description="Try again" onRetry={noop} />
          <Skeleton rows={1} delayMs={0} />
          <Toast message="Saved" onDismiss={noop} />
        </>
      );
  }
}
createRoot(main).render(<Parts />);
