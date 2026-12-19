import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

const stickyHeight = "--studio-preview-sticky-height";
export const phoneMediaQuery = "(max-width: 640px)";
export const wideToggleMediaQuery = "(min-width: 1260px)";
const keyboardDropPx = 120;

function readPhoneMatch(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(phoneMediaQuery).matches
  );
}

function readWideToggleMatch(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return true;
  }
  return window.matchMedia(wideToggleMediaQuery).matches;
}

/**
 * Observes whether the viewport is wide enough (>= 1260px) for the desktop
 * full-width vs. centered layout toggle to make a meaningful difference.
 */
export function useWideToggleAvailable(): boolean {
  const [available, setAvailable] = useState(readWideToggleMatch);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(wideToggleMediaQuery);
    const onChange = (event: MediaQueryListEvent) => {
      setAvailable(event.matches);
    };
    setAvailable(media.matches);
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    }
    media.addListener(onChange);
    return () => media.removeListener(onChange);
  }, []);

  return available;
}

/**
 * Observes the <= 640px phone media query reactively. Calls onBeforeChange
 * synchronously before updating state so callers can capture focus or reconcile
 * panel state across the breakpoint transition.
 */
export function usePhoneLayout(
  onBeforeChange?: (nextPhone: boolean) => void,
): boolean {
  const [phone, setPhone] = useState(readPhoneMatch);
  const handleBeforeChange = useEffectEvent((nextPhone: boolean) => {
    onBeforeChange?.(nextPhone);
  });

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(phoneMediaQuery);
    const onChange = (event: MediaQueryListEvent) => {
      handleBeforeChange(event.matches);
      setPhone(event.matches);
    };
    setPhone(media.matches);
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    }
    media.addListener(onChange);
    return () => media.removeListener(onChange);
  }, []);

  return phone;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) {
    return ![
      "button",
      "checkbox",
      "file",
      "hidden",
      "image",
      "radio",
      "range",
      "reset",
      "submit",
    ].includes(target.type);
  }
  return false;
}

/**
 * Keeps the Studio header sticky and condensed while the page is scrolled, and
 * manages phone bottom-toolbar retraction and scroll clearance.
 *
 * Condense and expand thresholds derive from the lost chrome height
 * (`lose = expanded - condensed`): expand when scrolling back up to
 * `Math.max(4, lose)` and condense past `Math.max(24, lose + 12)` so there is
 * 12px of hysteresis and no empty band beneath the header in either direction.
 */
