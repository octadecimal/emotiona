import { useEffect } from "react";

export function useRevealField(
  active: boolean,
  nonce: number | undefined,
  findElement: () => HTMLElement | null | undefined,
) {
  useEffect(() => {
    if (!active || !nonce) return;
    let frame = 0;
    let attempts = 0;
    function focusField() {
      const element = findElement();
      if (element && element === document.activeElement) return;
      if (element?.isConnected) {
        const details = element.closest("details");
        if (details) details.open = true;
        element.focus();
      }
      if (++attempts < 12) frame = requestAnimationFrame(focusField);
    }
    frame = requestAnimationFrame(focusField);
    return () => cancelAnimationFrame(frame);
  }, [active, nonce]);
}
