import * as React from "react";

import { cn } from "#lib/utils";
import { usePrefersReducedMotion } from "../../motion/helpers";

export type AgentWorkingVariant = "drive" | "dots" | "orbit" | "fluid";

const FLUID_DOTS = Array.from({ length: 8 }, (_, index) => {
  const angle = (index / 8) * Math.PI * 2;
  const cx = 10 + Math.cos(angle) * 5.2;
  const cy = 10 + Math.sin(angle) * 5.2;
  const opacity = 0.32 + ((index + 1) / 8) * 0.68;
  return { cx, cy, opacity };
});

const MATRIX_CELL_INDICES = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
const CYCLE_LABEL_INTERVAL_MS = 2_600;

export interface AgentWorkingIndicatorProps {
  /** Current status text supplied by the caller (e.g. localized "Thinking"). */
  readonly label: string;
  /** Optional rotating phrases when the caller wants periodic progress wording. */
  readonly cycleLabels?: readonly string[];
  /** Animation pattern for the 3x3 precision pixel matrix. */
  readonly variant?: AgentWorkingVariant;
  /** Optional elapsed seconds (if omitted and `trackElapsed` is true, counts locally). */
  readonly elapsedSeconds?: number;
  /** Whether to count elapsed seconds locally from mount. */
  readonly trackElapsed?: boolean;
  /** Unit suffix for elapsed time (e.g. "s"). Defaults to "s". */
  readonly secondsSuffix?: string;
  /** Whether to use brand accent for the active pixel head. */
  readonly tone?: "neutral" | "brand";
  readonly size?: "sm" | "default";
  readonly className?: string;
}

/**
 * Pure CSS compositor-driven 3x3 precision pixel matrix indicator paired with a
 * sweeping shimmer status word and optional tabular elapsed timer. Runs zero JS
 * intervals unless `trackElapsed` or `cycleLabels` requires periodic text updates,
 * and honors `prefers-reduced-motion`.
 */
function AgentWorkingIndicator({
  label,
  cycleLabels,
  variant = "drive",
  elapsedSeconds,
  trackElapsed = false,
  secondsSuffix = "s",
  tone = "brand",
  size = "default",
  className,
}: AgentWorkingIndicatorProps) {
  const [tickSec, setTickSec] = React.useState(0);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const startRef = React.useRef<number>(
    typeof performance !== "undefined" ? performance.now() : Date.now(),
  );
  const reduced = usePrefersReducedMotion();

  const needsElapsed = trackElapsed && elapsedSeconds === undefined;
  const needsCycle = Boolean(cycleLabels && cycleLabels.length > 1);

  React.useEffect(() => {
    startRef.current =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    if (!needsElapsed && !needsCycle) return;
    const intervalMs = needsElapsed
      ? reduced
        ? 500
        : 100
      : CYCLE_LABEL_INTERVAL_MS;

    let docVisible =
      typeof document === "undefined" || document.visibilityState === "visible";
    let inViewport = true;
    let id: number | null = null;
    let wasPaused = !docVisible;

    const tick = () => {
      const now =
        typeof performance !== "undefined" ? performance.now() : Date.now();
      setTickSec((now - startRef.current) / 1000);
    };

    const isHiddenOrInert = (): boolean => {
      const el = rootRef.current;
      return Boolean(el && el.closest("[inert], [aria-hidden='true']"));
    };

    const shouldRun = (): boolean => docVisible && inViewport && !isHiddenOrInert();

    const stop = () => {
      if (id !== null) {
        window.clearInterval(id);
        id = null;
      }
    };

    const sync = () => {
      if (shouldRun()) {
        if (id === null) {
          if (wasPaused) tick();
          wasPaused = false;
          id = window.setInterval(() => {
            if (!shouldRun()) {
              stop();
              wasPaused = true;
              return;
            }
            tick();
          }, intervalMs);
        }
      } else {
        wasPaused = true;
        stop();
      }
    };

    const onVisibilityChange = () => {
      docVisible =
        typeof document === "undefined" || document.visibilityState === "visible";
      sync();
    };

    let observer: IntersectionObserver | null = null;
    const node = rootRef.current;
    if (node && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1];
          if (!entry) return;
          inViewport = entry.isIntersecting;
          sync();
        },
        { threshold: 0 },
      );
      observer.observe(node);
    }

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    sync();

    return () => {
      stop();
      observer?.disconnect();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
  }, [needsElapsed, needsCycle, reduced]);

  const activeLabel =
    cycleLabels && cycleLabels.length > 0
      ? (cycleLabels[Math.floor(tickSec / 2.6) % cycleLabels.length] ?? label)
      : label;

  const displaySeconds =
    elapsedSeconds !== undefined
      ? elapsedSeconds
      : trackElapsed
        ? tickSec
        : undefined;

  const cellSize = size === "sm" ? "size-[3.5px]" : "size-[4.5px]";

  return (
    <div
      ref={rootRef}
      role="status"
      aria-live="polite"
      data-slot="agent-working-indicator"
      data-variant={variant}
      className={cn(
        "inline-flex items-center gap-2.5 select-none",
        size === "sm" ? "type-meta" : "type-small",
        className,
      )}
    >
      {variant === "fluid" ? (
        <span
          aria-hidden="true"
          className={cn(
            "dokod-fluid-light inline-grid shrink-0 place-items-center rounded-[7px]",
            size === "sm" ? "size-[18px]" : "size-[22px]",
          )}
        >
          <svg
            width={size === "sm" ? 13 : 16}
            height={size === "sm" ? 13 : 16}
            viewBox="0 0 20 20"
            className="dokod-fluid-light-content dokod-fluid-spinner"
          >
            {FLUID_DOTS.map((dot, idx) => (
              <circle
                key={idx}
                cx={dot.cx.toFixed(2)}
                cy={dot.cy.toFixed(2)}
                r="1.35"
                fill="currentColor"
                opacity={dot.opacity.toFixed(2)}
              />
            ))}
          </svg>
        </span>
      ) : (
        <span
          aria-hidden="true"
          data-variant={variant}
          data-tone={tone}
          data-reduced={reduced ? "true" : undefined}
          className={cn(
            "dokod-awi-matrix grid shrink-0 grid-cols-3",
            size === "sm" ? "gap-[1.5px]" : "gap-[2px]",
          )}
        >
          {MATRIX_CELL_INDICES.map((idx) => (
            <i
              key={idx}
              className={cn(cellSize, "dokod-awi-cell block rounded-[1px]")}
            />
          ))}
        </span>
      )}
      <span key={activeLabel} className="dokod-shimmer-text dokod-step-in font-medium">
        {activeLabel}
      </span>
      {displaySeconds !== undefined ? (
        <span className="font-mono text-[11px] tabular-nums text-[var(--text-tertiary)]">
          {displaySeconds.toFixed(1)}
          {secondsSuffix}
        </span>
      ) : null}
    </div>
  );
}

export { AgentWorkingIndicator };
