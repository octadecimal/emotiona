import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { orchardLines } from "../model/lines-starter";
import { resetToasts, ToastHost } from "@slotbench/ui/toast";
import type { LibraryClient } from "./client";
import { LibraryControls } from "./library";

afterEach(resetToasts);

it("says when removing a template failed after the library closed", async () => {
  const user = userEvent.setup();
  let fail = () => {};
  const list = vi.fn(() => Promise.resolve([{ id: "one", title: "Mine" }]));
  const client = {
    list,
    read: () =>
      Promise.resolve({
        value: orchardLines,
        title: "Mine",
        origin: "Studio draft",
      }),
    remove: () =>
      new Promise<void>((_, reject) => {
        fail = () => reject(new Error("The server is busy."));
      }),
  } as unknown as LibraryClient;
  render(<ToastHost />);
  const view = render(
    <LibraryControls
      client={client}
      onOpening={() => new AbortController().signal}
      open={() => Promise.resolve()}
    />,
  );
  await screen.findByRole("option", { name: "Mine" });
  await user.selectOptions(screen.getByLabelText("Saved template"), "one");
  await user.click(screen.getByRole("button", { name: "Preview template" }));
  await user.click(
    await screen.findByRole("button", { name: "Remove template" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Confirm template removal" }),
  );
  view.unmount();
  await act(async () => {
    fail();
    await Promise.resolve();
  });
  screen.getByText("Removing the template didn’t finish. The server is busy.");
});

it.each(["removing", "saving"])(
  "says nothing when only the list fails after %s a template",
  async (change) => {
    const user = userEvent.setup();
    let fail = () => {};
    let lists = 0;
    const client = {
      list: () =>
        lists++
          ? new Promise((_, reject) => {
              fail = () => reject(new Error("The server is busy."));
            })
          : Promise.resolve([{ id: "one", title: "Mine" }]),
      read: () =>
        Promise.resolve({
          value: orchardLines,
          title: "Mine",
          origin: "Studio draft",
        }),
      remove: () => Promise.resolve(),
      saveRevision: () => Promise.resolve(),
    } as unknown as LibraryClient;
    render(<ToastHost />);
    const view = render(
      <LibraryControls
        client={client}
        shared={{ gameId: "game", revisionId: "revision", title: "Theirs" }}
        onOpening={() => new AbortController().signal}
        open={() => Promise.resolve()}
      />,
    );
    await screen.findByRole("option", { name: "Mine" });
    if (change === "saving")
      await user.click(
        screen.getByRole("button", {
          name: "Save shared revision as template",
        }),
      );
    else {
      await user.selectOptions(screen.getByLabelText("Saved template"), "one");
      await user.click(
        screen.getByRole("button", { name: "Preview template" }),
      );
      await user.click(
        await screen.findByRole("button", { name: "Remove template" }),
      );
      await user.click(
        screen.getByRole("button", { name: "Confirm template removal" }),
      );
    }
    expect(lists).toBe(2);
    view.unmount();
    await act(async () => {
      fail();
      await Promise.resolve();
    });
    expect(screen.queryByText(/didn’t finish/u)).toBeNull();
  },
);