export function useStickyChrome(
  visible: boolean,
  stage: string | undefined,
  phone: boolean,
  options?: { readonly pinToolbar?: boolean },
) {
  const pinToolbar = options?.pinToolbar === true;
  const pinToolbarRef = useRef(pinToolbar);
  pinToolbarRef.current = pinToolbar;
  const slot = useRef<HTMLDivElement>(null);
  const chrome = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  const toolbar = useRef<HTMLElement>(null);
  const condensedRef = useRef(false);
  const expandedRef = useRef(0);
  const condensedHeightRef = useRef(0);
  const measuringRef = useRef(false);
  const [condensed, setCondensed] = useState(false);
  const [currentStickyHeight, setCurrentStickyHeight] = useState(0);

  const toolbarHiddenRef = useRef(false);
  const scrollHiddenRef = useRef(false);
  const keyboardOpenRef = useRef(false);
  const toolbarFocusedRef = useRef(false);
  const lastScrollYRef = useRef(0);
  const [toolbarHidden, setToolbarHidden] = useState(false);

  useLayoutEffect(() => {
    const element = chrome.current;
    const lock = slot.current;
    if (!visible || !element || !lock) {
      if (condensedRef.current) {
        condensedRef.current = false;
        setCondensed(false);
      }
      if (toolbarHiddenRef.current) {
        toolbarHiddenRef.current = false;
        setToolbarHidden(false);
      }
      return;
    }
    const root = document.documentElement;
    let lastSlotWidth = lock.clientWidth;

    function syncToolbarHidden() {
      const next =
        phone &&
        !pinToolbarRef.current &&
        !toolbarFocusedRef.current &&
        (scrollHiddenRef.current || keyboardOpenRef.current);
      if (next === toolbarHiddenRef.current) return;
      toolbarHiddenRef.current = next;
      setToolbarHidden(next);
    }

    function publishHeight() {
      if (!element) return;
      const height = element.offsetHeight;
      setCurrentStickyHeight((previous) =>
        previous === height ? previous : height,
      );
      root.style.setProperty(stickyHeight, `${height}px`);
      root.style.setProperty(
        "scroll-padding-top",
        `calc(var(${stickyHeight}) + 8px)`,
      );
      if (phone) {
        root.style.setProperty(
          "scroll-padding-bottom",
          "calc(52px + env(safe-area-inset-bottom, 0px) + 8px)",
        );
      } else {
        root.style.removeProperty("scroll-padding-bottom");
      }
    }

    function measureHeights() {
      if (!element || !lock || measuringRef.current) return;
      measuringRef.current = true;
      const previous = element.dataset["condensed"];
      try {
        element.dataset["measuring"] = "true";
        element.dataset["condensed"] = "false";
        const expanded = element.offsetHeight;
        element.dataset["condensed"] = "true";
        const small = element.offsetHeight;
        expandedRef.current = expanded;
        condensedHeightRef.current = small;
        lock.style.setProperty("height", `${expanded}px`);
      } finally {
        element.dataset["condensed"] = previous ?? String(condensedRef.current);
        // Flush layout while transitions are still disabled so removing
        // data-measuring never starts a phantom animation from the probe state.
        void element.offsetHeight;
        delete element.dataset["measuring"];
        measuringRef.current = false;
      }
    }

    function readScroll() {
      const offset = window.scrollY;
      const lose = Math.max(
        0,
        expandedRef.current - condensedHeightRef.current,
      );
      const expandAt = Math.max(4, lose);
      const condenseAt = Math.max(24, lose + 12);
      const next = condensedRef.current
        ? offset > expandAt
        : offset > condenseAt;
      if (next !== condensedRef.current) {
        condensedRef.current = next;
        if (element) element.dataset["condensed"] = String(next);
        setCondensed(next);
        publishHeight();
      }
      if (phone) {
        const docHeight = document.documentElement.scrollHeight;
        const maxScroll = Math.max(0, docHeight - window.innerHeight);
        const atEnd =
          maxScroll <= 2 || offset + window.innerHeight >= docHeight - 2;
        if (offset > lastScrollYRef.current + 4 && offset > 80 && !atEnd) {
          scrollHiddenRef.current = true;
        } else if (
          offset < lastScrollYRef.current - 4 ||
          atEnd ||
          offset < 80
        ) {
          scrollHiddenRef.current = false;
        }
        lastScrollYRef.current = offset;
        syncToolbarHidden();
      }
    }

    function handleResize() {
      if (!lock) return;
      lastSlotWidth = lock.clientWidth;
      measureHeights();
      readScroll();
      publishHeight();
    }

    function handleObserve() {
      if (measuringRef.current || !element || !lock) return;
      if (lock.clientWidth !== lastSlotWidth) {
        handleResize();
        return;
      }
      if (!element.getAnimations?.({ subtree: true }).length) {
        const height = element.offsetHeight;
        if (
          element.dataset["condensed"] === "false" &&
          height !== expandedRef.current
        ) {
          measureHeights();
          readScroll();
        } else if (
          element.dataset["condensed"] === "true" &&
          height !== condensedHeightRef.current
        ) {
          condensedHeightRef.current = height;
          readScroll();
        }
      }
      publishHeight();
    }

    lastScrollYRef.current = window.scrollY;
    scrollHiddenRef.current = false;
    keyboardOpenRef.current = false;
    toolbarFocusedRef.current = false;
    syncToolbarHidden();

    measureHeights();
    readScroll();
    publishHeight();

    let active = true;
    void document.fonts?.ready.then(() => {
      if (active) handleResize();
    });

    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(handleObserve);
    observer?.observe(element);
    observer?.observe(lock);
    element.addEventListener("transitionend", publishHeight);
    window.addEventListener("scroll", readScroll, { passive: true });
    window.addEventListener("pageshow", handleResize);
    window.addEventListener("resize", handleResize);
    window.addEventListener("orientationchange", handleResize);

    // Phone toolbar keyboard avoidance & focus reveal.
    const vv = window.visualViewport;
    const effectiveViewportHeight = () =>
      vv ? vv.height * (vv.scale || 1) : 0;
    let baselineHeight = Math.max(
      window.innerHeight,
      effectiveViewportHeight(),
    );
    let baselineWidth = window.innerWidth;

    function readVisualViewport() {
      if (!phone) return;
      const effectiveHeight = effectiveViewportHeight();
      if (window.innerWidth !== baselineWidth) {
        baselineWidth = window.innerWidth;
        baselineHeight = Math.max(window.innerHeight, effectiveHeight);
      } else if (vv) {
        baselineHeight = Math.max(
          baselineHeight,
          window.innerHeight,
          effectiveHeight,
        );
      }
      if (vv && baselineHeight > 0) {
        keyboardOpenRef.current =
          baselineHeight - effectiveHeight >= keyboardDropPx;
        syncToolbarHidden();
      }
    }

    function handleFocusIn(event: FocusEvent) {
      if (!phone) return;
      const target = event.target;
      const inToolbar =
        target instanceof Node && Boolean(toolbar.current?.contains(target));
      if (inToolbar) {
        toolbarFocusedRef.current = true;
        scrollHiddenRef.current = false;
        syncToolbarHidden();
        return;
      }
      toolbarFocusedRef.current = false;
      if (!window.visualViewport || baselineHeight === 0) {
        keyboardOpenRef.current = isEditableElement(target);
      }
      syncToolbarHidden();
    }

    function handleFocusOut(event: FocusEvent) {
      if (!phone) return;
      const related = event.relatedTarget;
      const staysInToolbar =
        related instanceof Node && Boolean(toolbar.current?.contains(related));
      if (!staysInToolbar) {
        toolbarFocusedRef.current = false;
        if (!window.visualViewport || baselineHeight === 0) {
          keyboardOpenRef.current = isEditableElement(related);
        }
        syncToolbarHidden();
      }
    }

    if (phone) {
      vv?.addEventListener("resize", readVisualViewport);
      document.addEventListener("focusin", handleFocusIn);
      document.addEventListener("focusout", handleFocusOut);
    }

    return () => {
      active = false;
      observer?.disconnect();
      element.removeEventListener("transitionend", publishHeight);
      window.removeEventListener("scroll", readScroll);
      window.removeEventListener("pageshow", handleResize);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("orientationchange", handleResize);
      vv?.removeEventListener("resize", readVisualViewport);
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("focusout", handleFocusOut);
      root.style.removeProperty(stickyHeight);
      root.style.removeProperty("scroll-padding-top");
      root.style.removeProperty("scroll-padding-bottom");
    };
  }, [visible, phone]);

  // Reveal the phone toolbar whenever the active stage changes or pinning turns on.
  useLayoutEffect(() => {
    if (!phone) return;
    if (pinToolbar) {
      scrollHiddenRef.current = false;
      if (toolbarHiddenRef.current) {
        toolbarHiddenRef.current = false;
        setToolbarHidden(false);
      }
      return;
    }
    scrollHiddenRef.current = false;
    lastScrollYRef.current = window.scrollY;
    const next = !toolbarFocusedRef.current && keyboardOpenRef.current;
    if (next !== toolbarHiddenRef.current) {
      toolbarHiddenRef.current = next;
      setToolbarHidden(next);
    }
  }, [phone, pinToolbar, stage]);

  // Keep the current stage inside a horizontally scrolling desktop/tablet stage
  // row without scrollIntoView, which can move the document.
  useLayoutEffect(() => {
    if (phone) return;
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
  }, [condensed, phone, stage]);

  return {
    slot,
    chrome,
    nav,
    toolbar,
    condensed,
    toolbarHidden,
    stickyHeight: currentStickyHeight,
  };
}
