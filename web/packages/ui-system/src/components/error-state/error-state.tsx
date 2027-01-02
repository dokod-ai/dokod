import { useId, useState, type ComponentProps, type ReactNode } from "react";

import { ChevronDownIcon } from "#icons/system-icons";
import { cn } from "#lib/utils";
import { Button } from "../button";
import { ErrorIllo, type ErrorScene } from "./error-illo";

/**
 * - `inline`: part of a surface failed. Drawing on the left, text and actions on the right.
 * - `compact`: the same inside a dense row, form or menu, with the actions beside the text
 *   while they fit.
 * - `block`: the whole surface failed. Centered column.
 */
export type ErrorStateLayout = "inline" | "compact" | "block";

interface ErrorStateProps {
  layout?: ErrorStateLayout;
  scene?: ErrorScene;
  title: ReactNode;
  reason?: ReactNode;
  /** Technical text, folded until asked for. */
  detail?: string;
  detailLabels?: { show: string; hide: string };
  /** Shown with the open detail, such as a copy button. */
  detailAction?: ReactNode;
  /** `ErrorStateAction` buttons. They keep their own width and wrap below the text as a group. */
  actions?: ReactNode;
  /** `status` for a state that is not a failure yet, such as a slow page. */
  live?: "alert" | "status" | "off";
  /** Names the message itself, for `aria-describedby`. */
  id?: string;
  className?: string;
  testId?: string;
}

function ErrorState({
  layout = "inline",
  scene = "document",
  title,
  reason,
  detail,
  detailLabels,
  detailAction,
  actions,
  live = "alert",
  id,
  className,
  testId,
}: ErrorStateProps) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const block = layout === "block";
  const compact = layout === "compact";
  const foldable = Boolean(detail && detailLabels);

  const copy = (
    <div
      id={id}
      role={live === "off" ? undefined : live}
      data-slot="error-state-copy"
      className={cn(
        "min-w-0 [overflow-wrap:anywhere]",
        block && "max-w-md",
        compact && "flex-[1_1_9rem]"
      )}
    >
      <div
        className={cn(
          "font-medium text-pretty text-[var(--text-primary)]",
          block ? "text-[15px] leading-[22px]" : compact ? "type-meta" : "type-small"
        )}
      >
        {title}
      </div>
      {reason ? (
        <div
          className={cn(
            "type-meta text-pretty text-[var(--text-tertiary)]",
            block ? "mt-1" : "mt-0.5"
          )}
        >
          {reason}
        </div>
      ) : null}
    </div>
  );

  const controls =
    actions || foldable ? (
      <div
        data-slot="error-state-actions"
        className={cn(
          "flex max-w-full flex-wrap items-center gap-x-2.5 gap-y-1.5 empty:hidden [&_[data-slot=button]]:rounded-full",
          block ? "mt-2.5 justify-center" : compact ? "shrink-0" : "mt-1.5"
        )}
      >
        {foldable ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? detailId : undefined}
            onClick={() => setOpen((value) => !value)}
            className="type-meta inline-flex min-h-6 shrink-0 cursor-pointer items-center gap-1 rounded-[var(--radius-badge)] border-0 bg-transparent p-0 font-medium whitespace-nowrap text-[var(--text-tertiary)] outline-none hover:text-[var(--text-primary)] focus-visible:shadow-[var(--focus-halo)]"
          >
            {open ? detailLabels!.hide : detailLabels!.show}
            <ChevronDownIcon
              aria-hidden
              size={12}
              className={cn(
                "transition-transform duration-[var(--duration-press)] motion-reduce:transition-none",
                open && "rotate-180"
              )}
            />
          </button>
        ) : null}
        {actions}
      </div>
    ) : null;

  const details =
    foldable && open ? (
      <div id={detailId} className={cn("min-w-0 text-left", block ? "mt-2 w-full max-w-lg" : "mt-2")}>
        <pre
          tabIndex={0}
          className="m-0 max-h-[136px] overflow-auto rounded-[var(--radius-control)] bg-[var(--surface-inset)] p-2.5 font-[family-name:var(--font-mono-system)] text-[11px] leading-[17px] [overflow-wrap:anywhere] whitespace-pre-wrap text-[var(--text-secondary)] outline-none focus-visible:shadow-[var(--focus-halo)]"
        >
          {detail}
        </pre>
        {detailAction ? <div className="mt-1.5 flex justify-end">{detailAction}</div> : null}
      </div>
    ) : null;

  if (block) {
    return (
      // Scrolls by itself, because the surface around it often clips what does not fit.
      <div
        data-slot="error-state"
        data-layout={layout}
        data-testid={testId}
        className={cn(
          "flex max-h-full w-full min-w-0 shrink-0 flex-col items-center overflow-y-auto [justify-content:safe_center] p-6 text-center",
          className
        )}
      >
        <ErrorIllo scene={scene} className="mb-1 w-[90px]" />
        {copy}
        {controls}
        {details}
      </div>
    );
  }

  return (
    <div
      data-slot="error-state"
      data-layout={layout}
      data-testid={testId}
      className={cn("w-full min-w-0 text-left", className)}
    >
      {/* Below 8rem of text, the text and actions take the full width under the drawing. */}
      <div className={cn("flex min-w-0 flex-wrap items-center gap-y-1.5", compact ? "gap-x-2" : "gap-x-[9px]")}>
        <ErrorIllo scene={scene} className={compact ? "w-10" : "w-[57px]"} />
        <div
          className={cn(
            "min-w-0 flex-[1_1_8rem]",
            compact && "flex flex-wrap items-center gap-x-3 gap-y-1"
          )}
        >
          {copy}
          {controls}
        </div>
      </div>
      {details}
    </div>
  );
}

/** Outlined capsule for an `ErrorState` action. */
function ErrorStateAction({
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "variant" | "size">) {
  return (
    <Button
      type={props.asChild ? undefined : "button"}
      variant="outline"
      size="sm"
      className={cn(
        "type-meta rounded-full px-3 font-medium shadow-[var(--error-action-shadow)] [&_svg:not([class*='size-'])]:size-3.5",
        className
      )}
      {...props}
    />
  );
}

export { ErrorState, ErrorStateAction, type ErrorStateProps };
