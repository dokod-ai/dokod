import type { CSSProperties, JSX } from "react";

import { ActivitySpinnerIcon, LoadingIcon } from "#icons/system-icons";
import { cn } from "#lib/utils";

export interface SpinnerProps {
  className?: string;
  size?: number;
  strokeWidth?: number;
  style?: CSSProperties;
  testId?: string;
  title?: string;
  trackColor?: string;
  variant?: "ring" | "activity";
}

function Spinner({
  className,
  size = 16,
  strokeWidth = 2,
  style,
  testId,
  title,
  trackColor,
  variant = "ring"
}: SpinnerProps): JSX.Element {
  const Icon = variant === "activity" ? ActivitySpinnerIcon : LoadingIcon;
  return (
    <Icon
      data-slot="spinner"
      data-testid={testId}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      className={cn(
        "inline-block shrink-0 animate-[spin_720ms_linear_infinite] text-[var(--status-running)] motion-reduce:animate-[spin_1.4s_linear_infinite]",
        className
      )}
      size={size}
      style={style}
      strokeWidth={strokeWidth}
      title={title}
      {...(variant === "ring" ? { trackColor } : {})}
    />
  );
}

export { Spinner };
