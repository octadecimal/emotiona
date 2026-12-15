import { useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useStudioNavigation } from "./studio-navigation";
import "./workspace-run-nav.css";

interface RunDockProps {
  readonly children: ReactNode;
  readonly current: string;
  readonly picker: ReactNode;
  readonly runId: string | null;
}

function revealItem(rail: HTMLElement, item: HTMLElement) {
  const bounds = rail.getBoundingClientRect();
  const { left, right } = item.getBoundingClientRect();
  if (left < bounds.left) rail.scrollLeft += left - bounds.left;
  else if (right > bounds.right) rail.scrollLeft += right - bounds.right;
}

export function RunDock({ children, current, picker, runId }: RunDockProps) {
  const { runNavHost, stickyHeight } = useStudioNavigation();
  const rail = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const edge = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!runNavHost) return;
    const style = document.documentElement.style;
    const property = "--workspace-scroll-padding";
    style.setProperty(property, `${stickyHeight + 8}px`);
    return () => {
      style.removeProperty(property);
    };
  }, [runNavHost, stickyHeight]);

  useLayoutEffect(() => {
    const nav = rail.current;
    const items = track.current;
    const cue = edge.current;
    if (!nav || !items || !cue) return;

    function updateCue() {
      if (!nav || !cue) return;
      cue.toggleAttribute("data-overflow-start", nav.scrollLeft > 1);
      cue.toggleAttribute(
        "data-overflow-end",
        nav.scrollWidth - nav.clientWidth - nav.scrollLeft > 1,
      );
    }

    function revealCurrent() {
      if (!nav) return;
      const selected = nav.querySelector<HTMLElement>('[aria-current="page"]');
      if (selected) revealItem(nav, selected);
      updateCue();
    }

    revealCurrent();
    nav.addEventListener("scroll", updateCue, { passive: true });
    const resize =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(revealCurrent);
    resize?.observe(nav);
    resize?.observe(items);
    return () => {
      nav.removeEventListener("scroll", updateCue);
      resize?.disconnect();
    };
  }, [current, runId, runNavHost]);

  const row = (
    <div className="workspace-run-dock">
      {picker}
      <div className="workspace-run-edge" ref={edge}>
        <nav
          aria-label="Run views"
          className="workspace-run-nav"
          ref={rail}
          onFocus={(event) => revealItem(event.currentTarget, event.target)}
        >
          <div className="workspace-run-track" ref={track}>
            {children}
          </div>
        </nav>
      </div>
    </div>
  );
  return runNavHost ? createPortal(row, runNavHost) : row;
}
