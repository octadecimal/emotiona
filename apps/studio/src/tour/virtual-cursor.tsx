import { createPortal } from "react-dom";
import { useStudioValue } from "../model/draft";
import type {
  TourDemoAction,
  TourExitClick,
  TourReadableSignal,
  TourStepContext,
} from "../stage-kit/signals";

export interface VirtualCursorState {
  readonly visible: boolean;
  readonly x: number;
  readonly y: number;
  readonly pressing: boolean;
  readonly rippleKey: number;
  readonly rippleX: number;
  readonly rippleY: number;
}

export const INITIAL_VIRTUAL_CURSOR: VirtualCursorState = {
  visible: false,
  x: 0,
  y: 0,
  pressing: false,
  rippleKey: 0,
  rippleX: 0,
  rippleY: 0,
};

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function elementCenter(element: HTMLElement): { x: number; y: number } {
  const rect = element.getBoundingClientRect();
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

function sliderPointForValue(
  input: HTMLInputElement,
  value: number,
): { x: number; y: number } {
  const rect = input.getBoundingClientRect();
  const min = Number(input.min || "0");
  const max = Number(input.max || "100");
  const span = Math.max(1, max - min);
  const ratio = Math.max(0, Math.min(1, (value - min) / span));
  const thumbInset = Math.min(10, rect.width * 0.08);
  const usableWidth = Math.max(0, rect.width - thumbInset * 2);
  return {
    x: rect.left + thumbInset + usableWidth * ratio,
    y: rect.top + rect.height / 2,
  };
}

function setRangeValue(input: HTMLInputElement, value: number): void {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  );
  descriptor?.set?.call(input, String(value));
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

async function waitForSelector(
  ctx: TourStepContext,
  selector: string,
  signal: AbortSignal,
  timeoutMs = 2000,
): Promise<HTMLElement | null> {
  const immediate = ctx.resolveTarget(selector);
  if (immediate || signal.aborted) return immediate;
  return new Promise((resolve) => {
    const started = performance.now();
    let frame = 0;
    const finish = (match: HTMLElement | null) => {
      cancelAnimationFrame(frame);
      signal.removeEventListener("abort", onAbort);
      resolve(match);
    };
    const onAbort = () => finish(null);
    const check = () => {
      if (signal.aborted) {
        finish(null);
        return;
      }
      const match = ctx.resolveTarget(selector);
      if (match) {
        finish(match);
        return;
      }
      if (performance.now() - started >= timeoutMs) {
        finish(null);
        return;
      }
      frame = requestAnimationFrame(check);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    frame = requestAnimationFrame(check);
  });
}

export interface VirtualCursorDriver {
  readonly getState: () => VirtualCursorState;
  readonly update: (
    updater: (prev: VirtualCursorState) => VirtualCursorState,
  ) => void;
  readonly runSynthetic: (fn: () => void) => void;
  readonly reduceMotion: boolean;
}

async function animateMove(
  driver: VirtualCursorDriver,
  toX: number,
  toY: number,
  durationMs: number,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return;
  const current = driver.getState();
  const startX = current.visible
    ? current.x
    : Math.max(24, Math.min(window.innerWidth - 24, toX - 72));
  const startY = current.visible
    ? current.y
    : Math.max(24, Math.min(window.innerHeight - 24, toY + 48));

  if (driver.reduceMotion || durationMs <= 16) {
    driver.update((prev) => ({
      ...prev,
      visible: true,
      x: toX,
      y: toY,
    }));
    return;
  }

  // Slight organic quadratic arc perpendicular to the travel vector.
  const dx = toX - startX;
  const dy = toY - startY;
  const distance = Math.hypot(dx, dy);
  const arcOffset = Math.min(42, distance * 0.14);
  const ctrlX =
    (startX + toX) / 2 - (distance > 1 ? (dy / distance) * arcOffset : 0);
  const ctrlY =
    (startY + toY) / 2 + (distance > 1 ? (dx / distance) * arcOffset : 0);

  driver.update((prev) => ({
    ...prev,
    visible: true,
    x: startX,
    y: startY,
  }));

  await new Promise<void>((resolve) => {
    const started = performance.now();
    let frame = 0;

    const finish = () => {
      cancelAnimationFrame(frame);
      signal.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = () => finish();

    const tick = (now: number) => {
      if (signal.aborted) {
        finish();
        return;
      }
      const raw = Math.min(1, (now - started) / durationMs);
      const t = easeInOutCubic(raw);
      const oneMinusT = 1 - t;
      const x =
        oneMinusT * oneMinusT * startX +
        2 * oneMinusT * t * ctrlX +
        t * t * toX;
      const y =
        oneMinusT * oneMinusT * startY +
        2 * oneMinusT * t * ctrlY +
        t * t * toY;
      driver.update((prev) => ({
        ...prev,
        visible: true,
        x,
        y,
      }));
      if (raw >= 1) {
        finish();
        return;
      }
      frame = requestAnimationFrame(tick);
    };

    signal.addEventListener("abort", onAbort, { once: true });
    frame = requestAnimationFrame(tick);
  });
}

async function animateClick(
  driver: VirtualCursorDriver,
  element: HTMLElement,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return;
  const point = elementCenter(element);
  driver.update((prev) => ({
    ...prev,
    visible: true,
    x: point.x,
    y: point.y,
    pressing: true,
    rippleKey: prev.rippleKey + 1,
    rippleX: point.x,
    rippleY: point.y,
  }));
  await sleepAbortable(driver.reduceMotion ? 20 : 120, signal);
  if (signal.aborted) return;
  driver.runSynthetic(() => {
    if (!element.isConnected) return;
    if (element instanceof HTMLButtonElement && element.disabled) return;
    element.click();
  });
  await sleepAbortable(driver.reduceMotion ? 20 : 110, signal);
  if (signal.aborted) return;
  driver.update((prev) => ({ ...prev, pressing: false }));
}

async function animateSliderDrag(
  driver: VirtualCursorDriver,
  input: HTMLInputElement,
  delta: number,
  moveMs: number,
  dragMs: number,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted || input.disabled) return;
  const min = Number(input.min || "0");
  const max = Number(input.max || "100");
  const startValue = Number(input.value || "0");
  let targetValue = startValue + delta;
  if (targetValue > max)
    targetValue = Math.max(min, startValue - Math.abs(delta));
  if (targetValue < min)
    targetValue = Math.min(max, startValue + Math.abs(delta));
  targetValue = Math.round(targetValue);
  if (targetValue === startValue) return;

  const startPoint = sliderPointForValue(input, startValue);
  await animateMove(driver, startPoint.x, startPoint.y, moveMs, signal);
  if (signal.aborted) return;

  await sleepAbortable(driver.reduceMotion ? 20 : 140, signal);
  if (signal.aborted) return;

  driver.update((prev) => ({
    ...prev,
    pressing: true,
    rippleKey: prev.rippleKey + 1,
    rippleX: startPoint.x,
    rippleY: startPoint.y,
  }));

  if (driver.reduceMotion || dragMs <= 16) {
    driver.runSynthetic(() => setRangeValue(input, targetValue));
    const endPoint = sliderPointForValue(input, targetValue);
    driver.update((prev) => ({
      ...prev,
      x: endPoint.x,
      y: endPoint.y,
      pressing: false,
    }));
    return;
  }

  let lastApplied = startValue;
  await new Promise<void>((resolve) => {
    const started = performance.now();
    let frame = 0;
    const finish = () => {
      cancelAnimationFrame(frame);
      signal.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = () => finish();

    const tick = (now: number) => {
      if (signal.aborted || !input.isConnected) {
        finish();
        return;
      }
      const raw = Math.min(1, (now - started) / dragMs);
      const t = easeInOutCubic(raw);
      const interpolated = startValue + (targetValue - startValue) * t;
      const stepped = Math.round(interpolated);
      if (stepped !== lastApplied) {
        lastApplied = stepped;
        driver.runSynthetic(() => setRangeValue(input, stepped));
      }
      const point = sliderPointForValue(input, interpolated);
      driver.update((prev) => ({
        ...prev,
        visible: true,
        x: point.x,
        y: point.y,
      }));
      if (raw >= 1) {
        if (lastApplied !== targetValue) {
          driver.runSynthetic(() => setRangeValue(input, targetValue));
        }
        finish();
        return;
      }
      frame = requestAnimationFrame(tick);
    };

    signal.addEventListener("abort", onAbort, { once: true });
    frame = requestAnimationFrame(tick);
  });

  if (signal.aborted) return;
  driver.update((prev) => ({ ...prev, pressing: false }));
}

export async function runDemoChoreography(
  actions: readonly TourDemoAction[],
  ctx: TourStepContext,
  driver: VirtualCursorDriver,
  signal: AbortSignal,
): Promise<void> {
  for (const action of actions) {
    if (signal.aborted) return;

    if (action.type === "wait") {
      await sleepAbortable(action.ms, signal);
      continue;
    }

    if (action.type === "custom") {
      await action.run(ctx, signal);
      if (action.afterMs) {
        await sleepAbortable(action.afterMs, signal);
      }
      continue;
    }

    if (action.type === "click") {
      if (action.when?.(ctx) === false) continue;
      const target = await waitForSelector(ctx, action.selector, signal, 1800);
      if (signal.aborted) return;
      if (!target) {
        if (action.fallback) {
          driver.runSynthetic(() => action.fallback?.(ctx));
        }
        continue;
      }
      const point = elementCenter(target);
      await animateMove(driver, point.x, point.y, action.moveMs ?? 600, signal);
      if (signal.aborted) return;
      await sleepAbortable(action.hoverMs ?? 150, signal);
      if (signal.aborted) return;
      await animateClick(driver, target, signal);
      if (signal.aborted) return;
      await sleepAbortable(action.afterMs ?? 650, signal);
      continue;
    }

    if (action.type === "click-sequence") {
      const target = await waitForSelector(ctx, action.selector, signal, 1800);
      if (signal.aborted || !target) continue;
      const point = elementCenter(target);
      await animateMove(driver, point.x, point.y, action.moveMs ?? 580, signal);
      if (signal.aborted) return;
      await sleepAbortable(action.hoverMs ?? 140, signal);
      const count = Math.max(1, action.times);
      for (let i = 0; i < count; i += 1) {
        if (signal.aborted) return;
        const freshTarget =
          ctx.resolveTarget(action.selector) ??
          (target.isConnected ? target : null);
        if (!freshTarget) break;
        await animateClick(driver, freshTarget, signal);
        if (i + 1 < count) {
          await sleepAbortable(action.intervalMs ?? 480, signal);
        }
      }
      if (signal.aborted) return;
      await sleepAbortable(action.afterMs ?? 650, signal);
      continue;
    }

    if (action.type === "slider") {
      const target = await waitForSelector(ctx, action.selector, signal, 1800);
      if (signal.aborted || !(target instanceof HTMLInputElement)) continue;
      await ensureInViewport(target, driver.reduceMotion, signal);
      if (signal.aborted || !target.isConnected) continue;
      await animateSliderDrag(
        driver,
        target,
        action.delta,
        action.moveMs ?? 620,
        action.dragMs ?? 780,
        signal,
      );
      if (signal.aborted) return;
      await sleepAbortable(action.afterMs ?? 650, signal);
      continue;
    }

    if (action.type === "type") {
      const target = await waitForSelector(ctx, action.selector, signal, 1800);
      if (signal.aborted || !(target instanceof HTMLInputElement)) continue;
      await ensureInViewport(target, driver.reduceMotion, signal);
      if (signal.aborted || !target.isConnected) continue;
      const point = elementCenter(target);
      await animateMove(driver, point.x, point.y, action.moveMs ?? 540, signal);
      if (signal.aborted || !target.isConnected) continue;
      await animateClick(driver, target, signal);
      if (signal.aborted || !target.isConnected) continue;
      driver.runSynthetic(() => {
        target.focus();
      });
      if (driver.reduceMotion) {
        driver.runSynthetic(() => {
          const descriptor = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
          );
          descriptor?.set?.call(target, action.value);
          target.dispatchEvent(new Event("input", { bubbles: true }));
          target.dispatchEvent(new Event("change", { bubbles: true }));
        });
      } else {
        const keyDelay = action.keyDelayMs ?? 120;
        for (let i = 1; i <= action.value.length; i += 1) {
          if (signal.aborted || !target.isConnected) return;
          const partial = action.value.slice(0, i);
          driver.runSynthetic(() => {
            const descriptor = Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              "value",
            );
            descriptor?.set?.call(target, partial);
            target.dispatchEvent(new Event("input", { bubbles: true }));
            target.dispatchEvent(new Event("change", { bubbles: true }));
          });
          await sleepAbortable(keyDelay, signal);
        }
      }
      if (signal.aborted) return;
      await sleepAbortable(action.afterMs ?? 450, signal);
    }
  }
}

async function ensureInViewport(
  element: HTMLElement,
  reduceMotion: boolean,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted || typeof element.scrollIntoView !== "function") return;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return;
  const inView =
    rect.top >= 8 &&
    rect.bottom <= window.innerHeight - 8 &&
    rect.left >= 0 &&
    rect.right <= window.innerWidth;
  if (inView) return;
  element.scrollIntoView({
    block: "nearest",
    inline: "nearest",
    behavior: reduceMotion ? "auto" : "smooth",
  });
  await sleepAbortable(reduceMotion ? 16 : 240, signal);
}

