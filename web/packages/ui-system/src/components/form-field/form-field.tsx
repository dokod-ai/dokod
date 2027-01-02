import * as React from "react";

import { cn } from "#lib/utils";
import { playUiSound } from "#sound";

/**
 * Canonical 32px flat tonal picker trigger class string sharing the same field
 * tokens, height, radius, and invalid/focus states as Input, SelectTrigger, and
 * Combobox (sized with `type-small` for dense settings forms).
 */
const fieldTriggerClassName =
  "type-small flex h-[var(--control-md)] w-full min-w-0 cursor-pointer items-center justify-between gap-[var(--space-2)] rounded-[var(--radius-input)] border border-[var(--field-border)] bg-[var(--field-bg)] px-[var(--space-3)] text-left font-normal text-[var(--text-primary)] transition-[background-color,border-color,box-shadow,color] duration-[var(--duration-press)] ease-[var(--ease-out)] outline-none select-none hover:border-[var(--control-border-hover)] data-[state=open]:border-[var(--control-border-hover)] focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)] disabled:cursor-not-allowed disabled:border-[var(--border-2)] disabled:bg-[var(--transparency-block)] disabled:text-[var(--text-disabled)] aria-invalid:border-[var(--state-danger)] aria-invalid:focus-visible:border-[var(--state-danger)] [&[data-state=open]>svg:last-child]:rotate-180 [&>svg:last-child]:transition-transform [&>svg:last-child]:duration-[var(--duration-press)] [&>svg:last-child]:ease-[var(--ease-out)]";

interface FormFieldProps extends React.ComponentProps<"div"> {
  label?: React.ReactNode;
  htmlFor?: string;
  labelAction?: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  /** Increment to replay the restrained validation shake when re-submitting an invalid field. */
  errorShakeKey?: number;
  required?: boolean;
}

/**
 * Labeled form field container with consistent label hierarchy, optional right
 * action slot, restrained validation shake, and zero-jump 0fr -> 1fr error reveal.
 */
function FormField({
  children,
  className,
  error,
  errorShakeKey,
  hint,
  htmlFor,
  label,
  labelAction,
  required,
  ...props
}: FormFieldProps) {
  const controlRef = React.useRef<HTMLDivElement>(null);
  const lastErrorRef = React.useRef<React.ReactNode>(null);
  const hadErrorRef = React.useRef(Boolean(error));

  if (error) {
    lastErrorRef.current = error;
  }

  React.useEffect(() => {
    const hasError = Boolean(error);
    const shouldShake =
      hasError &&
      (!hadErrorRef.current ||
        (errorShakeKey !== undefined && errorShakeKey > 0));
    hadErrorRef.current = hasError;
    if (!shouldShake) return;

    playUiSound("alert");
    const node = controlRef.current;
    if (!node) return;
    node.classList.remove("dokod-field-shake");
    void node.offsetWidth;
    node.classList.add("dokod-field-shake");
  }, [error, errorShakeKey]);

  const hasError = Boolean(error);

  return (
    <div
      data-slot="form-field"
      data-invalid={hasError ? "true" : undefined}
      className={cn("flex min-w-0 flex-col gap-1.5", className)}
      {...props}
    >
      {label || labelAction ? (
        <div
          data-slot="form-field-header"
          className="flex min-w-0 items-center justify-between gap-2"
        >
          {label ? (
            htmlFor ? (
              <label
                htmlFor={htmlFor}
                data-slot="form-field-label"
                className="type-meta min-w-0 truncate font-medium text-[var(--text-secondary)]"
              >
                {label}
                {required ? (
                  <span
                    aria-hidden="true"
                    className="ml-0.5 text-[var(--state-danger)]"
                  >
                    *
                  </span>
                ) : null}
              </label>
            ) : (
              <span
                data-slot="form-field-label"
                className="type-meta min-w-0 truncate font-medium text-[var(--text-secondary)]"
              >
                {label}
                {required ? (
                  <span
                    aria-hidden="true"
                    className="ml-0.5 text-[var(--state-danger)]"
                  >
                    *
                  </span>
                ) : null}
              </span>
            )
          ) : (
            <span />
          )}
          {labelAction ? (
            <div data-slot="form-field-action" className="shrink-0">
              {labelAction}
            </div>
          ) : null}
        </div>
      ) : null}
      <div
        ref={controlRef}
        data-slot="form-field-control"
        className="min-w-0"
        onAnimationEnd={(event) => {
          if (event.animationName === "dokod-field-shake") {
            event.currentTarget.classList.remove("dokod-field-shake");
          }
        }}
      >
        {children}
      </div>
      <div
        className="dokod-reveal-grid"
        data-open={hasError ? "true" : "false"}
      >
        <div className="dokod-reveal-clip">
          {hasError ? (
            <p
              data-slot="form-field-error"
              role="alert"
              className="type-meta m-0 min-w-0 pt-0.5 [overflow-wrap:anywhere] text-[var(--state-danger)]"
            >
              {error}
            </p>
          ) : lastErrorRef.current ? (
            <p
              aria-hidden="true"
              className="type-meta m-0 min-w-0 pt-0.5 [overflow-wrap:anywhere] text-[var(--state-danger)] opacity-0"
            >
              {lastErrorRef.current}
            </p>
          ) : null}
        </div>
      </div>
      {!hasError && hint ? (
        <p
          data-slot="form-field-hint"
          className="type-meta m-0 text-[var(--text-tertiary)]"
        >
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export { FormField, fieldTriggerClassName, type FormFieldProps };
