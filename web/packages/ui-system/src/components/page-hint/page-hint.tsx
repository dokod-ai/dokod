import type { ReactNode } from "react";
import { BareIconButton } from "#components/bare-icon-button";
import { Button } from "#components/button";
import { ArrowForwardIcon, CloseIcon } from "#icons/system-icons";

export type PageHintVariant = "default" | "subtle";

export interface PageHintProps {
  variant?: PageHintVariant;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  dismiss?: { label: string; onClick: () => void };
  disabled?: boolean;
  role?: "region" | "status";
  "aria-label"?: string;
  /** Inline feedback from the action stays inside the same surface. */
  children?: ReactNode;
}

/** A neutral suggestion in the management page flow. The parent owns vertical spacing. */
export function PageHint({
  variant = "default",
  message,
  actionLabel,
  onAction,
  dismiss,
  disabled,
  children,
  ...attributes
}: PageHintProps) {
  const subtle = variant === "subtle";
  const hasAction = Boolean(actionLabel && onAction);
  const hasTrailing = hasAction || Boolean(dismiss);

  return (
    <div
      {...attributes}
      data-slot="page-hint"
      data-variant={variant}
      className={
        subtle
          ? "min-w-0 rounded-[var(--radius-control)] border border-dashed border-[color-mix(in_srgb,var(--text-primary)_12%,transparent)] bg-[var(--surface-inset)] px-3 py-[7px] text-[12.5px] leading-5"
          : "min-w-0 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--card)] px-3.5 py-2.5 type-small"
      }
    >
      <div
        className={
          subtle
            ? "flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5"
            : "flex flex-wrap items-center gap-3"
        }
      >
        <span
          className={
            subtle
              ? "min-w-0 flex-[1_1_220px] text-[var(--text-tertiary)] [overflow-wrap:anywhere]"
              : "min-w-0 flex-[1_1_240px] text-[var(--text-secondary)] [overflow-wrap:anywhere]"
          }
        >
          {message}
        </span>
        {hasTrailing ? (
          <div className="ms-auto flex max-w-full items-center gap-1.5">
            {hasAction ? (
              subtle ? (
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  disabled={disabled}
                  onClick={onAction}
                  className="h-auto gap-1 rounded-[4px] border-0 px-0.5 py-0 text-[12.5px] leading-5 font-medium text-[var(--text-link)] no-underline hover:text-[color-mix(in_srgb,var(--text-link)_82%,var(--text-primary))] hover:no-underline"
                >
                  <span>{actionLabel}</span>
                  <ArrowForwardIcon
                    aria-hidden
                    size={13}
                    className="size-[13px] shrink-0 transition-transform duration-[var(--duration-press)] ease-[var(--ease-out)] group-hover/button:translate-x-[2.5px] motion-reduce:transition-none motion-reduce:group-hover/button:translate-x-0"
                  />
                </Button>
              ) : (
                <Button type="button" variant="outline" size="xs" disabled={disabled} onClick={onAction}>
                  {actionLabel}
                </Button>
              )
            ) : null}
            {dismiss ? (
              <BareIconButton size="sm" disabled={disabled} aria-label={dismiss.label} onClick={dismiss.onClick}>
                <CloseIcon aria-hidden size={13} />
              </BareIconButton>
            ) : null}
          </div>
        ) : null}
      </div>
      {children}
    </div>
  );
}
