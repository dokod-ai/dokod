import type { ReactNode } from "react";

/**
 * Standard 48px companion sidebar header shared by preview and thread panes.
 */
export function CompanionPanelHeader({
  leading,
  icon,
  title,
  actions,
  ariaLabel,
  className = "",
}: {
  leading?: ReactNode;
  icon?: ReactNode;
  title: ReactNode;
  actions?: ReactNode;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <header
      className={`flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-1)] bg-[var(--background)] px-3 ${className}`.trim()}
      role="toolbar"
      aria-label={ariaLabel}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {leading}
        {icon ? (
          <span
            aria-hidden
            className="grid size-6 shrink-0 place-items-center rounded-md border border-[var(--border-1)] bg-[var(--background-soft)] text-[var(--text-secondary)]"
          >
            {icon}
          </span>
        ) : null}
        <h2 className="m-0 min-w-0 truncate type-small-strong text-[var(--text-primary)]">{title}</h2>
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-0.5">{actions}</div> : null}
    </header>
  );
}
