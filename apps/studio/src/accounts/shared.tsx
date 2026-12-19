import type { ReactNode } from "react";
import { PageHeading } from "../views";

export function minutes(seconds: number): string {
  const count = Math.max(1, Math.ceil(seconds / 60));
  return `${count} ${count === 1 ? "minute" : "minutes"}`;
}

export function AccountPageFrame({
  title,
  onBack,
  className,
  children,
}: {
  title: string;
  onBack: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <main
      className={`studio-container account-page${className ? ` ${className}` : ""}`}
    >
      <div className="account-page-top">
        <button className="button button-quiet" type="button" onClick={onBack}>
          Back to Studio
        </button>
      </div>
      <PageHeading>{title}</PageHeading>
      {children}
    </main>
  );
}
