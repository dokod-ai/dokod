import { Monitor, Smartphone, Tablet } from "lucide-react";

import { createLineIcon } from "./lucide-glyph";
import type { IconProps } from "./types";

export type PreviewViewportIconVariant = "desktop" | "tablet" | "mobile";

export interface PreviewViewportIconProps extends IconProps {
  variant: PreviewViewportIconVariant;
}

const viewportIcons = {
  desktop: createLineIcon(Monitor, "PreviewDesktopIcon", 16),
  tablet: createLineIcon(Tablet, "PreviewTabletIcon", 16),
  mobile: createLineIcon(Smartphone, "PreviewMobileIcon", 16)
};

/** Shared device glyphs for responsive preview controls. */
export function PreviewViewportIcon({
  variant,
  ...props
}: PreviewViewportIconProps) {
  const Icon = viewportIcons[variant];
  return <Icon {...props} />;
}
