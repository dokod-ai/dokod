import type { Transition } from "motion/react";

export {
  AnimatePresence,
  LayoutGroup,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  useVelocity,
} from "motion/react";
export {
  BENCHO_CHROMA_HUES,
  EXPRESSIVE_HUES,
  getExpressiveHueTokens,
  type BenchoChromaHue,
  type ExpressiveHue,
  type ExpressiveHueTokens,
} from "./palette";
export {
  DokodMotionProvider,
  type DokodMotionProviderProps,
} from "./provider";

export {
  MOTION_SPRINGS,
  animateSpringBox,
  prefersReducedMotion,
  usePrefersReducedMotion,
  type MotionSpringName,
  type SpringBoxState,
  type SpringConfig,
} from "./helpers";

/**
 * Canonical `motion/react` spring transitions for the Expressive layer.
 * Calibrated to pair International Style precision with Bencho-grade tactile physics.
 */
export const DOKOD_SPRINGS = {
  /** Crisp near-critically damped snap for dense controls & toolbars. */
  mechanical: { type: "spring", stiffness: 500, damping: 38, mass: 0.9 },
  /** Fast responsive spring for buttons, chips, and icon morphs. */
  snappy: { type: "spring", stiffness: 420, damping: 32, mass: 1 },
  /** Slight under-damped settle for stacked toasts, cards, and shared layouts. */
  detent: { type: "spring", stiffness: 380, damping: 34, mass: 1 },
  /** Expressive elastic settle for expandable surfaces and sliding indicators. */
  elastic: { type: "spring", stiffness: 300, damping: 23, mass: 0.95 },
  /** Calm fluid settle for larger cards, drawers, and reading transitions. */
  gentle: { type: "spring", stiffness: 240, damping: 28, mass: 1 },
  /** Playful energetic bounce for celebratory badges & micro-confirmations. */
  bouncy: { type: "spring", stiffness: 350, damping: 18, mass: 0.9 },
} as const satisfies Record<string, Transition>;

/** Canonical cubic-bezier curves matching theme.css motion tokens. */
export const DOKOD_EASE = {
  mechanical: [0.2, 0, 0, 1] as const,
  out: [0.23, 1, 0.32, 1] as const,
  outQuart: [0.22, 1, 0.36, 1] as const,
  drawer: [0.32, 0.72, 0, 1] as const,
  detent: [0.23, 1, 0.32, 1] as const,
  spring: [0.22, 1.04, 0.36, 1] as const,
};
