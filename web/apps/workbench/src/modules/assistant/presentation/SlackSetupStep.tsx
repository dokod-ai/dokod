import type { ReactNode } from "react";
import { CheckIcon } from "@dokod/ui-system/icons/system-icons";

/** One numbered step of a Slack setup guide; shared by the setup and update dialogs. */
export function SlackSetupStep({
  step,
  done,
  active,
  title,
  body,
  aside,
  children,
}: {
  step: number;
  done?: boolean;
  active?: boolean;
  title: string;
  body?: string;
  /** Control shown at the end of the title row. */
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <span
        className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full type-meta font-semibold tabular-nums ${
          done
            ? "bg-[var(--state-success)] text-[var(--white-stationary)]"
            : active
              ? "bg-[var(--button-primary-bg)] text-[var(--button-primary-fg)]"
              : "bg-[var(--transparency-block)] text-[var(--text-primary)]"
        }`}
      >
        {done ? <CheckIcon aria-hidden size={12} /> : step}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="type-small-strong text-[var(--text-primary)]">{title}</span>
            {aside}
          </div>
          {body ? (
            <p className="m-0 type-meta text-[var(--text-secondary)]">{body}</p>
          ) : null}
        </div>
        {children}
      </div>
    </div>
  );
}
