import { useLayoutEffect, useRef, useState } from "react";

const stickyHeight = "--studio-preview-sticky-height";

/**
 * Keeps the Studio header and stage navigation sticky and condensed while the
 * page is scrolled. The slot keeps the expanded height so shrinking never moves
 * the page, and the visible chrome height is published for scroll padding and
 * the sticky utility panel.
 */
export function useStickyChrome(visible: boolean, stage: string | undefined) {
  const slot = useRef<HTMLDivElement>(null);
  const chrome = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  const condensedRef = useRef(false);
  const [condensed, setCondensed] = useState(false);

  useLayoutEffect(() => {
    if (!visible) return;
    function readScroll() {
      const offset = window.scrollY;
      const next = condensedRef.current ? offset >= 4 : offset > 24;
      if (next === condensedRef.current) return;
      condensedRef.current = next;
      setCondensed(next);
    }
    readScroll();
    window.addEventListener("scroll", readScroll, { passive: true });
    window.addEventListener("pageshow", readScroll);
    return () => {
      window.removeEventListener("scroll", readScroll);
      window.removeEventListener("pageshow", readScroll);
    };
  }, [visible]);

  useLayoutEffect(() => {
    const element = chrome.current;
    const lock = slot.current;
    if (!visible || !element || !lock) return;
    const root = document.documentElement;
    function measure() {
      const height = element?.offsetHeight ?? 0;
      root.style.setProperty(stickyHeight, `${height}px`);
      root.style.setProperty(
        "scroll-padding-top",
        `calc(var(${stickyHeight}) + 8px)`,
      );
      // Lock only the settled expanded height. The ref can lead the DOM by one
      // render, and mid-transition heights would move the page while growing.
      if (element?.dataset["condensed"] !== "false") return;
      if (element.getAnimations?.({ subtree: true }).length) return;
      lock?.style.setProperty("height", `${height}px`);
    }
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    observer?.observe(element);
    element.addEventListener("transitionend", measure);
    return () => {
      observer?.disconnect();
      element.removeEventListener("transitionend", measure);
      root.style.removeProperty(stickyHeight);
      root.style.removeProperty("scroll-padding-top");
    };
  }, [visible]);

  // Keep the current stage inside a horizontally scrolling stage row without
  // scrollIntoView, which can move the document.
  useLayoutEffect(() => {
    const row = nav.current;
    const current = row?.querySelector<HTMLElement>("[aria-current]");
    if (!row || !current || row.scrollWidth <= row.clientWidth) return;
    const rowBox = row.getBoundingClientRect();
    const box = current.getBoundingClientRect();
    const start = box.left - rowBox.left + row.scrollLeft;
    const end = start + box.width;
    if (start < row.scrollLeft) row.scrollLeft = start;
    else if (end > row.scrollLeft + row.clientWidth)
      row.scrollLeft = end - row.clientWidth;
  }, [condensed, stage]);

  return { slot, chrome, nav, condensed };
}
