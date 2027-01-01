import type * as React from "react";

import { cn } from "#lib/utils";

// A subtle placeholder whose radius follows the element
// it stands in for (text blocks use --radius-badge; pass rounded-full for
// avatars), breathing on a 1.5s opacity pulse that stops for reduced motion.
const skeletonBreathingStyle: React.CSSProperties = {
  animationDuration: "1.5s"
};

type SkeletonProps = React.ComponentProps<"div">;

function Skeleton({
  className,
  style,
  ...props
}: SkeletonProps): React.JSX.Element {
  return (
    <div
      aria-hidden
      data-slot="skeleton"
      className={cn(
        "animate-pulse rounded-[var(--radius-badge)] bg-[var(--transparency-block)] motion-reduce:animate-none",
        className
      )}
      style={{ ...skeletonBreathingStyle, ...style }}
      {...props}
    />
  );
}

export { Skeleton };
