import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

interface SliderBounds {
  readonly min: number;
  readonly max: number;
}

export function PreciseField({
  label,
  value,
  issue,
  slider,
  inputMode = "text",
  onChange,
  onSettle,
  onUndoSlider,
}: {
  readonly label: string;
  readonly value: string;
  readonly issue: string | undefined;
  readonly slider?: SliderBounds;
  readonly inputMode?: "text" | "numeric" | "decimal";
  readonly onChange: (value: string, source: "text" | "slider") => void;
  readonly onSettle: (endEdit?: boolean) => void;
  readonly onUndoSlider?: (value: string) => void;
}) {
  const id = useId();
  const [opening, setOpening] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const range = useRef<HTMLInputElement>(null);
  const pointer = useRef<number | null>(null);
  const open = opening !== null && Boolean(slider);
  const finish = useEffectEvent(() => onSettle());

  useLayoutEffect(() => {
    if (open) range.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const events = new AbortController();
    const { signal } = events;
    function release(event?: PointerEvent) {
      if (
        pointer.current === null ||
        (event && event.pointerId !== pointer.current)
      )
        return;
      pointer.current = null;
      finish();
    }
    window.addEventListener("pointerup", release, { signal });
    window.addEventListener("pointercancel", release, { signal });
    window.addEventListener("blur", () => release(), { signal });
    return () => {
      pointer.current = null;
      events.abort();
    };
  }, [open]);

  function close(restoreFocus: boolean) {
    setOpening(null);
    onSettle(true);
    if (restoreFocus) field.current?.focus();
  }

  return (
    <div
      className="symbol-field"
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        if (open) close(false);
        else onSettle(true);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          close(true);
        }
      }}
    >
      <label htmlFor={id}>{label}</label>
      <div className="symbol-input">
        <input
          id={id}
          ref={field}
          inputMode={inputMode}
          value={value}
          aria-invalid={issue ? true : undefined}
          aria-describedby={issue ? id + "-issue" : undefined}
          aria-keyshortcuts={slider ? "Alt+ArrowDown" : undefined}
          onChange={(event) =>
            onChange(event.currentTarget.value, open ? "slider" : "text")
          }
          onKeyDown={(event) => {
            if (slider && event.altKey && event.key === "ArrowDown") {
              event.preventDefault();
              if (open) range.current?.focus();
              else {
                setOpening(value);
                onSettle(true);
              }
            }
          }}
        />
        {slider && (
          <button
            type="button"
            className="symbol-slider-trigger"
            tabIndex={-1}
            aria-label={`Adjust ${label} with slider`}
            aria-expanded={open}
            onClick={() => {
              if (open) close(true);
              else {
                setOpening(value);
                onSettle(true);
              }
            }}
          >
            <span aria-hidden="true">⇆</span>
          </button>
        )}
      </div>
      {issue && (
        <small className="symbol-warning" id={id + "-issue"}>
          {issue}
        </small>
      )}
      {open && slider && (
        <div
          className="symbol-slider"
          role="group"
          aria-label={`${label} adjustment`}
        >
          <label htmlFor={id + "-range"}>
            {label} slider · {value || "—"}
          </label>
          <input
            id={id + "-range"}
            ref={range}
            type="range"
            min={slider.min}
            max={slider.max}
            value={Number.isFinite(Number(value)) ? Number(value) : slider.min}
            onChange={(event) => onChange(event.currentTarget.value, "slider")}
            onPointerDown={(event) => {
              pointer.current = event.pointerId;
            }}
            onKeyUp={() => onSettle()}
          />
          <div className="symbol-actions">
            <button
              type="button"
              disabled={opening === value}
              onClick={() => {
                if (opening !== null) onUndoSlider?.(opening);
                range.current?.focus();
              }}
            >
              Undo slider changes
            </button>
            <button type="button" onClick={() => close(true)}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
