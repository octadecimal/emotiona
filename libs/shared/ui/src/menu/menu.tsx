import * as Popover from "@radix-ui/react-popover";
import type { ComponentProps, ComponentPropsWithRef } from "react";

export {
  Trigger as MenuTrigger,
  Close as MenuClose,
} from "@radix-ui/react-popover";

type MenuProps = Omit<
  ComponentProps<typeof Popover.Root>,
  "open" | "defaultOpen" | "onOpenChange"
> & {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
};

export function Menu(props: MenuProps) {
  return <Popover.Root {...props} />;
}

/** The menu surface classes, including for a popover rendered in place. */
export function menuClassName(className?: string): string {
  return ["ui-menu", className].filter(Boolean).join(" ");
}

export function MenuContent({
  className,
  ...props
}: ComponentPropsWithRef<typeof Popover.Content>) {
  return (
    <Popover.Portal>
      <Popover.Content {...props} className={menuClassName(className)} />
    </Popover.Portal>
  );
}

export function menuItemClassName(className?: string): string {
  return ["ui-menu-item", className].filter(Boolean).join(" ");
}

export function MenuItem({
  className,
  type = "button",
  ...props
}: ComponentPropsWithRef<"button">) {
  return (
    <button {...props} type={type} className={menuItemClassName(className)} />
  );
}

export function MenuDivider({
  className,
  ...props
}: ComponentPropsWithRef<"div">) {
  return (
    <div
      role="separator"
      {...props}
      className={menuDividerClassName(className)}
    />
  );
}

export function menuDividerClassName(className?: string): string {
  return ["ui-menu-divider", className].filter(Boolean).join(" ");
}

export function menuKeyClassName(className?: string): string {
  return ["ui-key", className].filter(Boolean).join(" ");
}

export function MenuKey({ className, ...props }: ComponentPropsWithRef<"kbd">) {
  return <kbd {...props} className={menuKeyClassName(className)} />;
}
