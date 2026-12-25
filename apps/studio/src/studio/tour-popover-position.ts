const actionButtons = [
  ".studio-shell-actions button",
  ".studio-pending-rule-actions button",
  ".studio-preview-notice button",
].join(",");

/**
 * Puts the popover 8px under the Tour button, or under the lowest action button
 * it would cover. It reserves its greatest height, so opening All tours never
 * moves it. With `onlyDown`, it never moves back up.
 */
export function placeTourPopover(
  popover: HTMLElement,
  trigger: HTMLElement,
  onlyDown = false,
): void {
  const heightAt = (top: number) =>
    Math.min(0.74 * window.innerHeight, 460, window.innerHeight - top - 12);
  const { left, right } = popover.getBoundingClientRect();
  const buttons = [...document.querySelectorAll(actionButtons)]
    .map((button) => button.getBoundingClientRect())
    .filter(
      (rect) =>
        rect.width > 0 &&
        rect.height > 0 &&
        rect.right > left &&
        rect.left < right,
    );
  let top = Math.max(
    trigger.getBoundingClientRect().bottom + 8,
    onlyDown ? parseFloat(popover.style.top) || 0 : 0,
  );
  for (;;) {
    const bottoms = buttons
      .filter((rect) => rect.bottom > top && rect.top < top + heightAt(top))
      .map((rect) => rect.bottom);
    if (bottoms.length === 0) break;
    top = Math.max(...bottoms) + 8;
  }
  popover.style.top = `${top}px`;
  popover.style.maxHeight = `${Math.max(0, heightAt(top))}px`;
}

/** Keeps the popover placed until the returned cleanup runs. */
export function keepTourPopoverPlaced(
  popover: HTMLElement,
  trigger: HTMLElement,
): () => void {
  const place = () => placeTourPopover(popover, trigger);
  const push = () => placeTourPopover(popover, trigger, true);
  let frame = 0;
  // Edits and runs add, remove or hide the buttons while it is open.
  const changes = new MutationObserver((records) => {
    if (records.every((record) => popover.contains(record.target))) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(place);
  });
  changes.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["class", "hidden", "style"],
  });
  place();
  window.addEventListener("resize", place);
  // A row scrolled back into view must not end up under the popover.
  document.addEventListener("scroll", push, { capture: true, passive: true });
  return () => {
    cancelAnimationFrame(frame);
    changes.disconnect();
    window.removeEventListener("resize", place);
    document.removeEventListener("scroll", push, { capture: true });
  };
}
