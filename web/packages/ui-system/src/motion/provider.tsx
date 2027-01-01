import type { ReactNode } from "react";
import { MotionConfig } from "motion/react";

export interface DokodMotionProviderProps {
  children: ReactNode;
  reducedMotion?: "user" | "always" | "never";
}

/**
 * Shared MotionConfig boundary for dokod Expressive surfaces.
 * Honors OS-level `prefers-reduced-motion` by default.
 */
export function DokodMotionProvider({
  children,
  reducedMotion = "user",
}: DokodMotionProviderProps) {
  return <MotionConfig reducedMotion={reducedMotion}>{children}</MotionConfig>;
}
