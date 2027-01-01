import * as React from "react";

import { ArrowRightIcon } from "#icons/system-icons";
import { cn } from "#lib/utils";
import { playUiSound } from "#sound";

export interface ReasoningTraceStep {
  readonly id: string;
  readonly text: React.ReactNode;
}

export interface ReasoningTraceProps {
  /** Header text rendered on the toggle line (caller-localized, e.g. "Thinking" / "Thought for 4s"). */
  readonly title: React.ReactNode;
  /** Ordered reasoning steps displayed along the vertical hairline thread. */
  readonly steps: ReadonlyArray<ReasoningTraceStep>;
  /** Whether the assistant is actively streaming thoughts. */
  readonly thinking?: boolean;
  /** Controlled open state. */
  readonly open?: boolean;
  /** Initial open state when uncontrolled. */
  readonly defaultOpen?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** Optional trailing slot (e.g. duration readout or replay button). */
  readonly trailing?: React.ReactNode;
  readonly className?: string;
}

/**
 * Collapsible reasoning trace displaying live or settled assistant thoughts on
 * a 1px hairline thread with smooth 0fr -> 1fr height transition.
 */
function ReasoningTrace({
  title,
  steps,
  thinking = false,
  open: controlledOpen,
  defaultOpen = true,
  onOpenChange,
  trailing,
  className,
}: ReasoningTraceProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const open = controlledOpen ?? uncontrolledOpen;

  const toggle = () => {
    const next = !open;
    if (controlledOpen === undefined) {
      setUncontrolledOpen(next);
    }
    playUiSound(next ? "tick" : "off");
    onOpenChange?.(next);
  };

  return (
    <div
      data-slot="reasoning-trace"
      data-thinking={thinking ? "true" : "false"}
      data-open={open ? "true" : "false"}
      className={cn("flex min-w-0 flex-col", className)}
    >
      <div className="flex min-h-7 items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={toggle}
          className="group/trace inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-control)] py-0.5 text-left type-small font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-focus)]"
        >
          <span className={cn("truncate", thinking && "dokod-shimmer-text")}>
            {title}
          </span>
          <ArrowRightIcon
            aria-hidden="true"
            size={14}
            className={cn(
              "shrink-0 text-[var(--text-tertiary)] transition-transform duration-[var(--duration-surface)] ease-[var(--ease-out-quart)] motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
        </button>
        {trailing ? <div className="shrink-0">{trailing}</div> : null}
      </div>

      <div className="dokod-reveal-grid" data-open={open ? "true" : "false"}>
        <div className="dokod-reveal-clip">
          {steps.length > 0 ? (
            <ol className="m-0 list-none py-1.5 pl-1">
              {steps.map((step, index) => {
                const isLatest = thinking && index === steps.length - 1;
                const isLast = index === steps.length - 1;
                return (
                  <li
                    key={step.id}
                    data-active={isLatest ? "true" : undefined}
                    className={cn(
                      "dokod-step-in relative pl-5 type-small leading-5 transition-colors duration-[var(--duration-surface)]",
                      isLast ? "pb-0.5" : "pb-2.5",
                      isLatest
                        ? "text-[var(--text-primary)]"
                        : "text-[var(--text-tertiary)]",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute top-[7px] left-[2px] size-1.5 rounded-full transition-colors duration-[var(--duration-surface)]",
                        isLatest
                          ? "bg-[var(--brand-primary)]"
                          : "bg-[var(--chroma-green)]",
                      )}
                    />
                    {!isLast ? (
                      <span
                        aria-hidden="true"
                        className="absolute top-[16px] bottom-[-4px] left-[4.25px] w-[1.5px] bg-[var(--border-1)]"
                      />
                    ) : null}
                    {step.text}
                  </li>
                );
              })}
            </ol>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export { ReasoningTrace };
