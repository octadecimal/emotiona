import { Button, IconButton } from "@slotbench/ui/button";
import { Dot } from "@slotbench/ui/chip";
import { useId, useState } from "react";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { Icon } from "../icon/index.ts";
import type { IconName } from "../icon/index.ts";

export function Section({
  title,
  fold,
  aside,
  beforeFold,
  children,
}: {
  readonly title: ReactNode;
  readonly fold?: "open" | "closed";
  readonly aside?: ReactNode;
  readonly beforeFold?: {
    readonly content: ReactNode;
    readonly foldTitle: ReactNode;
    readonly foldAside?: ReactNode;
  };
  readonly children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(fold !== "closed");
  const foldButton = (label: ReactNode, headingId?: string) => (
    <button
      id={headingId}
      type="button"
      className="ui-editor-fold"
      aria-expanded={open}
      aria-controls={id}
      onClick={() => setOpen(!open)}
    >
      <Icon name={open ? "chevD" : "chevR"} />
      {label}
    </button>
  );
  return (
    <section className="ui-editor-section" aria-labelledby={id + "-heading"}>
      <div className="ui-editor-section-heading">
        {fold && !beforeFold ? (
          foldButton(title, id + "-heading")
        ) : (
          <span id={id + "-heading"}>{title}</span>
        )}
        {aside}
      </div>
      {beforeFold?.content}
      {fold && beforeFold && (
        <div className="ui-editor-section-heading ui-editor-subheading">
          {foldButton(beforeFold.foldTitle)}
          {beforeFold.foldAside}
        </div>
      )}
      <div id={id} hidden={Boolean(fold) && !open}>
        {children}
      </div>
    </section>
  );
}

export function PropertyRow({
  label,
  htmlFor,
  unit,
  changed,
  onRevert,
  children,
}: {
  readonly label: string;
  readonly htmlFor?: string;
  readonly unit?: string;
  readonly changed?: boolean;
  readonly onRevert?: () => void;
  readonly children: ReactNode;
}) {
  const Label = htmlFor ? "label" : "span";
  return (
    <div className="ui-property-row">
      <Label className="ui-property-label" htmlFor={htmlFor}>
        {changed && (
          <span
            className="ui-property-changed"
            role="img"
            aria-label="Changed"
            title="Changed"
          />
        )}
        {label}
      </Label>
      <div className="ui-property-control">
        {children}
        {unit && <span className="ui-property-unit">{unit}</span>}
        {changed && onRevert && (
          <IconButton
            size="small"
            type="button"
            label={`Revert ${label}`}
            title={`Revert ${label}`}
            onClick={onRevert}
          >
            <Icon name="reset" />
          </IconButton>
        )}
      </div>
    </div>
  );
}

export function KeyValueRow({
  label,
  children,
}: {
  readonly label: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="ui-key-value-row">
      <span>{label}</span>
      <span>{children}</span>
    </div>
  );
}

type ReferenceButtonProps = ComponentPropsWithRef<"button"> & {
  readonly icon?: IconName;
  readonly missing?: boolean;
  readonly source?: "scene" | undefined;
};

export function ReferenceButton({
  icon = "link",
  missing = false,
  source,
  children,
  className,
  ...props
}: ReferenceButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className={["ui-reference-button", className].filter(Boolean).join(" ")}
      data-missing={missing}
    >
      {source === "scene" && !missing ? (
        <Dot className="ui-reference-dot" />
      ) : (
        <Icon name={missing ? "warn" : icon} />
      )}
      <span>{children}</span>
    </button>
  );
}

export function ReferenceRow({
  label,
  children,
  actions,
  changed,
  title,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly actions?: ReactNode;
  readonly changed?: boolean;
  readonly title?: string;
}) {
  return (
    <div className="ui-reference-row" data-changed={changed}>
      <span className="ui-reference-key" title={label}>
        {label}
      </span>
      <span className="ui-reference-value" title={title}>
        {children}
      </span>
      <span className="ui-reference-actions">{actions}</span>
    </div>
  );
}

const faceIcons = {
  trigger: "bolt",
  event: "wave",
  read: "search",
  module: "module",
} as const;

export function FaceRow({
  kind,
  name,
  children,
}: {
  readonly kind: keyof typeof faceIcons;
  readonly name: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="ui-face-row">
      <Icon name={faceIcons[kind]} />
      <code>{name}</code>
      <span>{children}</span>
    </div>
  );
}

const checkIcons = {
  ok: "check",
  warning: "warn",
  error: "error",
  skipped: "dash",
} as const;
export type CheckStatus = keyof typeof checkIcons;

export function CheckMark({ status }: { readonly status: CheckStatus }) {
  return (
    <span
      className="ui-check-mark"
      data-status={status}
      role="img"
      aria-label={status}
    >
      <Icon name={checkIcons[status]} />
    </span>
  );
}

export function CheckRow({
  status,
  title,
  children,
  actions,
}: {
  readonly status: CheckStatus;
  readonly title?: string;
  readonly children: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <div className="ui-check-row">
      <CheckMark status={status} />
      <div>
        {title && <strong>{title}</strong>}
        {children}
        {actions && <div className="ui-check-actions">{actions}</div>}
      </div>
    </div>
  );
}

export function Note({
  boxed,
  className,
  ...props
}: ComponentPropsWithRef<"div"> & { readonly boxed?: boolean }) {
  return (
    <div
      {...props}
      className={["ui-editor-note", className].filter(Boolean).join(" ")}
      data-boxed={boxed}
    />
  );
}

export function Banner({ children }: { readonly children: ReactNode }) {
  return (
    <div className="ui-editor-banner">
      <Icon name="lock" />
      <span>{children}</span>
    </div>
  );
}

export function PickingBanner({
  children,
  onCancel,
}: {
  readonly children: ReactNode;
  readonly onCancel: () => void;
}) {
  return (
    <div className="ui-picking-banner">
      <Icon name="target" />
      <span role="status">{children}</span>
      <Button type="button" size="small" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

export function OrchestrationButton({
  children,
  className,
  ...props
}: ComponentPropsWithRef<"button">) {
  return (
    <Button
      type="button"
      size="small"
      variant="secondary"
      {...props}
      className={["ui-orchestration-button", className]
        .filter(Boolean)
        .join(" ")}
    >
      <Icon name="orch" />
      <span>{children}</span>
    </Button>
  );
}
