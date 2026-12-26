import * as Popover from "@radix-ui/react-popover";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, useState } from "react";
import { expect, it, vi } from "vitest";
import { ConfirmDialog } from "./draft-confirm-dialog";
import { DraftLayers, DraftPopover, useDismissable } from "./dismissal";

const closed = vi.fn();
function Layer() {
  const [open, setOpen] = useState(true);
  const shown = useDismissable(open, () => {
    closed();
    setOpen(false);
  });
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {shown && <p>Layer</p>}
    </>
  );
}

it("closes once for each dismissal, and can open again", async () => {
  const user = userEvent.setup();
  closed.mockClear();
  const page = (dismissals: number) => (
    <DraftLayers value={{ dismissals, covered: false }}>
      <Layer />
    </DraftLayers>
  );
  const { rerender } = render(page(3));
  expect(screen.getByText("Layer")).toBeVisible();
  rerender(page(4));
  expect(screen.queryByText("Layer")).toBeNull();
  expect(closed).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Open" }));
  expect(screen.getByText("Layer")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Open" }));
  rerender(page(4));
  expect(closed).toHaveBeenCalledOnce();
});

it("hides while something covers the draft, without closing", () => {
  closed.mockClear();
  const page = (covered: boolean) => (
    <DraftLayers value={{ dismissals: 0, covered }}>
      <Layer />
    </DraftLayers>
  );
  const { rerender } = render(page(true));
  expect(screen.queryByText("Layer")).toBeNull();
  rerender(page(false));
  expect(screen.getByText("Layer")).toBeVisible();
  expect(closed).not.toHaveBeenCalled();
});

it("closes a popover and a question on a stage that Back also hid", async () => {
  const user = userEvent.setup();
  const cancel = vi.fn();
  function Page({
    dismissals,
    hidden,
  }: {
    dismissals: number;
    hidden: boolean;
  }) {
    const [asking, setAsking] = useState(false);
    return (
      <DraftLayers value={{ dismissals, covered: false }}>
        <Activity mode={hidden ? "hidden" : "visible"}>
          <DraftPopover>
            <Popover.Trigger>Filter</Popover.Trigger>
            <Popover.Portal>
              <Popover.Content>
                <button type="button" onClick={() => setAsking(true)}>
                  Ask
                </button>
              </Popover.Content>
            </Popover.Portal>
          </DraftPopover>
          <ConfirmDialog
            open={asking}
            title="Sure?"
            description="It is permanent."
            confirmLabel="Yes"
            pending
            onConfirm={() => {}}
            onCancel={() => {
              cancel();
              setAsking(false);
            }}
          />
        </Activity>
      </DraftLayers>
    );
  }
  const { rerender } = render(<Page dismissals={0} hidden={false} />);
  await user.click(screen.getByRole("button", { name: "Filter" }));
  await user.click(await screen.findByRole("button", { name: "Ask" }));
  expect(await screen.findByRole("alertdialog")).toBeVisible();
  rerender(<Page dismissals={1} hidden />);
  rerender(<Page dismissals={1} hidden={false} />);
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(cancel).toHaveBeenCalledOnce();
});
