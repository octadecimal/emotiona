import { act, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { expect, it, vi } from "vitest";
import { ShareFrame } from "./share-frame";

function Page({
  open,
  restoreFocus,
}: {
  open: boolean;
  restoreFocus: () => void;
}) {
  const content = useRef<HTMLDivElement>(null);
  return (
    <>
      <input aria-label="Pending edit" />
      {open && (
        <ShareFrame
          content={content}
          heading="Share"
          onClose={() => {}}
          restoreFocus={restoreFocus}
        >
          <button type="button">Review edit</button>
        </ShareFrame>
      )}
    </>
  );
}

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 10)));

it("returns focus when it closes, unless something else took it", async () => {
  const restoreFocus = vi.fn();
  const view = render(<Page open restoreFocus={restoreFocus} />);
  view.rerender(<Page open={false} restoreFocus={restoreFocus} />);
  await settle();
  expect(restoreFocus).toHaveBeenCalledOnce();

  view.rerender(<Page open restoreFocus={restoreFocus} />);
  view.rerender(<Page open={false} restoreFocus={restoreFocus} />);
  screen.getByLabelText("Pending edit").focus();
  await settle();
  expect(screen.getByLabelText("Pending edit")).toHaveFocus();
  expect(restoreFocus).toHaveBeenCalledOnce();
});
