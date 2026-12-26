/**
 * What is wrong with the workspace's layout, one line for each element: the
 * page or a box scrolls sideways, something sticks out of its column or its
 * parent, a text does not fit, or two of them cover each other. Looks at the
 * workspace beside the pinned chat, or `inChat` at the column itself. Runs in
 * the page.
 */
export function layoutFaults(inChat = false): string[] {
  const faults: string[] = [];
  const name = (element: Element) =>
    `${element.tagName.toLowerCase()}.${[...element.classList].join(".")}`;
  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth) faults.push("the page scrolls");

  const column = document.querySelector(".studio-chat-column");
  const inspector = document.querySelector(".studio-preview-panel");
  const main = document.querySelector(".studio-shell-main");
  if (!column || !main) return ["no pinned column"];
  const left = column.getBoundingClientRect().left;
  for (const beside of [main, inspector])
    if (beside && beside.getBoundingClientRect().right > left + 1)
      faults.push(`${name(beside)} reaches under the chat`);

  const beside = inspector ? [main, inspector] : [main];
  const skipped = inChat
    ? ".studio-preview-sr-only, svg *"
    : ".studio-chat-anchor, .studio-preview-sr-only, svg *";
  for (const area of inChat ? [column] : beside) {
    const edge = area.getBoundingClientRect();
    const texts: [Element, DOMRect][] = [];
    for (const element of area.querySelectorAll("*")) {
      if (
        element.closest(skipped) ||
        !element.checkVisibility({ visibilityProperty: true })
      )
        continue;
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      if (box.width <= 1 || !box.height) continue;
      // The chat names its sources and models, so none may be cut short.
      if (
        inChat &&
        style.textOverflow === "ellipsis" &&
        element.scrollWidth > element.clientWidth
      )
        faults.push(`${name(element)} is cut short`);
      const wider = element.scrollWidth > element.clientWidth + 2;
      const scrolls = ["auto", "scroll"].includes(style.overflowX);
      if (wider && scrolls) faults.push(`${name(element)} scrolls sideways`);

      const placed = ["absolute", "fixed"].includes(style.position);
      let clipped = false;
      for (
        let parent = element.parentElement;
        parent && parent !== area;
        parent = parent.parentElement
      )
        if (getComputedStyle(parent).overflowX !== "visible") clipped = true;
      if (!clipped && !placed) {
        if (box.right > edge.right + 1 || box.left < edge.left - 1)
          faults.push(`${name(element)} leaves its column`);
      }
      const parent = element.parentElement;
      if (
        parent &&
        parent !== area &&
        !placed &&
        getComputedStyle(parent).overflowX === "visible"
      ) {
        const outer = parent.getBoundingClientRect();
        if (
          outer.width > 1 &&
          (box.right > outer.right + 4 || box.left < outer.left - 4)
        )
          faults.push(`${name(element)} leaves ${name(parent)}`);
      }
      // A row of fixed height, whose wrapped text runs out of its foot or head.
      // One line is left alone: icons and small controls overhang by design.
      if (
        parent &&
        parent !== area &&
        !placed &&
        !element.children.length &&
        getComputedStyle(parent).overflowY === "visible"
      ) {
        const lines = document.createRange();
        lines.selectNodeContents(element);
        const tops = new Set(
          [...lines.getClientRects()].map((line) => Math.round(line.top)),
        );
        const outer = parent.getBoundingClientRect();
        if (
          tops.size > 1 &&
          (box.bottom > outer.bottom + 1 || box.top < outer.top - 1)
        )
          faults.push(`${name(element)} spills out of ${name(parent)}`);
      }

      const isText =
        element.matches("button, input, select, a, th, td, label, dt, dd, p") ||
        (!element.children.length && element.textContent.trim() !== "");
      if (!isText) continue;
      if (wider && element.clientWidth && style.overflowX === "visible")
        faults.push(`${name(element)} does not fit its text`);
      if (!clipped && !placed && style.position !== "sticky")
        texts.push([element, box]);
    }
    // Sorted by top, so a text is compared only with those level with it.
    texts.sort(([, a], [, b]) => a.top - b.top);
    texts.forEach(([first, a], index) => {
      for (let next = index + 1; next < texts.length; next += 1) {
        const [second, b] = texts[next] ?? [first, a];
        if (b.top >= a.bottom - 2) break;
        if (first.contains(second) || second.contains(first)) continue;
        const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (width > 2 && height > 2)
          faults.push(`${name(first)} covers ${name(second)}`);
      }
    });
  }
  return [...new Set(faults)];
}
