import * as React from "react";

import { CheckIcon } from "#icons/system-icons";
import { cn } from "#lib/utils";
import { playUiSound } from "#sound";

import { canAnimate, prefersReducedMotion } from "./motion";
import { playIconSwap } from "./swap-motion";

export interface CopyStateIconProps {
  copied: boolean;
  idleIcon: React.ReactNode;
  copiedIcon?: React.ReactNode;
  className?: string;
}

/**
 * Icon-only copy state: the copy glyph cross-fades into a check (and back)
 * with a short, plain scale-and-fade. Pair it with showCopiedPop so the
 * button both confirms in place and says "已复制".
 */
function CopyStateIcon({
  copied,
  idleIcon,
  copiedIcon,
  className
}: CopyStateIconProps) {
  const idleRef = React.useRef<HTMLSpanElement>(null);
  const copiedRef = React.useRef<HTMLSpanElement>(null);
  const previousCopied = React.useRef(copied);

  React.useLayoutEffect(() => {
    const idle = idleRef.current;
    const done = copiedRef.current;
    if (!idle || !done) {
      return;
    }
    const changed = previousCopied.current !== copied;
    previousCopied.current = copied;
    if (changed && copied) {
      playUiSound("confirm");
    }
    const [iconOut, iconIn] = copied ? [idle, done] : [done, idle];
    iconOut.style.opacity = "0";
    iconIn.style.opacity = "1";
    if (changed && canAnimate(idle) && !prefersReducedMotion()) {
      const animations = playIconSwap(iconOut, iconIn);
      return () => {
        for (const animation of animations) animation.cancel();
      };
    }
  }, [copied]);

  const stacked = "col-start-1 row-start-1 grid place-items-center";
  return (
    <span
      aria-hidden="true"
      data-slot="copy-state-icon"
      data-copied={copied ? "true" : "false"}
      className={cn("inline-grid shrink-0", className)}
    >
      <span ref={idleRef} className={stacked}>
        {idleIcon}
      </span>
      <span ref={copiedRef} className={stacked}>
        {copiedIcon ?? <CheckIcon className="size-4" size={16} />}
      </span>
    </span>
  );
}

export { CopyStateIcon };
