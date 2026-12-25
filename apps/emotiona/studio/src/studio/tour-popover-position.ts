const actionButtons = [
  ".studio-shell-actions button",
  ".studio-pending-rule-actions button",
  ".studio-preview-notice button",
].join(",");

// Below this the popover is no use, so it covers a button instead.
const minHeight = 120;

/** Whether another layer, such as the floating Inspector, hides all of it. */
function isHidden(
  button: Element,
  rect: DOMRect,
  popover: HTMLElement,
): boolean {
  if (!("elementsFromPoint" in document)) return false;
  const xs = [rect.left + 2, rect.left + rect.width / 2, rect.right - 2];
  const ys = [rect.top + 2, rect.top + rect.height / 2, rect.bottom - 2];
  let sampled = false;
  for (const x of xs)
    for (const y of ys) {
      if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight)
        continue;
      sampled = true;
      const hit = document
        .elementsFromPoint(x, y)
        .find((element) => !popover.contains(element));
      // A button that ignores the pointer is hit through an ancestor.
      if (!hit || button.contains(hit) || hit.contains(button)) return false;
    }
  return sampled;
}

/** The action buttons in the popover's column that can be seen. */
function buttonsToClear(popover: HTMLElement): DOMRect[] {
  const { left, right } = popover.getBoundingClientRect();
  return [...document.querySelectorAll(actionButtons)].flatMap((button) => {
    const rect = button.getBoundingClientRect();
    return rect.width > 0 &&
      rect.height > 0 &&
      rect.right > left &&
      rect.left < right &&
      !isHidden(button, rect, popover)
      ? [rect]
      : [];
  });
}

/**
 * Puts the popover 8px under the Tour button, or under the lowest action button
 * it would cover. It reserves its greatest height, so opening All tours never
 * moves it. It stays in the window at a usable height, even over a button. With
 * `onlyDown`, it never moves back up.
 */
function placeTourPopover(
  popover: HTMLElement,
  trigger: HTMLElement,
  buttons: readonly DOMRect[],
  onlyDown: boolean,
): void {
  const heightAt = (top: number) =>
    Math.max(
      0,
      Math.min(
        Math.max(minHeight, Math.min(0.74 * window.innerHeight, 460)),
        window.innerHeight - top - 12,
      ),
    );
  const under = trigger.getBoundingClientRect().bottom + 8;
  const lowest = Math.max(under, window.innerHeight - 12 - minHeight);
  let top = Math.min(
    lowest,
    Math.max(under, onlyDown ? parseFloat(popover.style.top) || 0 : 0),
  );
  while (top < lowest) {
    const bottoms = buttons
      .filter((rect) => rect.bottom > top && rect.top < top + heightAt(top))
      .map((rect) => rect.bottom);
    if (bottoms.length === 0) break;
    top = Math.min(lowest, Math.max(...bottoms) + 8);
  }
  popover.style.top = `${top}px`;
  popover.style.maxHeight = `${heightAt(top)}px`;
}

/** Keeps the popover placed until the returned cleanup runs. */
export function keepTourPopoverPlaced(
  popover: HTMLElement,
  trigger: HTMLElement,
): () => void {
  // Where the buttons were at the last placement.
  let placedFor = "";
  let scrolledDown = false;
  let frame = 0;
  const describe = (buttons: readonly DOMRect[]) =>
    [trigger.getBoundingClientRect(), ...buttons]
      .map((rect) =>
        [rect.left, rect.top, rect.width, rect.height].map(Math.round).join(),
      )
      .join(";");
  const place = (onlyDown: boolean) => {
    const buttons = buttonsToClear(popover);
    placedFor = describe(buttons);
    placeTourPopover(popover, trigger, buttons, onlyDown);
  };
  // Edits and runs change buttons; a run's progress moves nothing.
  const check = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (describe(buttonsToClear(popover)) !== placedFor) place(scrolledDown);
    });
  };
  const inside = (node: EventTarget | null) =>
    node instanceof Node && popover.contains(node);
  const changes = new MutationObserver((records) => {
    if (!records.every((record) => inside(record.target))) check();
  });
  changes.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["class", "hidden", "style"],
  });
  const resize = () => {
    scrolledDown = false;
    place(false);
  };
  // A row scrolled back into view must not end up under the popover.
  const scroll = (event: Event) => {
    if (inside(event.target)) return;
    const before = popover.style.top;
    place(true);
    if (popover.style.top !== before) scrolledDown = true;
  };
  // A layer that slides in or out covers or uncovers buttons as it lands.
  const settle = (event: Event) => {
    if (!inside(event.target)) check();
  };
  place(false);
  window.addEventListener("resize", resize);
  document.addEventListener("scroll", scroll, { capture: true, passive: true });
  document.addEventListener("transitionend", settle, true);
  document.addEventListener("animationend", settle, true);
  return () => {
    cancelAnimationFrame(frame);
    changes.disconnect();
    window.removeEventListener("resize", resize);
    document.removeEventListener("scroll", scroll, { capture: true });
    document.removeEventListener("transitionend", settle, true);
    document.removeEventListener("animationend", settle, true);
    // The same element becomes the phone sheet, which CSS places.
    popover.style.removeProperty("top");
    popover.style.removeProperty("max-height");
  };
}
