import * as React from "react";

import { cn } from "#lib/utils";

/**
 * What the app shows at the far right of every editorial title row, such as an activity
 * indicator. It shares that row, so its coming and going never moves the title.
 */
const PageHeaderTrailing = React.createContext<React.ReactNode>(null);

type PageHeaderVariant = "bar" | "editorial";

interface PageHeaderProps extends Omit<React.ComponentProps<"header">, "title"> {
  variant?: PageHeaderVariant;
  back?: React.ReactNode;
  icon?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  subtitleFullWidth?: boolean;
  leading?: React.ReactNode;
  controls?: React.ReactNode;
  actions?: React.ReactNode;
  innerClassName?: string;
}

/**
 * Canonical flat hairline page header.
 * - `bar`: sticky full-bleed top bar for operational surfaces (Workspaces,
 *   Agents, Drive, Issues, Automations, Activity).
 * - `editorial`: content-width page title block with subtitle and right-aligned
 *   controls for configuration & catalog pages (Extensions, Assistant).
 */
function PageHeader({
  actions,
  back,
  className,
  controls,
  icon,
  innerClassName,
  leading,
  subtitle,
  subtitleFullWidth = false,
  title,
  variant = "bar",
  ...props
}: PageHeaderProps) {
  const trailing = React.useContext(PageHeaderTrailing);
  if (variant === "editorial") {
    const fullWidthSubtitle = subtitleFullWidth && Boolean(subtitle);
    const subtitleBlock = subtitle ? (
      <p
        data-slot="page-header-subtitle"
        className={cn(
          "mb-0 text-[13px] leading-6 text-[var(--text-secondary)]",
          fullWidthSubtitle
            ? "min-w-0 [overflow-wrap:anywhere] @2xl/page-header:col-span-2"
            : "mt-2"
        )}
      >
        {subtitle}
      </p>
    ) : null;
    const layoutClassName = cn(
      "relative",
      fullWidthSubtitle
        ? "grid grid-cols-[minmax(0,1fr)] items-start gap-2 @2xl/page-header:grid-cols-[minmax(0,1fr)_auto] @2xl/page-header:gap-x-6"
        : "flex flex-col gap-3 md:flex-row md:flex-nowrap md:items-start md:justify-between md:gap-6",
      subtitle ? "min-h-16" : "min-h-[var(--control-md,32px)]"
    );
    const titleAndActions = (
      <>
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {leading ? (
            <div data-slot="page-header-leading" className="shrink-0">
              {leading}
            </div>
          ) : null}
          <div className="min-w-0 flex-1">
            <h1
              data-slot="page-header-title"
              className="m-0 flex min-h-8 items-center gap-2.5 text-[22px] leading-8 font-semibold tracking-[-0.025em] text-[var(--text-primary-strong,var(--text-primary))]"
            >
              {icon ? (
                <span
                  data-slot="page-header-icon"
                  aria-hidden="true"
                  className="grid size-8 shrink-0 place-items-center rounded-[var(--surface-r-glyph,var(--radius-control))] border border-[var(--surface-glyph-border,var(--card-edge))] bg-[var(--surface-glyph-bg,var(--surface-well))] text-[var(--text-primary)]"
                >
                  {icon}
                </span>
              ) : null}
              <span className="min-w-0 truncate">{title}</span>
            </h1>
            {fullWidthSubtitle ? null : subtitleBlock}
          </div>
        </div>
        {fullWidthSubtitle ? subtitleBlock : null}
        {controls || actions ? (
          <div
            data-slot="page-header-actions"
            className={cn(
              "flex min-h-[var(--control-md,32px)] shrink-0 flex-wrap items-center gap-2",
              fullWidthSubtitle
                ? "min-w-0 @2xl/page-header:col-start-2 @2xl/page-header:row-start-1"
                : "md:flex-nowrap"
            )}
          >
            {controls}
            {actions}
          </div>
        ) : null}
        {trailing ? (
          <div
            data-slot="page-header-trailing"
            className={cn(
              "flex min-h-8 shrink-0 items-center empty:hidden max-md:absolute max-md:top-0 max-md:right-0",
              fullWidthSubtitle ? "absolute top-0 right-0" : "md:-ml-3"
            )}
          >
            {trailing}
          </div>
        ) : null}
      </>
    );

    if (back || fullWidthSubtitle) {
      return (
        <header
          data-slot="page-header"
          data-variant="editorial"
          className={cn(
            "mb-[var(--page-header-gap,24px)] flex flex-col gap-2",
            fullWidthSubtitle && "@container/page-header min-w-0 w-full",
            className
          )}
          {...props}
        >
          {back ? (
            <div data-slot="page-header-back" className="flex min-h-6 items-center">
              {back}
            </div>
          ) : null}
          <div className={layoutClassName}>{titleAndActions}</div>
        </header>
      );
    }

    return (
      <header
        data-slot="page-header"
        data-variant="editorial"
        className={cn("mb-[var(--page-header-gap,24px)]", layoutClassName, className)}
        {...props}
      >
        {titleAndActions}
      </header>
    );
  }

  return (
    <header
      data-slot="page-header"
      data-variant="bar"
      className={cn(
        "sticky top-0 z-10 w-full shrink-0 border-b border-[var(--card-edge)] bg-[color-mix(in_srgb,var(--background)_94%,transparent)] backdrop-blur-[10px]",
        className
      )}
      {...props}
    >
      <div
        data-slot="page-header-inner"
        className={cn(
          "flex w-full flex-wrap items-center gap-3 px-[var(--grid-margin-x,24px)] py-3 md:flex-nowrap",
          innerClassName
        )}
      >
        {leading ? (
          <div data-slot="page-header-leading" className="shrink-0">
            {leading}
          </div>
        ) : null}
        <div className="flex min-w-0 shrink items-center gap-2.5">
          {icon ? (
            <span
              data-slot="page-header-icon"
              aria-hidden="true"
              className="grid size-6 shrink-0 place-items-center rounded-[var(--surface-r-glyph,var(--radius-control))] border border-[var(--surface-glyph-border,var(--card-edge))] bg-[var(--surface-glyph-bg,var(--surface-well))] text-[var(--text-primary)]"
            >
              {icon}
            </span>
          ) : null}
          <h1
            data-slot="page-header-title"
            className="m-0 shrink-0 truncate text-[16px] leading-6 font-semibold tracking-[-0.02em] text-[var(--text-primary)]"
          >
            {title}
          </h1>
          {subtitle ? (
            <span
              data-slot="page-header-subtitle"
              className="type-meta hidden min-w-0 truncate text-[var(--text-tertiary)] sm:inline"
            >
              {subtitle}
            </span>
          ) : null}
        </div>
        {controls ? (
          <div
            data-slot="page-header-controls"
            className="flex min-w-0 shrink-0 flex-wrap items-center gap-2 md:flex-nowrap"
          >
            {controls}
          </div>
        ) : null}
        {actions ? (
          <div
            data-slot="page-header-actions"
            className="ml-auto flex shrink-0 items-center gap-2"
          >
            {actions}
          </div>
        ) : null}
      </div>
    </header>
  );
}

export { PageHeader, PageHeaderTrailing, type PageHeaderProps, type PageHeaderVariant };
