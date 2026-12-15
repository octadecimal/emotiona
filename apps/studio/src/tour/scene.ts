export interface SceneCard<Id extends string = string> {
  readonly id: Id;
  readonly view: string;
  readonly title: string;
  readonly text: string;
  readonly next: string;
  readonly exercise?: boolean;
  readonly targets: readonly string[];
  readonly details?: readonly {
    readonly view: string;
    readonly title: string;
    readonly text: string;
    readonly next: string;
    readonly exercise?: boolean;
  }[];
}

export interface TourAttempt {
  readonly signal: AbortSignal;
  readonly outcome: string | undefined;
  complete(message: string): void;
  fail(error: unknown): void;
}

export interface TourScene<Id extends string = string> {
  readonly root: () => HTMLElement | null;
  readonly prepare: (
    id: Id,
    targetIndex: number,
    signal: AbortSignal,
    retrying: boolean,
    outcome?: string,
  ) => Promise<void>;
  readonly skip?: (
    id: Id,
    targetIndex: number,
    signal: AbortSignal,
  ) => Promise<string>;
  readonly exit: () => void;
}

export function waitForTarget(
  target: () => HTMLElement | null,
  signal: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    let frame: number;
    const deadline = performance.now() + 5_000;

    function abort() {
      cancelAnimationFrame(frame);
      reject(
        new DOMException("Sample preparation was cancelled.", "AbortError"),
      );
    }

    function check(now: number) {
      const element = target();
      const rect = element?.getBoundingClientRect();
      if (
        element &&
        rect?.width &&
        rect.height &&
        getComputedStyle(element).visibility === "visible"
      ) {
        signal.removeEventListener("abort", abort);
        resolve();
      } else if (now >= deadline) {
        signal.removeEventListener("abort", abort);
        reject(new Error("This part of the sample took too long to load."));
      } else {
        frame = requestAnimationFrame(check);
      }
    }

    signal.addEventListener("abort", abort, { once: true });
    frame = requestAnimationFrame(check);
  });
}
