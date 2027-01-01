import { memo, useId, useMemo } from "react";
import {
  buildSparklineGeometry,
  SPARKLINE_BOTTOM_Y,
  SPARKLINE_VIEWBOX_HEIGHT,
  SPARKLINE_VIEWBOX_WIDTH,
} from "../domain/telemetrySparkline";
import "./workspaceCard.css";

export interface MetricSparklineProps {
  readonly values: readonly number[];
  readonly pulseActive: boolean;
  readonly historical?: boolean;
  readonly className?: string;
  readonly ariaLabel?: string;
  readonly ariaValueNow?: number | null;
  readonly ariaValueText?: string;
}

/**
 * Shared SVG telemetry sparkline used by WorkspaceCard and WorkspaceStatus.
 * Geometry is memoized by series reference; the still endpoint dot is full strength
 * only for fresh live samples and dims for idle or historical/stale snapshots.
 */
export const MetricSparkline = memo(function MetricSparkline({
  values,
  pulseActive,
  historical = false,
  className,
  ariaLabel,
  ariaValueNow,
  ariaValueText,
}: MetricSparklineProps) {
  const rawId = useId();
  const gradientId = `dokod-ws-spark-grad-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const geometry = useMemo(() => buildSparklineGeometry(values), [values]);
  const idle = geometry.isIdle || !pulseActive || historical;
  const hasMeterSemantics =
    Boolean(ariaLabel) && ariaValueNow !== null && ariaValueNow !== undefined && Number.isFinite(ariaValueNow);

  return (
    <div
      className={className ? `dokod-ws-spark-wrap ${className}` : "dokod-ws-spark-wrap"}
      data-idle={idle ? "true" : "false"}
      data-historical={historical ? "true" : undefined}
      role={hasMeterSemantics ? "meter" : undefined}
      aria-label={hasMeterSemantics ? ariaLabel : undefined}
      aria-valuemin={hasMeterSemantics ? 0 : undefined}
      aria-valuemax={hasMeterSemantics ? 100 : undefined}
      aria-valuenow={hasMeterSemantics ? Math.round(ariaValueNow) : undefined}
      aria-valuetext={hasMeterSemantics ? ariaValueText : undefined}
      aria-hidden={hasMeterSemantics ? undefined : true}
    >
      <svg
        className="dokod-ws-spark-svg"
        viewBox={`0 0 ${SPARKLINE_VIEWBOX_WIDTH} ${SPARKLINE_VIEWBOX_HEIGHT}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" className="dokod-ws-spark-stop--top" />
            <stop offset="100%" className="dokod-ws-spark-stop--bottom" />
          </linearGradient>
        </defs>
        <line
          className="dokod-ws-spark-baseline"
          x1="0"
          y1={SPARKLINE_BOTTOM_Y}
          x2={SPARKLINE_VIEWBOX_WIDTH}
          y2={SPARKLINE_BOTTOM_Y}
        />
        {!geometry.isEmpty ? (
          <>
            <path
              className="dokod-ws-spark-area"
              fill={`url(#${gradientId})`}
              d={geometry.area}
              data-hidden={!geometry.hasSignal ? "true" : undefined}
            />
            <path className="dokod-ws-spark-line" d={geometry.line} />
          </>
        ) : null}
      </svg>
      {!geometry.isEmpty ? (
        <span
          className="dokod-ws-spark-dot-anchor"
          style={{ transform: `translateY(${geometry.tipYPct.toFixed(2)}%)` }}
          aria-hidden="true"
        >
          <span className="dokod-ws-spark-dot-core" />
        </span>
      ) : null}
    </div>
  );
});