export async function runExitClick(
  exitClick: TourExitClick,
  ctx: TourStepContext,
  driver: VirtualCursorDriver,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return;
  if (exitClick.closeSheetFirst && ctx.sheetDock() !== null) {
    await ctx.closeSheet?.(signal);
    if (signal.aborted) return;
  }
  const target = await waitForSelector(ctx, exitClick.selector, signal, 1500);
  if (signal.aborted || !target) return;
  await ensureInViewport(target, driver.reduceMotion, signal);
  if (signal.aborted || !target.isConnected) return;
  const point = elementCenter(target);
  await animateMove(driver, point.x, point.y, exitClick.moveMs ?? 440, signal);
  if (signal.aborted || !target.isConnected) return;
  target.setAttribute("data-tour-virtual-hover", "true");
  try {
    await sleepAbortable(driver.reduceMotion ? 20 : 110, signal);
    if (signal.aborted || !target.isConnected) return;
    await animateClick(driver, target, signal);
    if (signal.aborted) return;
    await sleepAbortable(driver.reduceMotion ? 20 : 120, signal);
  } finally {
    target.removeAttribute("data-tour-virtual-hover");
  }
}

export function TourVirtualCursor({
  cursorSignal,
}: {
  readonly cursorSignal: TourReadableSignal<VirtualCursorState>;
}) {
  const state = useStudioValue(cursorSignal);
  if (!state.visible || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="tour-v1-virtual-cursor-layer"
      aria-hidden="true"
      data-tour-virtual-cursor="active"
    >
      {state.rippleKey > 0 && (
        <span
          key={state.rippleKey}
          className="tour-v1-virtual-ripple"
          style={{
            left: `${state.rippleX}px`,
            top: `${state.rippleY}px`,
          }}
        />
      )}
      <div
        className={`tour-v1-virtual-pointer${state.pressing ? " tour-v1-virtual-pointer-pressing" : ""}`}
        style={{
          transform: `translate3d(${state.x}px, ${state.y}px, 0)`,
        }}
      >
        <svg
          width="24"
          height="28"
          viewBox="0 0 24 28"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M3.5 2.5L20.5 14.2L12.6 15.6L16.3 23.4L12.7 25.1L9.0 17.3L3.5 22.1V2.5Z"
            fill="#0d141f"
            stroke="#f1f5fc"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M5.2 5.4L17.4 13.8L11.1 14.9L14.4 22.0L13.1 22.6L9.7 15.5L5.2 19.4V5.4Z"
            fill="#68e5ca"
            fillOpacity="0.24"
          />
        </svg>
      </div>
    </div>,
    document.body,
  );
}
