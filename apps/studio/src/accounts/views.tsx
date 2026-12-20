import { useEffect, useRef } from "react";
import type { MouseEvent, ReactNode } from "react";

type ButtonHandler = (event: MouseEvent<HTMLButtonElement>) => void;

export function Icon({
  children,
  size = 18,
}: {
  children: ReactNode;
  size?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function PageHeading({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <h1 ref={heading} tabIndex={-1} className="ui-title">
      {children}
    </h1>
  );
}

export function AccountPageFrame({
  title,
  onBack,
  className,
  before,
  subtitle,
  afterTitle,
  action,
  inspector,
  children,
}: {
  title: string;
  onBack: () => void;
  className?: string;
  before?: ReactNode;
  subtitle?: ReactNode;
  afterTitle?: ReactNode;
  action?: ReactNode;
  inspector?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className={`account-page${className ? ` ${className}` : ""}`}>
      <div className="account-page-main">
        <div className="account-page-top">
          <button
            className="button button-quiet"
            type="button"
            onClick={onBack}
          >
            <Icon size={14}>
              <path d="M19 12H5m7-7-7 7 7 7" />
            </Icon>
            Back to Studio
          </button>
        </div>
        {before}
        <div className="account-page-heading">
          <div>
            <PageHeading>{title}</PageHeading>
            {subtitle}
          </div>
          {action}
        </div>
        {afterTitle}
        {children}
      </div>
      {inspector}
    </main>
  );
}

export function SignOutButton({
  username,
  onClick,
}: {
  username?: string | undefined;
  onClick: ButtonHandler;
}) {
  return (
    <button
      className="button button-quiet sign-out"
      type="button"
      aria-label="Sign out"
      title={username ? `Signed in as ${username}` : undefined}
      onClick={onClick}
    >
      <Icon>
        <path d="M9 4H5v16h4M16 8l4 4-4 4M20 12H9" />
      </Icon>
      <span className="sign-out-label">Sign out</span>
    </button>
  );
}

function NavButton({
  label,
  title,
  visibleLabel,
  onClick,
  children,
}: {
  label: string;
  title?: string | undefined;
  visibleLabel: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      className="button button-quiet account-nav-button"
      type="button"
      aria-label={label}
      title={title}
      onClick={onClick}
    >
      <Icon>{children}</Icon>
      <span className="account-nav-label">{visibleLabel}</span>
    </button>
  );
}

export function AccountsButton({ onClick }: { onClick: () => void }) {
  return (
    <NavButton label="Accounts" visibleLabel="Accounts" onClick={onClick}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.3c2 .7 3.5 2.5 3.5 5.7" />
    </NavButton>
  );
}

export function AccountButton({
  username,
  onClick,
}: {
  username: string;
  onClick: () => void;
}) {
  return (
    <NavButton
      label="Your account"
      title={`Signed in as ${username}`}
      visibleLabel={username}
      onClick={onClick}
    >
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20.5c0-4 3.4-6.5 7.5-6.5s7.5 2.5 7.5 6.5" />
    </NavButton>
  );
}
