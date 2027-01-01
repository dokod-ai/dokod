import * as React from "react";

import { cn } from "#lib/utils";

interface SettingRowProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  leading?: React.ReactNode;
  /** Trailing status/chevron when interactive (`onClick`), or an interactive control when static. */
  control?: React.ReactNode;
  onPointerEnter?: React.PointerEventHandler<HTMLButtonElement>;
  onFocus?: React.FocusEventHandler<HTMLButtonElement>;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  className?: string;
  "aria-expanded"?: boolean;
  "aria-controls"?: string;
  "data-testid"?: string;
}

/**
 * Canonical settings / preference row separated by 1px hairlines inside a
 * Card or Settings dialog. Renders as a `<button>` when `onClick` is provided
 * (using only phrasing `<span>` wrappers inside so the HTML content model stays valid).
 */
function SettingRow({
  "aria-controls": ariaControls,
  "aria-expanded": ariaExpanded,
  className,
  control,
  "data-testid": testId,
  description,
  disabled,
  leading,
  onPointerEnter,
  onFocus,
  onClick,
  title
}: SettingRowProps) {
  const content = (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-3">
        {leading ? (
          <span
            data-slot="setting-row-leading"
            className="inline-flex shrink-0 items-center"
          >
            {leading}
          </span>
        ) : null}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
          <span
            data-slot="setting-row-title"
            className="type-small-strong block text-[var(--text-primary)]"
          >
            {title}
          </span>
          {description ? (
            <span
              data-slot="setting-row-description"
              className="type-meta block text-[var(--text-tertiary)]"
            >
              {description}
            </span>
          ) : null}
        </span>
      </span>
      {control ? (
        <span
          data-slot="setting-row-control"
          className="inline-flex shrink-0 items-center gap-2"
        >
          {control}
        </span>
      ) : null}
    </>
  );

  const sharedClassName = cn(
    "flex w-full items-center justify-between gap-4 border-b border-[var(--surface-divider)] bg-transparent px-5 py-4 text-left transition-colors duration-150 last:border-b-0",
    className
  );

  if (onClick) {
    return (
      <button
        type="button"
        disabled={disabled}
        aria-expanded={ariaExpanded}
        aria-controls={ariaControls}
        data-slot="setting-row"
        data-interactive="true"
        data-testid={testId}
        onPointerEnter={onPointerEnter}
        onFocus={onFocus}
        onClick={onClick}
        className={cn(
          sharedClassName,
          "cursor-pointer outline-none hover:bg-[var(--card-hover-bg)] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--border-focus)] disabled:cursor-not-allowed disabled:opacity-50"
        )}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      data-slot="setting-row"
      data-testid={testId}
      className={sharedClassName}
    >
      {content}
    </div>
  );
}

export { SettingRow, type SettingRowProps };
