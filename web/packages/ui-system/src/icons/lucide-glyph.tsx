import type { LucideIcon } from "lucide-react";

import type { IconProps } from "./types";

// Line icons follow Lucide's 24x24 grid with natural SVG stroke scaling so CSS
// sizing (`size-3`, `Button size="xs"`, 12px bubble quotes, etc.) scales the
// stroke proportionally instead of locking a thick fractional stroke onto a
// small box:
// - size <= 20: 2 (viewBox units) -> 1.0px at 12px (exact 2px on 2x Retina),
//   1.17px at 14px, 1.33px at 16px, 1.5px at 18px, 1.67px at 20px.
// - size > 20: 1.65 * (24 / size) -> holds a refined 1.65px on-screen stroke
//   for 22px+ icons without bloating large preview/empty-state glyphs.
// Explicit `strokeWidth` overrides omit `data-scaling-stroke`, keeping
// `vector-effect: non-scaling-stroke` (base.css) for exact on-screen pixel widths.
export function lineIconStrokeWidth(size: IconProps["size"]): number {
  const numericSize =
    typeof size === "number" ? size : Number.parseFloat(size ?? "");
  if (!Number.isFinite(numericSize) || numericSize <= 20) {
    return 2;
  }
  return Math.round(((1.65 * 24) / numericSize) * 100) / 100;
}

export function createLineIcon(
  Glyph: LucideIcon,
  displayName: string,
  defaultSize = 18
) {
  function LineIcon({
    className,
    size = defaultSize,
    strokeWidth,
    title,
    ...props
  }: IconProps) {
    const useScalingStroke = strokeWidth === undefined;
    return (
      <Glyph
        {...props}
        aria-hidden={title ? undefined : true}
        aria-label={title}
        role={title ? "img" : undefined}
        data-scaling-stroke={useScalingStroke ? "true" : undefined}
        className={
          className ? `dokod-line-icon ${className}` : "dokod-line-icon"
        }
        size={size}
        strokeWidth={strokeWidth ?? lineIconStrokeWidth(size)}
      />
    );
  }
  LineIcon.displayName = displayName;
  return LineIcon;
}
